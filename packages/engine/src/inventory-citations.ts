// The citations of the documents of the inventory in the code. The code
// cites a document by a short name of its title ("Appendix H"), by its file
// name or its path, or by a rule that it defines ("R6a"). A number of
// section may follow the name ("Appendix H §9"). A citation is broken when
// its path names no file of the repository, or when its section names no
// numbered heading of the document.
//
// The engine runs one `git grep` for all the documents, then shares the lines
// out among them.
import {
  CITING_ZONES_LISTED,
  type BrokenCitation,
  type DocumentCitations,
} from '@compadr/format'
import { forEachGitLine } from './git.ts'
import type { Repository } from './repository.ts'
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

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// `git grep -E` reads POSIX extended expressions, which escape the same way.
const escapeExtended = escapeRegExp

/** The cited section numbers that a document can be checked against. */
function headingNumbers(path: string, text: string): Set<string> | null {
  if (!/\.(?:md|mdx|markdown)$/i.test(path)) return null
  const numbers = new Set(
    [...text.matchAll(HEADING_NUMBER)].map(match => match[1]!)
  )
  return numbers.size === 0 ? null : numbers
}

function sectionExists(numbers: ReadonlySet<string>, section: string): boolean {
  if (numbers.has(section)) return true
  for (const number of numbers) {
    if (number.startsWith(`${section}.`)) return true
  }
  return false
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

interface Tally {
  count: number
  files: Set<string>
  sections: Map<string, number>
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

  constructor(
    documents: readonly CitableDocument[],
    files: ReadonlySet<string>
  ) {
    this.files = files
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

  /** The patterns of the search, for `git grep -E`. */
  searchPatterns(): string[] {
    return [
      ...[...this.owners.keys()].map(escapeExtended),
      DOCUMENT_PATH_SEARCH,
    ]
  }

  /**
   * The document that a path cited in `file` names. False when the path
   * names another file of the repository, null when it names none.
   */
  private resolvePath(file: string, cited: string): string | false | null {
    const folder = file.includes('/')
      ? file.slice(0, file.lastIndexOf('/'))
      : ''
    for (const candidate of [
      normalize(cited),
      normalize(folder === '' ? cited : `${folder}/${cited}`),
    ]) {
      if (candidate === null || !this.files.has(candidate)) continue
      return this.headings.has(candidate) ? candidate : false
    }
    // A path written from another folder: the document whose path ends with it.
    const tail = normalize(cited.replace(/^(?:\.{1,2}\/)+/, ''))
    if (tail === null || tail === '') return null
    const name = tail.slice(tail.lastIndexOf('/') + 1)
    for (const path of this.documentByName.get(name) ?? []) {
      if (path === tail || path.endsWith(`/${tail}`)) return path
    }
    for (const tracked of this.files) {
      if (tracked.endsWith(`/${tail}`)) return false
    }
    return null
  }

  private count(
    document: string,
    file: string,
    line: number,
    cited: string,
    section: string | null
  ): void {
    const tally = this.tallies.get(document)
    if (tally === undefined) return
    tally.count += 1
    tally.files.add(file)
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
        this.count(original, file, line, text, section)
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
      this.count(document, file, line, cited, section)
    }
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
 * Searches the code of the commit for the citations of the documents, with
 * one `git grep`. `decisionsDir` holds the records, which are not code.
 */
export async function collectCitations(
  repo: Repository,
  documents: readonly CitableDocument[],
  decisionsDir: string
): Promise<CitationCollector> {
  const collector = new CitationCollector(documents, repo.files)
  const patterns = collector.searchPatterns().flatMap(p => ['-e', p])
  await forEachGitLine(
    repo.path,
    'grep',
    [
      '-n',
      '-z',
      '-I',
      '-E',
      ...patterns,
      repo.commit,
      '--',
      '.',
      `:(exclude)${decisionsDir}/**`,
      ...NOT_CODE,
    ],
    row => {
      // <commit>:<file>\0<line>\0<content>
      const [location, line, ...content] = row.split('\0')
      if (location === undefined || line === undefined) return
      const file = location.slice(location.indexOf(':') + 1)
      collector.addLine(file, Number(line), content.join('\0'))
    },
    { okExitCodes: [1] }
  )
  return collector
}
