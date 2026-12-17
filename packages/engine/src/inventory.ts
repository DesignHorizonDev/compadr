// The inventory of the documents of a repository. The engine lists the
// documents outside the folder of the decision records, reads the status in
// the head of each one, puts each one in a class, and counts the citations of
// each one in the code. It reads the repository through `ls-tree`, `show` and
// `grep` only, and sends nothing anywhere.
import { createHash } from 'node:crypto'
import {
  excludedFromAssist,
  INVENTORY_SCHEMA_VERSION,
  InventorySchema,
  STATUS_HEAD_LINES,
  type DocumentClass,
  type AssistSettings,
  type DocumentMark,
  type Inventory,
  type InventoryDocument,
} from '@compadr/format'
import { isRecordPath, resolveDecisionsFolder } from './decisions-folder.ts'
import {
  collectCitations,
  type CitationCollector,
} from './inventory-citations.ts'
import { Repository, toTimestamp } from './repository.ts'

export interface InventoryOptions {
  /** Git reference to analyse. */
  ref?: string
  /** Folder of the decision records, as for the drift report. */
  adrDir?: string
  /** Name shown in the inventory. Defaults to the last folder of the root of the repository. */
  name?: string
  /** Version of the tool that produces the inventory. */
  generatorVersion: string
  /** Date of the inventory. Defaults to now. */
  now?: Date
}

/** Extensions of the documents that the inventory reads. */
const DOCUMENT = /\.(?:md|mdx|markdown|rst|adoc)$/i

/** Folders of third-party or installed files, left out of the inventory. */
const THIRD_PARTY = /(?:^|\/)(?:node_modules|vendor|third_party|\.yarn)\//

/**
 * Release notes and changelog fragments: counted, not listed. A changelog or
 * release notes file anywhere, `HISTORY`, `NEWS` and `CHANGES` at the root
 * only, the folders of release tooling, and a `fragments/` folder under
 * `notes/` or `changes/`. A design note in `docs/notes/` stays a document.
 */
const RELEASE_NOTES_FILE =
  /(?:^|\/)(?:changelog|release[-_ ]?notes?)(?:\.[^/]+)?$|^(?:history|news|changes)(?:\.[^/]+)?$/i
const RELEASE_NOTES_FOLDER =
  /(?:^|\/)(?:changelog\.d|\.changeset|newsfragments|release[-_]?notes|(?:notes|changes)\/fragments)\//i

/**
 * Files on how people work on the repository, at the root or in `docs/`, and
 * the folders of the settings of the tools at the root (`.github/` and the
 * like).
 */
const WORKING_RULES_FILE =
  /^(?:docs\/)?(?:contributing|code_of_conduct|security|support|governance|maintainers|codeowners|agents)(?:\.[^/]+)?$/i
const TOOL_FOLDER = /^\.[^/]+\//

/** Folders and names of guides. */
const GUIDE_PATH =
  /(?:^|[/_.-])(?:tutorials?|tutoriels?|guides?|how-?tos?|runbooks?|getting[-_]started|quick[-_]?start|faq)(?:[/_.-]|$)/i

/** Folders where teams keep their design documents. */
const DESIGN_FOLDER_NAMES =
  'rfcs?|designs?|design[-_]docs?|proposals?|decisions|specs?|keps|enhancements'
const DESIGN_FOLDER = new RegExp(`(?:^|/)(?:${DESIGN_FOLDER_NAMES})/`, 'i')

/** Folders of tests, whose documents are inputs of the tests. */
const TEST_FOLDER =
  /(?:^|\/)(?:tests?|__tests__|fixtures?|__fixtures__|testdata)\//i

/**
 * File names of a template: `_YYYY-MM-DD-title.md`, `template.md`,
 * `0000-template.md`. A title that starts with the word, such as
 * `0012-template-literals.md`, is not one.
 */
const TEMPLATE_NAME = /^_|(?:^|[_.-])template\.[^.]+$|yyyy/i

/**
 * File names of an input or an expected output of a test kept next to a
 * specification: `test.md`, `test2.md`, `test3-curie.md`,
 * `test1.expected.md`. A title such as `test-plan.md` is not one.
 */
const TEST_INPUT_NAME = /^test(?:\d+(?:[-_][^.]*)?)?(?:\.expected)?\.[^.]+$/i

