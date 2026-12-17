// The citations of the documents of the inventory in the code. The code
// cites a document by a short name of its title ("Appendix H"), by its file
// name or its path, or by a rule that it defines ("R6a"). A number of
// section may follow the name ("Appendix H §9"). A citation is broken when
// its path names no file of the repository, or when its section names no
// numbered heading of the document.
//
// The engine runs two searches with `git grep` for all the documents, one
// for the names and one for the paths, then shares the lines out among them.
import {
  CITING_ZONES_LISTED,
  type BrokenCitation,
  type DocumentCitations,
} from '@compadr/format'
import { forEachGitLine } from './git.ts'
import type { Repository } from './repository.ts'
import { forEachLineWithText } from './text-search.ts'
import { zoneRoot } from './zones.ts'

/** What the search needs to know of one document of the inventory. */
export interface CitableDocument {
  path: string
  shortNames: readonly string[]
  /** Rules that the document defines. Only the first owner of a rule keeps it. */
  rules: readonly string[]
  /** For a copy, the path of its original, which takes its citations. */
  copyOf: string | null
  text: string
}

/** Files that are documentation or third-party code, left out of the search. */
const NOT_CODE = [
  ':(exclude)*.md',
  ':(exclude)*.mdx',
  ':(exclude)*.markdown',
  ':(exclude)*.rst',
  ':(exclude)*.adoc',
  ':(exclude)*.txt',
  ':(exclude).yarn/**',
  ':(exclude)**/node_modules/**',
  ':(exclude)**/vendor/**',
  ':(exclude)**/third_party/**',
  ':(exclude)**/*.min.js',
  ':(exclude)**/*.lock',
  ':(exclude)**/package-lock.json',
]

/** File names too common to cite one document. */
const GENERIC_NAMES =
  /^(?:readme|index|changelog|changes|contributing|license|licence|security|agents|notes|todo|overview|intro|introduction|design|spec|api|faq)\.[^.]+$/i

/** A path to a document, with at least one folder. */
const DOCUMENT_PATH_SEARCH =
  '[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]*\\.(md|mdx|markdown|rst|adoc)'
const DOCUMENT_PATH =
  /(?<![\w./:-])((?:\.{1,2}\/)*[\w.-]+\/[\w./-]*\.(?:md|mdx|markdown|rst|adoc))(?![\w])/g

/** A number of section after a name: "§9", "§ 8.3", "section 4.2". */
const SECTION = /^[ \t,]*(?:§|section[ \t]+|sect\.[ \t]*)[ \t]*(\d+(?:\.\d+)*)/i

/** The numbers of the numbered headings of a Markdown document. */
const HEADING_NUMBER =
  /^#{1,6}[ \t]+(?:§[ \t]*)?(\d+(?:\.\d+)*)\.?(?=[ \t]|$)/gm

/** Test files, whose paths to documents are often made up. */
const TEST_FILE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures|testdata|test_data)\/|[._-](?:test|spec)\.[^/]+$|_test\.[^/]+$/i

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The cited section numbers that a document can be checked against. */
function headingNumbers(path: string, text: string): Set<string> | null {
  if (!/\.(?:md|mdx|markdown)$/i.test(path)) return null
  const numbers = new Set(
    [...text.matchAll(HEADING_NUMBER)].map(match => match[1]!)
  )
  return numbers.size === 0 ? null : numbers
}

/**
 * Whether a document holds a cited section. A subsection such as "6.1" also
 * exists when section 6 has no numbered subheading: the number then names an
 * item of a numbered list of section 6.
 */
function sectionExists(numbers: ReadonlySet<string>, section: string): boolean {
  const below = (parent: string) =>
    [...numbers].some(number => number.startsWith(`${parent}.`))
  if (numbers.has(section) || below(section)) return true
  const dot = section.lastIndexOf('.')
  if (dot === -1) return false
  const parent = section.slice(0, dot)
  return numbers.has(parent) && !below(parent)
}

/** `path` without `./` and `..` segments, or null when it leaves the root. */
function normalize(path: string): string | null {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length === 0) return null
      parts.pop()
    } else {
      parts.push(part)
    }
  }
  return parts.join('/')
}

/** One citation of a document in a line of the code. */
export interface DocumentCitation {
  file: string
  /** The name, the rule or the path that cites the document, as written. */
  term: string
  /** The number of the section that follows the term, such as "8.3". */
  section: string | null
}

interface Tally {
  count: number
  files: Set<string>
  sections: Map<string, number>
  citations: DocumentCitation[]
}

/**
 * Shares out the lines of the code among the documents that they cite. The
 * caller feeds every line of the code that may hold a citation, then reads
 * the citations of each document and the broken ones.
 */
