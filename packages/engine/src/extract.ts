// The deterministic half of an extract request: the sections of a document,
// the code files that cite each section, and the requests that send the
// document to an assist service, a few sections at a time. The service
// proposes the decisions that the sections hold; `verifySuggestion` guards
// its answer. The engine reads the repository and sends nothing itself.
import {
  ASSIST_SCHEMA_VERSION,
  excludedFromAssist,
  EXTRACT_DOCUMENT_ANCHOR,
  EXTRACT_HEAD_ANCHOR,
  EXTRACT_MAX_SECTIONS,
  EXTRACT_MIN_SECTION_CHARS,
  type ExtractCitations,
  type ExtractRequest,
  type ExtractSuggestion,
} from '@compadr/format'
import { ASSIST_MAX_EXCERPT_CHARS } from './assist.ts'
import type { DocumentCitation } from './inventory-citations.ts'
import { documentTraits, readInventoryDocuments } from './inventory.ts'
import type { Repository } from './repository.ts'
import { maskSecrets, secretFile } from './secrets.ts'

/** A section of a document. */
export interface DocumentSection {
  /**
   * The number of its heading, such as "4.2". `_head` for the text before the
   * first numbered heading, `_document` for a document without one.
   */
  anchor: string
  /** The text of its heading, or null without one. */
  title: string | null
  /** The section with its heading line. */
  text: string
  /**
   * Whether the section has a text of its own: at least 60 characters under
   * its heading. The head of a document never has.
   */
  hasText: boolean
}

/** Documents whose headings the engine reads. */
const MARKDOWN = /\.(?:md|mdx|markdown)$/i
const HEADING = /^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/
/** The number of a numbered heading: `3.`, `§4`, `4.2`. */
const HEADING_NUMBER = /^(?:§[ \t]*)?(\d+(?:\.\d+)*)\.?(?=[ \t]|$)/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

interface Heading {
  line: number
  level: number
  title: string
  /**
   * The number of a numbered heading, qualified by the number of the section
   * that holds it when the document numbers its subheadings from 1 again.
   */
  number: string | null
}

/** The headings of a Markdown text, outside its front matter and its code blocks. */
function headingsOf(lines: readonly string[]): Heading[] {
  const headings: Heading[] = []
  let start = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---')
    if (end > 0) start = end + 1
  }
  let fence: string | null = null
  // The headings that hold the current line, from the outermost one.
  const open: Heading[] = []
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!
    const marker = FENCE.exec(line)?.[1]
    if (marker !== undefined) {
      // A block ends on a fence of the same sign, at least as long.
      if (fence === null) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length) {
        fence = null
      }
      continue
    }
    if (fence !== null) continue
    const match = HEADING.exec(line)
    if (match === null) continue
    const level = match[1]!.length
    const title = match[2]!
    while (open.length > 0 && open.at(-1)!.level >= level) open.pop()
    const parent = open.at(-1)
    let number = HEADING_NUMBER.exec(title)?.[1] ?? null
    // `### 1. Option A` under `## 3. Decision` is section 3.1, as the code
    // cites it. `### 3.1 Option A` already says so. The title of the
    // document, at level one, numbers the document and not its sections.
    if (
      number !== null &&
      parent !== undefined &&
      parent.level > 1 &&
      parent.number !== null &&
      !number.startsWith(`${parent.number}.`)
    ) {
      number = `${parent.number}.${number}`
    }
    const heading = { line: i, level, title, number }
    headings.push(heading)
    open.push(heading)
  }
  return headings
}

/**
 * The sections of a document. Each numbered heading of a Markdown document
 * opens a section whose anchor is its number, the form in which the code
 * cites it ("Appendix H §9"). A subheading numbered from 1 again under a
 * numbered heading takes the number of that heading first: `### 1.` under
 * `## 3.` is section `3.1`. A heading without a number stays in the section
 * above it. The text before the first numbered heading is the section
 * `_head`. A document without a numbered heading, or in another syntax, is
 * one section, `_document`. No two sections share an anchor: a second
 * heading with the same number takes a suffix, `3` then `3-1`.
 */
