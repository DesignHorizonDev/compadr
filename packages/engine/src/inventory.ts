// The inventory of the documents of a repository. The engine lists the
// documents outside the folder of the decision records, reads the status in
// the head of each one, and puts each one in a class. It reads the repository
// through `ls-tree` and `show` only, and sends nothing anywhere.
import { createHash } from 'node:crypto'
import {
  excludedFromAssist,
  INVENTORY_SCHEMA_VERSION,
  InventorySchema,
  STATUS_HEAD_LINES,
  type DocumentClass,
  type DocumentMark,
  type Inventory,
  type InventoryDocument,
} from '@compadr/format'
import { isRecordPath, resolveDecisionsFolder } from './decisions-folder.ts'
import { Repository, toTimestamp } from './repository.ts'

export interface InventoryOptions {
  /** Git reference to analyse. */
  ref?: string
  /** Folder of the decision records, as for the drift report. */
  adrDir?: string
  /** Name shown in the inventory. Defaults to the last folder of the path. */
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

/** Release notes and changelog fragments: counted, not listed. */
const RELEASE_NOTES_FILE =
  /(?:^|\/)(?:changelog|changes|history|news|release[-_ ]?notes?)(?:\.[^/]+)?$/i
const RELEASE_NOTES_FOLDER =
  /(?:^|\/)(?:changelog\.d|\.changeset|newsfragments|fragments|release[-_]?notes|notes)\//i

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
  /(?:^|[/_.-])(?:tutorials?|guides?|how-?tos?|runbooks?|getting[-_]started|quick[-_]?start|faq)(?:[/_.-]|$)/i

/** Folders where teams keep their design documents. */
const DESIGN_FOLDER =
  /(?:^|\/)(?:rfcs?|designs?|design[-_]docs?|proposals?|decisions|specs?|keps|enhancements)\//i

/** File names of a draft. */
const DRAFT_NAME = /(?:^|[/_.-])(?:draft|brouillon|wip)(?:[_.-])/i

const NOT_LETTER_BEFORE = '(?<![\\p{L}])'
const NOT_LETTER_AFTER = '(?![\\p{L}])'
const words = (list: string) =>
  new RegExp(`${NOT_LETTER_BEFORE}(?:${list})${NOT_LETTER_AFTER}`, 'iu')

/** A status that says that the document is decided. */
const DECIDED = words(
  'approved?|approuv[ée]+s?|accepted|accept[ée]+s?|adopted|adopt[ée]+s?|arbitr[ée]+s?|implemented|ratified|final|completed?|done|in[- ]progress|shipped|livr[ée]+s?|valid[ée]+s?|decided|d[ée]cid[ée]+s?'
)
/** A status that says that the document is not decided yet. */
const DRAFTY = words(
  'draft|brouillon|proposed|propos[ée]+s?|wip|under review|en cours|[àa] relire|pending|exploration|open|ouverte?s?|discussion'
)
/** A status that says that the document no longer applies. */
const SUPERSEDED = words(
  'superseded|remplac[ée]+s?|deprecated|obsol[eè]tes?|rejected|rejet[ée]+s?|withdrawn|abandonn[ée]+s?|replaced'
)

/** Words that a decision uses. */
const DECISION_WORDS = new RegExp(
  `${NOT_LETTER_BEFORE}(?:d[ée]cisions?|decided|amendements?|amendments?|r[èe]gles?|rules?|fait autorit[ée]|authoritative|supersedes?|remplace|we will|we chose|nous avons choisi|must not|ne doit|doit|must|invariants?|rationale|trade-?offs?|alternatives? considered|options? considered|consequences|cons[ée]quences)${NOT_LETTER_AFTER}`,
  'giu'
)
/** Numbered headings: `## 3.`, `## §4`, `### 4.2`. */
const NUMBERED_HEADING = /^#{2,4}[ \t]+(?:§[ \t]*)?\d+(?:\.\d+)*\.?[ \t]+\S/gm
/** Named rules defined in bold at the start of a line: `**R6a — …**`. */
const RULE_DEFINITION = /^[ \t]*(?:[-*][ \t]+)?\*\*([A-Z]{1,3}\d+[a-z]?)\b/gm
/** A short name in a title: "RFC 12", "Appendix H", "Exploration 01". */
const SHORT_NAME =
  /(?<![\p{L}\p{N}])(\p{Lu}[\p{L}]+)[ \t]+(\p{Lu}|\d{1,4})(?![\p{L}\p{N}])/gu

/** A status line: `Status: …`, `**Statut** : …`, `> State: …`. */
const STATUS_LINE =
  /^[ \t>*_-]*\**[ \t]*(?:status|statut|state|état)[ \t]*\**[ \t]*:[ \t]*\**[ \t]*(.+)$/im
/** A status key in a YAML front matter. */
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const FRONT_MATTER_STATUS = /^(?:status|statut|state):[ \t]*(.+)$/im

/** Decision words per hundred lines above which a document looks decided. */
const DENSE_DECISION_WORDS = 4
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
  numberedHeadings: number
}