export class CitationCollector {
  private readonly owners = new Map<string, string>()
  private readonly termPattern: RegExp | null
  private readonly tallies = new Map<string, Tally>()
  private readonly headings = new Map<string, Set<string> | null>()
  private readonly documentByName = new Map<string, string[]>()
  private readonly originals = new Map<string, string>()
  readonly broken: BrokenCitation[] = []

  private readonly files: ReadonlySet<string>
  private readonly folders = new Set<string>()
  private readonly countedAside: (path: string) => boolean

  /**
   * `countedAside` names the documents that the inventory counts without
   * listing, such as release notes: a path to one of them is never broken.
   */
  constructor(
    documents: readonly CitableDocument[],
    files: ReadonlySet<string>,
    countedAside: (path: string) => boolean = () => false
  ) {
    this.files = files
    this.countedAside = countedAside
    for (const file of files) {
      let end = file.lastIndexOf('/')
      while (end > 0) {
        const folder = file.slice(0, end)
        if (this.folders.has(folder)) break
        this.folders.add(folder)
        end = folder.lastIndexOf('/')
      }
    }
    const own = (term: string, path: string) => {
      if (!this.owners.has(term)) this.owners.set(term, path)
    }
    // The originals take their names first, so that a copy never owns one.
    const ordered = [...documents].sort(
      (a, b) => Number(a.copyOf !== null) - Number(b.copyOf !== null)
    )
    for (const document of ordered) {
      const name = document.path.slice(document.path.lastIndexOf('/') + 1)
      const list = this.documentByName.get(name) ?? []
      list.push(document.path)
      this.documentByName.set(name, list)
      this.headings.set(
        document.path,
        headingNumbers(document.path, document.text)
      )
      if (document.copyOf !== null) {
        this.originals.set(document.path, document.copyOf)
        continue
      }
      this.tallies.set(document.path, {
        count: 0,
        files: new Set(),
        sections: new Map(),
        citations: [],
      })
      for (const shortName of document.shortNames) own(shortName, document.path)
      for (const rule of document.rules) own(rule, document.path)
      if (!GENERIC_NAMES.test(name)) own(name, document.path)
    }
    // The longest terms first, so that "RFC 12" wins over "RFC 1".
    const terms = [...this.owners.keys()].sort((a, b) => b.length - a.length)
    this.termPattern =
      terms.length === 0
        ? null
        : new RegExp(
            `(?<![\\p{L}\\p{N}_])(?:${terms.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}_])`,
            'gu'
          )
  }

  /** The names that cite a document, which the search reads as fixed texts. */
  terms(): string[] {
    return [...this.owners.keys()]
  }

  /**
   * The document that a path cited in `file` names. False when the path
   * names another file of the repository, or when the engine cannot tell:
   * a test makes up paths, and a path whose folder does not exist is often
   * built by the code. Null when the path names no file of a folder that
   * exists.
   */
  private resolvePath(file: string, cited: string): string | false | null {
    const folder = file.includes('/')
      ? file.slice(0, file.lastIndexOf('/'))
      : ''
    const candidates = [
      normalize(cited),
      normalize(folder === '' ? cited : `${folder}/${cited}`),
    ].filter((candidate): candidate is string => candidate !== null)
    for (const candidate of candidates) {
      if (!this.files.has(candidate)) continue
      return this.headings.has(candidate) ? candidate : false
    }
    // A path written from another folder: the document whose path ends with it.
    const tail = normalize(cited.replace(/^(?:\.{1,2}\/)+/, ''))
    if (tail === null || tail === '') return false
    const name = tail.slice(tail.lastIndexOf('/') + 1)
    for (const path of this.documentByName.get(name) ?? []) {
      if (path === tail || path.endsWith(`/${tail}`)) return path
    }
    for (const tracked of this.files) {
      if (tracked.endsWith(`/${tail}`)) return false
    }
    if (TEST_FILE.test(file)) return false
    const missing = candidates.find(candidate =>
      this.folders.has(candidate.slice(0, candidate.lastIndexOf('/')))
    )
    if (missing === undefined || this.countedAside(missing)) return false
    return null
  }

  private count(
    document: string,
    file: string,
    line: number,
    term: string,
    cited: string,
    section: string | null
  ): void {
    const tally = this.tallies.get(document)
    if (tally === undefined) return
    tally.count += 1
    tally.files.add(file)
    tally.citations.push({ file, term, section })
    if (section === null) return
    tally.sections.set(section, (tally.sections.get(section) ?? 0) + 1)
    const numbers = this.headings.get(document)
    if (numbers != null && !sectionExists(numbers, section)) {
      this.broken.push({
        file,
        line,
        cited,
        document,
        reason: 'missing-section',
      })
    }
  }