/** The index of a design folder: `rfcs/index.md`, not `rfcs/42/index.md`. */
const DESIGN_FOLDER_INDEX = new RegExp(
  `(?:^|/)(?:${DESIGN_FOLDER_NAMES})/index\\.[^/.]+$`,
  'i'
)

/** File names of a draft. */
const DRAFT_NAME = /(?:^|[/_.-])(?:draft|brouillon|wip)(?:[_.-])/i

const NOT_LETTER_BEFORE = '(?<![\\p{L}])'
const NOT_LETTER_AFTER = '(?![\\p{L}])'
const words = (list: string) =>
  new RegExp(`${NOT_LETTER_BEFORE}(?:${list})${NOT_LETTER_AFTER}`, 'iu')

/**
 * A status that says that the document is not decided, whatever else it
 * says: "Final draft", "Not approved yet", "Proposed, to be approved".
 */
const UNDECIDED = words(
  'draft|brouillon|proposed|propos[ée]+s?|wip|work in progress|under review|[àa] relire|pending (?:approval|review|acceptance|decision)|to be (?:approved|accepted|decided)|not (?:yet )?(?:approved|accepted|decided|validated|final)|pas (?:encore )?(?:approuv[ée]+s?|valid[ée]+s?|d[ée]cid[ée]+s?)|non (?:approuv[ée]+s?|valid[ée]+s?)'
)
/** A status that says that the document is decided. */
const DECIDED = words(
  'approved?|approuv[ée]+s?|accepted|accept[ée]+s?|adopted|adopt[ée]+s?|arbitr[ée]+s?|implemented|ratified|final|completed?|done|in-progress|shipped|livr[ée]+s?|valid[ée]+s?|decided|d[ée]cid[ée]+s?'
)
/** A status that says that the document is not decided yet. */
const DRAFTY = words(
  'draft|brouillon|proposed|propos[ée]+s?|wip|under review|(?:in )?review|en cours|[àa] relire|pending|exploration|open|ouverte?s?|discussion|ideas?|id[ée]es?'
)
/** A status that says that the document no longer applies. */
const SUPERSEDED = words(
  'superseded|remplac[ée]+s?|deprecated|obsol[eè]tes?|rejected|rejet[ée]+s?|withdrawn|abandonn[ée]+s?|replaced'
)

/**
 * Words that weigh a choice: a decision record explains why, a set of
 * instructions only says what to do. "Must" and "rules" are not among them.
 */