/** The first sentence of a status, without the marks of Markdown. */
function firstSentence(value: string): string | null {
  const plain = value
    .replace(/[*_`]+/g, '')
    .replace(/^["']|["']$/g, '')
    .trim()
  const sentence = plain.split(/(?<=[.;!?])\s|[;(—–]| - /, 1)[0]!.trim()
  const trimmed = sentence.replace(/[.;!?,]+$/, '').trim()
  return trimmed === '' ? null : trimmed
}

/**
 * The status written in the head of a document: a key of its YAML front
 * matter, or a status line in its first lines. Null without one.
 */
export function headStatus(text: string): string | null {
  const front = FRONT_MATTER.exec(text)
  if (front !== null) {
    const value = FRONT_MATTER_STATUS.exec(front[1]!)?.[1]
    if (value !== undefined) return firstSentence(value)
  }
  const head = text.split('\n', STATUS_HEAD_LINES).join('\n')
  const value = STATUS_LINE.exec(head)?.[1]
  return value === undefined ? null : firstSentence(value)
}

/** The traits of a document, read from its text. */
export function documentTraits(path: string, text: string): DocumentTraits {
  const body = text.replace(FRONT_MATTER, '')
  const title = /^#[ \t]+(.+?)[ \t#]*$/m.exec(body)?.[1]?.trim() ?? null
  const shortNames = new Set<string>()
  for (const match of (title ?? '').matchAll(SHORT_NAME)) {
    shortNames.add(`${match[1]} ${match[2]}`)
  }
  const lines = text.split('\n').length
  const decisionWords = text.match(DECISION_WORDS)?.length ?? 0
  return {
    path,
    title,
    status: headStatus(text),
    shortNames: [...shortNames],
    rules: [...new Set([...text.matchAll(RULE_DEFINITION)].map(m => m[1]!))],
    lines,
    decisionDensity: (decisionWords / Math.max(1, lines)) * 100,
    numberedHeadings: text.match(NUMBERED_HEADING)?.length ?? 0,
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
  if (GUIDE_PATH.test(path)) return { class: 'guide', marks: [] }

  const marks: DocumentMark[] = []
  if (status !== null && SUPERSEDED.test(status)) marks.push('superseded')
  const decided = status !== null && DECIDED.test(status)
  const drafty = status !== null && DRAFTY.test(status) && !decided
  const fileName = path.slice(path.lastIndexOf('/') + 1)
  if (DRAFT_NAME.test(fileName) || drafty) return { class: 'draft', marks }

  const shaped =
    traits.numberedHeadings >= MANY_NUMBERED_HEADINGS ||
    traits.rules.length > 0 ||
    traits.decisionDensity >= DENSE_DECISION_WORDS
  const readme = /^readme\.[^/]+$/i.test(fileName)
  if (DESIGN_FOLDER.test(path) && !readme) {
    return {
      class: 'probable-decision',
      marks: status === null ? [...marks, 'no-status'] : marks,
    }
  }
  if (status !== null && (decided || marks.includes('superseded')) && shaped) {
    return { class: 'probable-decision', marks }
  }
  // Without a status, a document needs the structure of a decision record
  // as well as its words: a guide about decisions uses the words alone.
  const structured =
    traits.numberedHeadings >= MANY_NUMBERED_HEADINGS || traits.rules.length > 0
  if (
    status === null &&
    !readme &&
    structured &&
    traits.decisionDensity >= DENSE_DECISION_WORDS &&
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
  const folder = await resolveDecisionsFolder(repo, options.adrDir)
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

  const documents: InventoryDocument[] = listed.map((file, i) => {
    const text = texts[i]!
    const traits = documentTraits(file, text)
    const { class: documentClass, marks } = classifyDocument(traits)
    const same = byHash.get(hashes[i]!)!
    const copyOf =
      same.length > 1 && original(same) !== file ? original(same) : null
    return {
      path: file,
      title: traits.title,
      class: documentClass,
      marks: copyOf === null ? marks : ['copy', ...marks],
      status: traits.status,
      shortNames: traits.shortNames,
      rules: traits.rules,
      copyOf,
      lines: traits.lines,
      bytes: Buffer.byteLength(text),
      excludedFromAssist: excludedFromAssist(folder.config.assist, file),
    }
  })
  documents.sort(
    (a, b) =>
      CLASS_ORDER.get(a.class)! - CLASS_ORDER.get(b.class)! ||
      (a.path < b.path ? -1 : 1)
  )

  return InventorySchema.parse({
    schemaVersion: INVENTORY_SCHEMA_VERSION,
    generator: { name: 'compadr', version: options.generatorVersion },
    repository: {
      name: options.name ?? lastFolder(path),
      ref: repo.ref,
      commit: repo.commit,
      decisionsDir: folder.dir,
    },
    generatedAt: toTimestamp(
      Math.floor((options.now ?? new Date()).getTime() / 1000)
    ),
    documents,
    releaseNotes: releaseNotes.length,
  })
}