  /** Reads one line of a code file. */
  addLine(file: string, line: number, content: string): void {
    const covered: [number, number][] = []
    for (const match of content.matchAll(DOCUMENT_PATH)) {
      const cited = match[1]!
      const start = match.index
      const end = start + match[0].length
      covered.push([start, end])
      const resolved = this.resolvePath(file, cited)
      if (resolved === false) continue
      const section = SECTION.exec(content.slice(end))?.[1] ?? null
      const text = section === null ? cited : `${cited} §${section}`
      if (resolved === null) {
        this.broken.push({
          file,
          line,
          cited,
          document: null,
          reason: 'missing-document',
        })
      } else {
        const original = this.originals.get(resolved) ?? resolved
        this.count(original, file, line, cited, text, section)
      }
    }
    if (this.termPattern === null) return
    for (const match of content.matchAll(this.termPattern)) {
      const start = match.index
      if (covered.some(([from, to]) => start >= from && start < to)) continue
      const document = this.owners.get(match[0])!
      const end = start + match[0].length
      const sectionMatch = SECTION.exec(content.slice(end))
      const section = sectionMatch?.[1] ?? null
      const cited =
        sectionMatch === null
          ? match[0]
          : content.slice(start, end + sectionMatch[0].length).trim()
      this.count(document, file, line, match[0], cited, section)
    }
  }

  /** Code files that cite at least one of the documents. */
  filesCiting(paths: Iterable<string>): number {
    const files = new Set<string>()
    for (const path of paths) {
      for (const file of this.tallies.get(path)?.files ?? []) files.add(file)
    }
    return files.size
  }

  /**
   * Each citation of a document with its file, in the order of the files and
   * of their lines. Empty for a copy or an uncited document.
   */
  citationLinesOf(path: string): readonly DocumentCitation[] {
    return this.tallies.get(path)?.citations ?? []
  }

  /** The citations of a document, empty for a copy or an uncited document. */
  citationsOf(path: string): DocumentCitations {
    const tally = this.tallies.get(path)
    if (tally === undefined || tally.count === 0) {
      return { count: 0, files: 0, sections: [], zones: [] }
    }
    const zones = new Map<string, number>()
    for (const file of tally.files) {
      const zone = zoneRoot(file)
      zones.set(zone, (zones.get(zone) ?? 0) + 1)
    }
    const byCount = <T extends string>(entries: Iterable<[T, number]>) =>
      [...entries].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    return {
      count: tally.count,
      files: tally.files.size,
      sections: byCount(tally.sections).map(([section, count]) => ({
        section,
        count,
      })),
      zones: byCount(zones)
        .slice(0, CITING_ZONES_LISTED)
        .map(([zone]) => zone),
    }
  }
}

/**
 * Searches the code of the commit for the citations of the documents. One
 * search finds the names of all the documents as fixed texts, and one
 * `git grep -E` finds the paths: a single extended expression with hundreds
 * of names is many times slower on some platforms. `decisionsDir` holds the
 * records, which are not code.
 */
export async function collectCitations(
  repo: Repository,
  documents: readonly CitableDocument[],
  decisionsDir: string,
  countedAside?: (path: string) => boolean
): Promise<CitationCollector> {
  const collector = new CitationCollector(documents, repo.files, countedAside)
  const pathspec = ['.', `:(exclude)${decisionsDir}/**`, ...NOT_CODE]
  // A line that both searches find is read once.
  const rows = new Map<
    string,
    { file: string; line: number; content: string }
  >()
  const keep = (row: string) => {
    // <commit>:<file>\0<line>\0<content>
    const [location, line, ...content] = row.split('\0')
    if (location === undefined || line === undefined) return
    const file = location.slice(location.indexOf(':') + 1)
    rows.set(`${file}\0${line}`, {
      file,
      line: Number(line),
      content: content.join('\0'),
    })
  }
  await Promise.all([
    forEachLineWithText(
      repo.path,
      repo.commit,
      collector.terms(),
      pathspec,
      keep
    ),
    forEachGitLine(
      repo.path,
      'grep',
      [
        '-n',
        '-z',
        '-I',
        '-E',
        '-e',
        DOCUMENT_PATH_SEARCH,
        repo.commit,
        '--',
        ...pathspec,
      ],
      keep,
      { okExitCodes: [1] }
    ),
  ])
  const sorted = [...rows.values()].sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line
  )
  for (const row of sorted) collector.addLine(row.file, row.line, row.content)
  return collector
}