export function documentSections(
  path: string,
  text: string
): DocumentSection[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const headings = MARKDOWN.test(path) ? headingsOf(lines) : []
  const numbered = headings.filter(heading => heading.number !== null)
  if (numbered.length === 0) {
    return [
      {
        anchor: EXTRACT_DOCUMENT_ANCHOR,
        title: headings[0]?.title ?? null,
        text: lines.join('\n'),
        hasText: true,
      },
    ]
  }
  const sections: DocumentSection[] = []
  const head = lines.slice(0, numbered[0]!.line).join('\n')
  if (head.trim() !== '') {
    sections.push({
      anchor: EXTRACT_HEAD_ANCHOR,
      title: null,
      text: head,
      hasText: false,
    })
  }
  const seen = new Map<string, number>()
  numbered.forEach((heading, i) => {
    const times = seen.get(heading.number!) ?? 0
    seen.set(heading.number!, times + 1)
    const end = numbered[i + 1]?.line ?? lines.length
    const body = lines.slice(heading.line + 1, end).join('\n')
    sections.push({
      anchor: times === 0 ? heading.number! : `${heading.number}-${times}`,
      title: heading.title,
      text: lines.slice(heading.line, end).join('\n'),
      hasText: body.trim().length >= EXTRACT_MIN_SECTION_CHARS,
    })
  })
  return sections
}

/** The section that a cited number names: itself, or else its nearest parent. */
function owningAnchor(
  anchors: ReadonlySet<string>,
  cited: string
): string | null {
  for (let current = cited; ;) {
    if (anchors.has(current)) return current
    const dot = current.lastIndexOf('.')
    if (dot === -1) return null
    current = current.slice(0, dot)
  }
}

const byCount = (files: ReadonlyMap<string, number>) =>
  [...files]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([file, count]) => ({ file, count }))

/**
 * The code files that cite each section of a document, from the citations
 * that the inventory reads. A citation with a number goes to the section of
 * that number, or to its nearest parent ("§8.3" names an item of a list of
 * section 8). A citation of a named rule goes to the section that defines
 * the rule. Every other citation goes to the entry of the whole document,
 * whose `section` is null and which comes last.
 */
export function sectionCitations(
  path: string,
  sections: readonly DocumentSection[],
  citations: readonly DocumentCitation[]
): ExtractCitations[] {
  const anchors = new Set(sections.map(section => section.anchor))
  const ruleSection = new Map<string, string>()
  for (const section of sections) {
    if (section.anchor === EXTRACT_DOCUMENT_ANCHOR) continue
    for (const rule of documentTraits(path, section.text).rules) {
      if (!ruleSection.has(rule)) ruleSection.set(rule, section.anchor)
    }
  }
  const files = new Map<string | null, Map<string, number>>()
  for (const citation of citations) {
    const anchor =
      citation.section === null
        ? (ruleSection.get(citation.term) ?? null)
        : owningAnchor(anchors, citation.section)
    const counts = files.get(anchor) ?? new Map<string, number>()
    counts.set(citation.file, (counts.get(citation.file) ?? 0) + 1)
    files.set(anchor, counts)
  }
  return [...sections.map(section => section.anchor), null]
    .filter(anchor => files.has(anchor))
    .map(anchor => ({ section: anchor, files: byCount(files.get(anchor)!) }))
}

/** What the engine reads of a document before it builds its extract requests. */
export interface ExtractSource {
  repository: ExtractRequest['repository']
  document: ExtractRequest['document']
  /**
   * Every section of the document, in its order. The secrets are masked in
   * the texts and in the titles, as in the title and the status of
   * `document` and in the statuses of `inventory`.
   */
  sections: DocumentSection[]
  /**
   * The code files that cite each section, without the files that
   * compadr.yml keeps from the service and without those that hold secrets
   * by their nature (`.env`, a key): neither their paths nor their citations
   * are counted.
   */
  citations: ExtractCitations[]
  /** The other documents that may hold decisions, as the requests list them. */
  inventory: ExtractRequest['inventory']
}

/**
 * Why the engine builds no extract request for a document:
 * - `not-in-inventory`: the inventory of the commit does not list the path;
 * - `excluded-from-assist`: `assist.exclude` of compadr.yml names the
 *   document, so its text never leaves the repository.
 */
export type ExtractRefusal = 'not-in-inventory' | 'excluded-from-assist'

/** The engine refuses to read a document for an extract request. */
export class ExtractRefusedError extends Error {
  readonly reason: ExtractRefusal
  readonly path: string