const DELIBERATION_WORDS = new RegExp(
  `${NOT_LETTER_BEFORE}(?:d[ée]cisions?|decided|we (?:will|chose|decided)|nous avons (?:choisi|d[ée]cid[ée])|rationale|motivation|trade-?offs?|alternatives?|options? considered|consequences|cons[ée]quences|supersedes?|remplace|amendements?|amendments?|fait autorit[ée]|authoritative|proposal|proposition)${NOT_LETTER_AFTER}`,
  'giu'
)
/** Words that a decision uses. */
const DECISION_WORDS = new RegExp(
  `${NOT_LETTER_BEFORE}(?:d[ée]cisions?|decided|amendements?|amendments?|r[èe]gles?|rules?|fait autorit[ée]|authoritative|supersedes?|remplace|we will|we chose|nous avons choisi|must not|ne doit|doit|must|invariants?|rationale|trade-?offs?|alternatives? considered|options? considered|consequences|cons[ée]quences)${NOT_LETTER_AFTER}`,
  'giu'
)
/** The text of a numbered heading: `3. Title`, `§4 Title`, `4.2 Title`. */
const NUMBERED = String.raw`(?:§[ \t]*)?\d+(?:\.\d+)*\.?[ \t]+\S`
/** Numbered headings of Markdown (`## 3.`) and AsciiDoc (`== 3.`). */
const NUMBERED_HEADING = {
  markdown: new RegExp(`^#{2,4}[ \\t]+${NUMBERED}`, 'gm'),
  adoc: new RegExp(`^={2,4}[ \\t]+${NUMBERED}`, 'gm'),
}
/** A numbered line of reStructuredText, a heading when an underline follows. */
const RST_NUMBERED = new RegExp(`^${NUMBERED}`)
/** The underline (or overline) of a reStructuredText heading. */
const RST_ADORNMENT = /^([=\-~^"'`#*+:.])\1{2,}[ \t]*$/
/**
 * Named rules defined in bold at the start of a line: `**R6a — …**`, or
 * `*R6a — …*` in AsciiDoc.
 */
const RULE_DEFINITION = /^[ \t]*(?:[-*][ \t]+)?\*\*([A-Z]{1,3}\d+[a-z]?)\b/gm
const ADOC_RULE_DEFINITION =
  /^[ \t]*(?:[-*][ \t]+)?\*{1,2}([A-Z]{1,3}\d+[a-z]?)\b/gm
/** Fenced code blocks of Markdown, and listing blocks of AsciiDoc. */
const MARKDOWN_FENCE = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm
const ADOC_BLOCK = /^(-{4,}|\.{4,})[ \t]*\n[\s\S]*?^\1[ \t]*$/gm
/** A short name in a title: "RFC 12", "Appendix H", "Exploration 01". */
const SHORT_NAME =
  /(?<![\p{L}\p{N}])(\p{Lu}[\p{L}]+)[ \t]+(\p{Lu}|\d{1,4})(?![\p{L}\p{N}])/gu

/**
 * A status line: `Status: …`, `**Statut** : …`, `> State: …`, the field
 * `:Status: …` of reStructuredText or the attribute `:status: …` of AsciiDoc.
 */
const STATUS_LINE =
  /^(?:[ \t>*_-]*\**[ \t]*|[ \t]*:)(?:status|statut|state|état)[ \t]*\**[ \t]*:[ \t]*\**[ \t]*(.+)$/im
/** A status key in a YAML front matter. */
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const FRONT_MATTER_STATUS = /^(?:status|statut|state):[ \t]*(.+)$/im

/** Decision words per hundred lines above which a document looks decided. */
const DENSE_DECISION_WORDS = 4
/**
 * Deliberation words per hundred lines below which a document without a
 * status, outside a design folder, is not a probable decision. Measured on
 * public repositories, long guides and instructions for coding agents, which
 * use "must" and "rules" as densely as a decision, stay between 1.2 and 1.9.
 * A record that explains its choice writes more of these words.
 */
const DELIBERATE_DOCUMENT = 3
/** Numbered headings from which a document looks like a design document. */
const MANY_NUMBERED_HEADINGS = 3
/** Lines below which a document without a status is not a probable decision. */
const LONG_DOCUMENT_LINES = 60

/** Documents read at the same time. */
const READ_CONCURRENCY = 16

/** The traits of one document that its class depends on. */
export interface DocumentTraits {
  path: string
  title: string | null
  status: string | null
  shortNames: string[]
  rules: string[]
  lines: number
  /** Decision words per hundred lines. */
  decisionDensity: number
  /** Deliberation words per hundred lines. */
  deliberationDensity: number
  numberedHeadings: number
}

type Syntax = 'markdown' | 'rst' | 'adoc'

/** The first sentence of a status, without the marks of Markdown. */
function firstSentence(value: string): string | null {
  const plain = value
    .replace(/[*_`]+/g, '')
    .replace(/^["']|["']$/g, '')
    // A parenthesis adds a detail: "Accepted (2026-03-02)", "the first
    // parts (§1 to §3) are approved". The sentence goes on after it.
    .replace(/[ \t]*\([^()]*\)/g, '')
    .trim()
  const sentence = plain.split(/(?<=[.;!?])\s|[;—–]| - /, 1)[0]!.trim()
  const trimmed = sentence.replace(/[.;!?,]+$/, '').trim()
  return trimmed === '' ? null : trimmed
}

/**
 * The status written in the head of a document: a key of its YAML front
 * matter, or a status line in its first lines. Null without one.
 */
export function headStatus(
  text: string,
  syntax: Syntax = 'markdown'
): string | null {
  const front = FRONT_MATTER.exec(text)
  if (front !== null) {
    const value = FRONT_MATTER_STATUS.exec(front[1]!)?.[1]
    if (value !== undefined) return firstSentence(value)
  }
  // A code block never gives the status. Its lines stay, empty, so that
  // the head keeps its length.
  const blank = (block: string) => block.replace(/[^\n]/g, '')
  const code =
    syntax === 'markdown'
      ? text.replace(FRONT_MATTER, blank).replace(MARKDOWN_FENCE, blank)
      : syntax === 'adoc'
        ? text.replace(ADOC_BLOCK, blank)
        : text
  const head = code.split('\n', STATUS_HEAD_LINES).join('\n')
  const value = STATUS_LINE.exec(head)?.[1]
  return value === undefined ? null : firstSentence(value)
}

function syntaxOf(path: string): Syntax {
  if (/\.rst$/i.test(path)) return 'rst'
  if (/\.adoc$/i.test(path)) return 'adoc'
  return 'markdown'
}

/** The headings of reStructuredText: lines with an underline. */
function rstHeadings(lines: readonly string[]): string[] {
  const headings: string[] = []
  for (let i = 0; i + 1 < lines.length; i++) {
    const text = lines[i]!.trim()
    const under = RST_ADORNMENT.exec(lines[i + 1]!)
    if (text === '' || RST_ADORNMENT.test(text) || under === null) continue
    if (under[0].trim().length >= text.length) headings.push(text)
  }
  return headings
}

/** The title and the numbered headings of a document, in its syntax. */
function structure(
  syntax: Syntax,
  body: string
): { title: string | null; numberedHeadings: number } {
  if (syntax === 'rst') {
    const headings = rstHeadings(body.split('\n'))
    return {
      title: headings[0] ?? null,
      numberedHeadings: headings.filter(h => RST_NUMBERED.test(h)).length,
    }
  }
  if (syntax === 'adoc') {
    return {
      title: /^=[ \t]+(.+?)[ \t]*$/m.exec(body)?.[1]?.trim() ?? null,
      numberedHeadings: body.match(NUMBERED_HEADING.adoc)?.length ?? 0,
    }
  }
  return {
    title: /^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m.exec(body)?.[1]?.trim() ?? null,
    numberedHeadings: body.match(NUMBERED_HEADING.markdown)?.length ?? 0,
  }
}

/**
 * The traits of a document, read from its text. Markdown and MDX, AsciiDoc
 * and reStructuredText give their title and their headings in their own
 * syntax. Code blocks are left out, so that a comment of a shell block is
 * never a title.
 */
export function documentTraits(path: string, text: string): DocumentTraits {
  const syntax = syntaxOf(path)
  // A YAML front matter exists in Markdown only: in reStructuredText, the
  // same lines are a title between two adornments.
  const body =
    syntax === 'markdown'
      ? text.replace(FRONT_MATTER, '').replace(MARKDOWN_FENCE, '')
      : syntax === 'adoc'
        ? text.replace(ADOC_BLOCK, '')
        : text
  const { title, numberedHeadings } = structure(syntax, body)
  const shortNames = new Set<string>()
  for (const match of (title ?? '').matchAll(SHORT_NAME)) {
    shortNames.add(`${match[1]} ${match[2]}`)
  }
  const lines = text.split('\n').length
  const decisionWords = body.match(DECISION_WORDS)?.length ?? 0
  const deliberationWords = body.match(DELIBERATION_WORDS)?.length ?? 0
  const ruleDefinition =
    syntax === 'adoc' ? ADOC_RULE_DEFINITION : RULE_DEFINITION
  return {
    path,
    title,
    status: headStatus(text, syntax),
    shortNames: [...shortNames],
    rules: [...new Set([...body.matchAll(ruleDefinition)].map(m => m[1]!))],
    lines,
    decisionDensity: (decisionWords / Math.max(1, lines)) * 100,
    deliberationDensity: (deliberationWords / Math.max(1, lines)) * 100,
    numberedHeadings,
  }
}

/** Whether a path is a release note or a changelog fragment. */
export function isReleaseNote(path: string): boolean {
  return RELEASE_NOTES_FILE.test(path) || RELEASE_NOTES_FOLDER.test(path)
}

/** The class and the marks of a document, from its path and its traits. */
export function classifyDocument(traits: DocumentTraits): {
  class: DocumentClass
  marks: DocumentMark[]
} {
  const { path, status } = traits
  if (WORKING_RULES_FILE.test(path) || TOOL_FOLDER.test(path)) {
    return { class: 'working-rules', marks: [] }
  }
  // In a design folder, only a folder names a guide: a file name such as
  // `0042-user-guide-redesign.md` is the title of a design.
  const designed = DESIGN_FOLDER.test(path) && !TEST_FOLDER.test(path)
  const folders = path.slice(0, path.lastIndexOf('/') + 1)
  if (GUIDE_PATH.test(designed ? folders : path)) {
    return { class: 'guide', marks: [] }
  }
  const fileName = path.slice(path.lastIndexOf('/') + 1)
  if (TEMPLATE_NAME.test(fileName) || TEST_INPUT_NAME.test(fileName)) {
    return { class: 'guide', marks: [] }
  }

  const marks: DocumentMark[] = []
  if (status !== null && SUPERSEDED.test(status)) marks.push('superseded')
  // A word that says "not decided" wins over a word of decision.
  const undecided = status !== null && UNDECIDED.test(status)
  const decided = status !== null && DECIDED.test(status) && !undecided
  const drafty =
    undecided || (status !== null && DRAFTY.test(status) && !decided)
  if (DRAFT_NAME.test(fileName) || drafty) return { class: 'draft', marks }

  const shaped =
    traits.numberedHeadings >= MANY_NUMBERED_HEADINGS ||
    traits.rules.length > 0 ||
    traits.decisionDensity >= DENSE_DECISION_WORDS
  // A design folder's own README or index lists its documents.
  const readme =
    /^readme\.[^/]+$/i.test(fileName) || DESIGN_FOLDER_INDEX.test(path)
  if (designed && !readme) {
    return {
      class: 'probable-decision',
      marks: status === null ? [...marks, 'no-status'] : marks,
    }
  }
  if (status !== null && (decided || marks.includes('superseded')) && shaped) {
    return { class: 'probable-decision', marks }
  }
  // Without a status, a document needs the structure of a decision record
  // as well as its words: a guide about decisions uses the words alone. It
  // also needs words that weigh a choice: a set of instructions for coding
  // agents has the structure and the word "must", and weighs nothing.
  const structured =
    traits.numberedHeadings >= MANY_NUMBERED_HEADINGS || traits.rules.length > 0
  if (
    status === null &&
    !readme &&
    structured &&
    traits.decisionDensity >= DENSE_DECISION_WORDS &&
    traits.deliberationDensity >= DELIBERATE_DOCUMENT &&
    traits.lines >= LONG_DOCUMENT_LINES
  ) {
    return { class: 'probable-decision', marks: ['no-status'] }
  }
  return { class: 'guide', marks }
}

/** The order of the classes in the inventory. */
const CLASS_ORDER = new Map(
  ['probable-decision', 'draft', 'guide', 'working-rules'].map((c, i) => [c, i])
)

/** The same text, whatever its spacing. */
function textHash(text: string): string {
  return createHash('sha256')
    .update(text.replace(/\s+/g, ' ').trim())
    .digest('hex')
}

/**
 * Of the documents that hold the same text, the one that the others copy:
 * a document under `docs/` first, then the shortest path, then the first
 * path in order.
 */
function original(paths: readonly string[]): string {
  return [...paths].sort((a, b) => {
    const docs = Number(b.startsWith('docs/')) - Number(a.startsWith('docs/'))
    if (docs !== 0) return docs
    const depth = a.split('/').length - b.split('/').length
    if (depth !== 0) return depth
    return a < b ? -1 : 1
  })[0]!
}

async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await task(items[i]!)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  )
  return results
}

function lastFolder(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

/**
 * Reads the repository at `path` and returns the inventory of its documents.
 * The inventory is checked against the published schema before it is
 * returned.
 */
export async function createInventory(
  path: string,
  options: InventoryOptions
): Promise<Inventory> {
  const repo = await Repository.open(path, options.ref ?? 'HEAD')
  return inventoryOf(repo, {
    ...options,
    name: options.name ?? lastFolder(repo.path),
  })
}

/** The documents of a repository, and what the engine read to list them. */
export interface InventoryDocuments {
  /** Documents of the repository, by class and then by path. */
  documents: InventoryDocument[]
  /** Folder of the decision records, left out of the inventory. */
  decisionsDir: string
  /** Number of release notes and changelog fragments, not listed. */
  releaseNotes: number
  /** The text of each document, by its path. */
  texts: ReadonlyMap<string, string>
  /** The citations of the documents in the code, line by line. */
  citations: CitationCollector
  /** The assist settings of compadr.yml. */
  assist: AssistSettings
}

/** The inventory of a repository already open, as `createInventory` gives it. */
export async function inventoryOf(
  repo: Repository,
  options: Omit<InventoryOptions, 'ref'> & { name: string }
): Promise<Inventory> {
  const { documents, decisionsDir, releaseNotes, citations } =
    await readInventoryDocuments(repo, options.adrDir)
  return InventorySchema.parse({
    schemaVersion: INVENTORY_SCHEMA_VERSION,
    generator: { name: 'compadr', version: options.generatorVersion },
    repository: {
      name: options.name,
      ref: repo.ref,
      commit: repo.commit,
      decisionsDir,
    },
    generatedAt: toTimestamp(
      Math.floor((options.now ?? new Date()).getTime() / 1000)
    ),
    documents,
    releaseNotes,
    citingFiles: citations.filesCiting(
      documents
        .filter(d => d.class === 'probable-decision' || d.class === 'draft')
        .map(d => d.path)
    ),
    brokenCitations: citations.broken,
  })
}

/**
 * Lists the documents of a repository already open and searches the code for
 * their citations. `inventoryOf` keeps the counts of the citations; a caller
 * that needs the citing files of each section reads them from `citations`.
 */
export async function readInventoryDocuments(
  repo: Repository,
  adrDir?: string
): Promise<InventoryDocuments> {
  const folder = await resolveDecisionsFolder(repo, adrDir)
  const inDecisionsFolder = (file: string) =>
    file.startsWith(`${folder.dir}/`) && isRecordPath(file)

  const paths = [...repo.files]
    .filter(
      file =>
        DOCUMENT.test(file) &&
        !THIRD_PARTY.test(file) &&
        !inDecisionsFolder(file)
    )
    .sort()
  const releaseNotes = paths.filter(isReleaseNote)
  const listed = paths.filter(file => !isReleaseNote(file))
  const texts = await mapLimited(listed, READ_CONCURRENCY, file =>
    repo.read(file)
  )

  const byHash = new Map<string, string[]>()
  const hashes = texts.map(textHash)
  hashes.forEach((hash, i) => {
    const same = byHash.get(hash) ?? []
    same.push(listed[i]!)
    byHash.set(hash, same)
  })

  const read = listed.map((file, i) => {
    const traits = documentTraits(file, texts[i]!)
    return { traits, ...classifyDocument(traits) }
  })
  // Two probable decisions or drafts with the same file name and the same
  // short name are copies too, even when a few lines differ between them.
  const byName = new Map<string, string[]>()
  for (const { traits, class: documentClass } of read) {
    if (documentClass !== 'probable-decision' && documentClass !== 'draft') {
      continue
    }
    const name = traits.path.slice(traits.path.lastIndexOf('/') + 1)
    for (const shortName of traits.shortNames) {
      const key = `${name}\0${shortName}`
      byName.set(key, [...(byName.get(key) ?? []), traits.path])
    }
  }
  const copyOf = (file: string, i: number): string | null => {
    const groups = [
      byHash.get(hashes[i]!)!,
      ...[...byName.values()].filter(group => group.includes(file)),
    ]
    for (const group of groups) {
      if (group.length > 1 && original(group) !== file) return original(group)
    }
    return null
  }
  const copies = listed.map(copyOf)

  // Only the documents that may hold decisions own their named rules: a
  // guide that quotes "R6a" does not define it.
  const citations = await collectCitations(
    repo,
    read.map(({ traits, class: documentClass }, i) => ({
      path: traits.path,
      shortNames: traits.shortNames,
      rules:
        documentClass === 'probable-decision' || documentClass === 'draft'
          ? traits.rules
          : [],
      copyOf: copies[i]!,
      text: texts[i]!,
    })),
    folder.dir,
    isReleaseNote
  )

  const documents: InventoryDocument[] = listed.map((file, i) => {
    const text = texts[i]!
    const { traits, marks } = read[i]!
    const documentClass = read[i]!.class
    const copy = copies[i]!
    return {
      path: file,
      title: traits.title,
      class: documentClass,
      marks: copy === null ? marks : ['copy', ...marks],
      status: traits.status,
      shortNames: traits.shortNames,
      rules: traits.rules,
      copyOf: copy,
      lines: traits.lines,
      bytes: Buffer.byteLength(text),
      excludedFromAssist: excludedFromAssist(folder.config.assist, file),
      citations: citations.citationsOf(file),
    }
  })
  documents.sort(
    (a, b) =>
      CLASS_ORDER.get(a.class)! - CLASS_ORDER.get(b.class)! ||
      (a.path < b.path ? -1 : 1)
  )

  return {
    documents,
    decisionsDir: folder.dir,
    releaseNotes: releaseNotes.length,
    texts: new Map(listed.map((file, i) => [file, texts[i]!])),
    citations,
    assist: folder.config.assist,
  }
}