  constructor(reason: ExtractRefusal, path: string) {
    super(
      reason === 'not-in-inventory'
        ? `${path} is not a document of the inventory.`
        : `${path} is excluded from the assist service by assist.exclude in compadr.yml.`
    )
    this.name = 'ExtractRefusedError'
    this.reason = reason
    this.path = path
  }
}

/**
 * Reads a document of the inventory of a repository: its sections and the
 * code files that cite them. `name` is the name of the repository in the
 * requests. The function throws an `ExtractRefusedError` for a document that
 * the inventory does not list, and for one that `assist.exclude` of
 * compadr.yml keeps from the service. The files and the documents that
 * `assist.exclude` names are left out of everything it returns, as the other
 * requests leave them out: a path that never leaves is not named either. The
 * same holds for a citing file that holds secrets by its nature.
 */
export async function readExtractSource(
  repo: Repository,
  path: string,
  options: { name: string; adrDir?: string }
): Promise<ExtractSource> {
  const inventory = await readInventoryDocuments(repo, options.adrDir)
  const document = inventory.documents.find(d => d.path === path)
  if (document === undefined) {
    throw new ExtractRefusedError('not-in-inventory', path)
  }
  if (document.excludedFromAssist) {
    throw new ExtractRefusedError('excluded-from-assist', path)
  }
  // The secrets are masked before the document is read: the headings, which
  // give the titles of the sections, are masked with the text. The title and
  // the status are read again from the masked text, since a status read
  // first loses the signs that tell a secret.
  const maskedTraits = (file: string) =>
    documentTraits(file, maskSecrets(inventory.texts.get(file)!))
  const sections = documentSections(
    path,
    maskSecrets(inventory.texts.get(path)!)
  )
  const { title, status } = maskedTraits(path)
  return {
    repository: {
      name: options.name,
      commit: repo.commit,
      adrDir: inventory.decisionsDir,
    },
    document: { path, title, class: document.class, status },
    sections,
    citations: sectionCitations(
      path,
      sections,
      inventory.citations.citationLinesOf(path).filter(
        citation =>
          !excludedFromAssist(inventory.assist, citation.file) &&
          // A file that holds secrets by its nature is not named either,
          // as the other requests never send it.
          !secretFile(citation.file)
      )
    ),
    inventory: inventory.documents
      .filter(
        d =>
          d.path !== path &&
          (d.class === 'probable-decision' || d.class === 'draft') &&
          d.copyOf === null &&
          !d.excludedFromAssist
      )
      .map(d => ({
        path: d.path,
        shortName: d.shortNames[0] ?? null,
        status: maskedTraits(d.path).status,
      })),
  }
}

export interface ExtractOptions {
  /** First free number of the folder of the decision records. */
  nextNumber: number
  /** Feature identifiers that the repository uses already. */
  knownFeatures?: readonly string[]
  /** Sections with a text of their own in one request, at most. */
  maxSections?: number
  /** Characters of the sections of one request, at most. */
  maxChars?: number
}

export interface ExtractPlan {
  /** The requests of the document, in the order in which they are sent. */
  requests: ExtractRequest[]
  /**
   * Anchors of the sections longer than the budget of a request. No request
   * sends them: a section is never cut.
   */
  oversizedSections: string[]
}

const chars = (sections: readonly DocumentSection[]) =>
  sections.reduce((sum, section) => sum + section.text.length, 0)

/**
 * The requests that send a document, by whole sections. A request holds at
 * most 12 sections with a text of their own: a longer document is shared out
 * in groups of equal size, in the order of the document. A section that only
 * holds a heading goes with the section that follows it, which is its first
 * subsection, and the head of the document goes with the first section. The
 * sections of a request stay within the budget of characters: a group that
 * exceeds it is split, and a section longer than the budget is left out and
 * named in `oversizedSections`. Each request names the sections that it does
 * not send, and lists the citing files of its own sections and of the whole
 * document.
 */
export function buildExtractRequests(
  source: ExtractSource,
  options: ExtractOptions
): ExtractPlan {
  const maxSections = Math.max(1, options.maxSections ?? EXTRACT_MAX_SECTIONS)
  const maxChars = options.maxChars ?? ASSIST_MAX_EXCERPT_CHARS
  const sendable = source.sections.filter(s => s.text.length <= maxChars)

  // A unit is a section with a text of its own and the heading-only sections
  // just above it. It moves whole from one request to another.
  const units: DocumentSection[][] = []
  let pending: DocumentSection[] = []
  for (const section of sendable) {
    if (!section.hasText) {
      pending.push(section)
      continue
    }
    if (pending.length > 0 && chars(pending) + section.text.length > maxChars) {
      units.push(pending)
      pending = []
    }
    units.push([...pending, section])
    pending = []
  }
  if (pending.length > 0) units.push(pending)

  const withText = (unit: readonly DocumentSection[]) => unit.at(-1)!.hasText
  const total = units.filter(withText).length
  const parts = Math.max(1, Math.ceil(total / maxSections))
  const size = Math.max(1, Math.ceil(total / parts))
  const groups: DocumentSection[][][] = Array.from({ length: parts }, () => [])
  let seen = 0
  for (const unit of units) {
    groups[Math.min(parts - 1, Math.floor(seen / size))]!.push(unit)
    if (withText(unit)) seen += 1
  }

  const sent: DocumentSection[][] = []
  for (const group of groups) {
    let current: DocumentSection[] = []
    for (const unit of group) {
      if (current.length > 0 && chars(current) + chars(unit) > maxChars) {
        sent.push(current)
        current = []
      }
      current.push(...unit)
    }
    if (current.length > 0) sent.push(current)
  }

  const knownFeatures = [...new Set(options.knownFeatures ?? [])]
  const requests = sent.map((sections, index): ExtractRequest => {
    const anchors = new Set(sections.map(section => section.anchor))
    return {
      kind: 'extract',
      schemaVersion: ASSIST_SCHEMA_VERSION,
      repository: source.repository,
      document: source.document,
      part: { index: index + 1, of: sent.length },
      sections: sections.map(({ anchor, title, text }) => ({
        anchor,
        title,
        text,
      })),
      otherSections: source.sections
        .filter(section => !anchors.has(section.anchor))
        .map(({ anchor, title }) => ({ anchor, title })),
      citations: source.citations.filter(
        entry => entry.section === null || anchors.has(entry.section)
      ),
      inventory: source.inventory,
      nextNumber: options.nextNumber,
      knownFeatures,
    }
  })
  return {
    requests,
    oversizedSections: source.sections
      .filter(section => section.text.length > maxChars)
      .map(section => section.anchor),
  }
}

/**
 * A request of a document with the feature identifiers that the answers to
 * its earlier requests proposed, after those it lists already. The requests
 * of a document are sent one after the other, so that two answers name one
 * feature the same way.
 */
export function withProposedFeatures(
  request: ExtractRequest,
  earlier: readonly ExtractSuggestion[]
): ExtractRequest {
  const proposed = earlier
    .flatMap(suggestion => suggestion.decisions)
    .map(decision => decision.feature.trim())
    .filter(feature => feature !== '')
  return {
    ...request,
    knownFeatures: [...new Set([...request.knownFeatures, ...proposed])],
  }
}

/**
 * The code files that cite the section of an extracted decision, by number
 * of citations: the files that cite the section itself, and those that cite
 * a parent section that only holds a heading, since the subsections carry
 * its decisions. The single section of a document without a numbered heading
 * takes the files that cite the document. The service receives no line of
 * code and cannot share the files of a section out among its decisions: a
 * person does.
 */
export function filesCitingSection(
  source: Pick<ExtractSource, 'sections' | 'citations'>,
  anchor: string
): { file: string; count: number }[] {
  const sections = new Map(source.sections.map(s => [s.anchor, s]))
  if (!sections.has(anchor)) return []
  const from: (string | null)[] = [anchor]
  if (anchor === EXTRACT_DOCUMENT_ANCHOR) from.push(null)
  // `3.2-1` is the second section numbered 3.2: its parent is section 3.
  for (let parent = anchor.replace(/-\d+$/, ''); parent.includes('.');) {
    parent = parent.slice(0, parent.lastIndexOf('.'))
    if (sections.get(parent)?.hasText === false) from.push(parent)
  }
  const files = new Map<string, number>()
  for (const entry of source.citations) {
    if (!from.includes(entry.section)) continue
    for (const { file, count } of entry.files) {
      // A source built by hand may still name such a file: a record never
      // lists it.
      if (secretFile(file)) continue
      files.set(file, (files.get(file) ?? 0) + count)
    }
  }
  return byCount(files)
}
