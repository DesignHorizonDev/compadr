// The audit of a declared feature: what the repository holds for the code
// under its paths. The engine counts the test files and the documents under
// the paths, the documents elsewhere whose text names a path, the owners
// that CODEOWNERS gives to the files, and the authors of the commits of the
// last 12 months. It reads the tracked files and runs, for all the features,
// one `git grep`, one `git show` and one `git log`. The audit counts files
// and commits: it gives no drift signal.
import type { Feature, FeatureAudit } from '@compadr/format'
import { codeownersFile, parseCodeowners } from './codeowners.ts'
import { pathMatcher } from './feature-paths.ts'
import { isSourceFile, isTestFile } from './features-from-code.ts'
import { forEachGitLine, runGit } from './git.ts'
import type { Repository } from './repository.ts'

/** The most files that the audit lists for one count. */
export const MAX_AUDIT_FILES = 20

/** The most owners that the audit lists for one feature. */
export const MAX_AUDIT_OWNERS = 20

/** The most authors that the audit names for one feature. */
export const MAX_AUDIT_AUTHORS = 3

/** The months of history that the audit reads for the authors. */
export const AUTHOR_MONTHS = 12

const DOCUMENT = /\.(?:md|mdx|markdown|rst|adoc)$/i

/** The documents that `git grep` searches, whatever the case of their extension. */
const DOCUMENT_PATHSPECS = ['md', 'mdx', 'markdown', 'rst', 'adoc'].map(
  extension => `:(icase)*.${extension}`
)

/** Whether a tracked file is a document that the audit counts. */
export function isDocument(file: string): boolean {
  return DOCUMENT.test(file)
}

/**
 * The text that names a path of a feature in a document, or null when the
 * path cannot be searched: a path with a wildcard matches no fixed text,
 * and a path of a single folder (`src`) is named by too many documents.
 * `src/billing/**` is the folder `src/billing`.
 */
export function searchedPath(path: string): string | null {
  const text = path
    .trim()
    .replace(/^\.\//, '')
    .replace(/\/\*\*$/, '')
    .replace(/\/+$/, '')
  return /[*?]/.test(text) || !text.includes('/') ? null : text
}

/**
 * Whether a line names a path: the text of the path, not inside a longer
 * path or a longer name. `src/billing` is named by `src/billing/` and by
 * `./src/billing`, and neither by `app/src/billing`, `src/billing-old` nor
 * `src/billing.ts`.
 */
export function namesPath(line: string, path: string): boolean {
  let from = 0
  for (;;) {
    const at = line.indexOf(path, from)
    if (at === -1) return false
    const before = line.slice(0, at)
    const after = line.slice(at + path.length)
    const startsHere =
      !/[\w/.-]$/.test(before) || /(?:^|[^\w/.-])\.\/$/.test(before)
    const endsHere = !/^[\w-]/.test(after) && !/^\.\w/.test(after)
    if (startsHere && endsHere) return true
    from = at + 1
  }
}

/** A line of a document that holds the text of a searched path. */
export interface DocumentLine {
  file: string
  line: number
  content: string
}

/**
 * The lines of the documents that hold the text of one of the paths, read
 * with one `git grep -F`. A document is never read whole.
 */
export async function documentLines(
  repo: Pick<Repository, 'path' | 'commit'>,
  paths: readonly string[]
): Promise<DocumentLine[]> {
  if (paths.length === 0) return []
  const rows: DocumentLine[] = []
  await forEachGitLine(
    repo.path,
    'grep',
    [
      '-n',
      '-z',
      '-I',
      '-F',
      ...paths.flatMap(path => ['-e', path]),
      repo.commit,
      '--',
      ...DOCUMENT_PATHSPECS,
    ],
    row => {
      // <commit>:<file>\0<line>\0<content>
      const [location, line, ...content] = row.split('\0')
      if (location === undefined || line === undefined) return
      rows.push({
        file: location.slice(location.indexOf(':') + 1),
        line: Number(line),
        content: content.join('\0'),
      })
    },
    // git grep exits with 1 when nothing matches.
    { okExitCodes: [1] }
  )
  return rows
}

function listed(files: readonly string[]): FeatureAudit['tests'] {
  return { files: files.length, listed: files.slice(0, MAX_AUDIT_FILES) }
}

/**
 * The audit of one feature with paths, from the tracked files in path order
 * and from the lines of the documents that hold the text of a searched
 * path. The records of `adrDir` are decisions, not documents.
 */
export function auditOf(
  feature: Pick<Feature, 'paths'>,
  tracked: readonly string[],
  lines: readonly DocumentLine[],
  adrDir: string
): FeatureAudit {
  const matchers = (feature.paths ?? []).map(pathMatcher)
  const under = (file: string) => matchers.some(matches => matches(file))
  const files = tracked.filter(under)
  const searched = (feature.paths ?? [])
    .map(searchedPath)
    .filter(path => path !== null)
  const naming = new Map<string, Set<number>>()
  for (const { file, line, content } of lines) {
    if (file.startsWith(`${adrDir}/`) || under(file)) continue
    if (!searched.some(path => namesPath(content, path))) continue
    naming.set(file, (naming.get(file) ?? new Set()).add(line))
  }
  const documents = [...naming]
    .map(([path, found]) => ({ path, lines: found.size }))
    .sort(
      (a, b) =>
        b.lines - a.lines || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    )
  return {
    tests: listed(files.filter(isTestFile)),
    documents: {
      under: listed(files.filter(isDocument)),
      naming: {
        files: documents.length,
        listed: documents.slice(0, MAX_AUDIT_FILES),
      },
      searched: searched.length > 0,
    },
  }
}

type FeatureOwners = NonNullable<FeatureAudit['owners']>
type FeatureAuthors = NonNullable<FeatureAudit['authors']>

const byCountThenName =
  <T>(count: (item: T) => number, name: (item: T) => string) =>
  (a: T, b: T) =>
    count(b) - count(a) || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0)

/**
 * The owners that the CODEOWNERS file gives to the source files under the
 * paths of a feature: the files that `pathFiles` counts, so that the owned
 * and the unowned files add up to that count. A file with two owners counts
 * for both.
 */
export function ownersOf(
  feature: Pick<Feature, 'paths'>,
  tracked: readonly string[],
  file: string,
  ownersOfFile: (file: string) => readonly string[]
): FeatureOwners {
  const matchers = (feature.paths ?? []).map(pathMatcher)
  const files = new Map<string, number>()
  let unowned = 0
  for (const path of tracked) {
    if (!isSourceFile(path)) continue
    if (!matchers.some(matches => matches(path))) continue
    const owners = new Set(ownersOfFile(path))
    if (owners.size === 0) unowned++
    for (const owner of owners) files.set(owner, (files.get(owner) ?? 0) + 1)
  }
  const owners = [...files]
    .map(([owner, count]) => ({ owner, files: count }))
    .sort(
      byCountThenName(
        item => item.files,
        item => item.owner
      )
    )
  return {
    file,
    count: owners.length,
    owners: owners.slice(0, MAX_AUDIT_OWNERS),
    unowned,
  }
}

/** A commit of the history: the name of its author and the files it changed. */
export interface AuthoredCommit {
  author: string
  files: readonly string[]
}

const AUTOMATED_AUTHOR =
  /\[bot\]$|^(?:dependabot|renovate|github-actions)(?:$|[^a-z])/i

/**
 * Whether the name of an author is the name of an automated account. The
 * engine reads the name only: an account under another name is counted as
 * a person.
 */
export function isAutomatedAuthor(name: string): boolean {
  return AUTOMATED_AUTHOR.test(name.trim())
}

/** The day `AUTHOR_MONTHS` months before a date, as YYYY-MM-DD (UTC). */
export function authorsSince(now: Date): string {
  const since = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth() - AUTHOR_MONTHS,
      now.getUTCDate()
    )
  )
  return since.toISOString().slice(0, 10)
}

/**
 * The commits since a day that are not merges, with the name of their
 * author (`%aN`, which follows `.mailmap`) and the files they changed, read
 * with one `git log`. The commits of an automated account are left out.
 */
export async function authoredCommits(
  repo: Pick<Repository, 'path' | 'commit'>,
  since: string
): Promise<AuthoredCommit[]> {
  // With -z, git writes each path as it is. Output:
  // \x01<name>\0\n<path>\0<path>\0\x01<name>…
  const output = await runGit(repo.path, 'log', [
    '-z',
    '--no-merges',
    // Without it, a commit that moves a file lists its new path only.
    '--no-renames',
    `--since=${since}`,
    '--name-only',
    '--format=%x01%aN',
    repo.commit,
  ])
  return output
    .split('\x01')
    .slice(1)
    .map(block => {
      const [author, ...paths] = block.split('\0')
      const files = paths
        .map(path => path.replace(/^\n/, ''))
        .filter(path => path !== '')
      return { author: author!.trim(), files }
    })
    .filter(commit => !isAutomatedAuthor(commit.author))
}

/**
 * The authors of the commits that changed a file under the paths of a
 * feature. A file that the commit deleted or moved away counts too.
 */
export function authorsOf(
  feature: Pick<Feature, 'paths'>,
  commits: readonly AuthoredCommit[],
  since: string
): FeatureAuthors {
  const matchers = (feature.paths ?? []).map(pathMatcher)
  const byAuthor = new Map<string, number>()
  let count = 0
  for (const { author, files } of commits) {
    if (!files.some(file => matchers.some(matches => matches(file)))) continue
    count++
    byAuthor.set(author, (byAuthor.get(author) ?? 0) + 1)
  }
  const top = [...byAuthor]
    .map(([name, commits]) => ({ name, commits }))
    .sort(
      byCountThenName(
        item => item.commits,
        item => item.name
      )
    )
  return {
    since,
    commits: count,
    people: byAuthor.size,
    top: top.slice(0, MAX_AUDIT_AUTHORS),
  }
}

/** Whether the clone holds only a part of the history (`--depth`). */
export async function hasPartialHistory(
  repo: Pick<Repository, 'path'>
): Promise<boolean> {
  const answer = await runGit(repo.path, 'rev-parse', [
    '--is-shallow-repository',
  ])
  return answer.trim() === 'true'
}

/**
 * Each declared feature that has paths, with its audit. A proposed feature
 * and a feature without paths stay as they are, and a repository without
 * such a feature runs no git command. `now` is the date of the report: the
 * authors are read over the 12 months before it. A clone with a partial
 * history gets no authors, since their count would be wrong.
 */
export async function withAudit(
  features: readonly Feature[],
  repo: Pick<Repository, 'path' | 'commit' | 'files' | 'read'>,
  adrDir: string,
  now: Date
): Promise<Feature[]> {
  const audited = (feature: Feature) =>
    feature.source === 'declared' && (feature.paths ?? []).length > 0
  if (!features.some(audited)) return [...features]
  const searched = new Set(
    features
      .filter(audited)
      .flatMap(feature => feature.paths!.map(searchedPath))
      .filter(path => path !== null)
  )
  const ownersFile = codeownersFile(repo.files)
  const since = authorsSince(now)
  const [lines, ownersOfFile, partialHistory] = await Promise.all([
    documentLines(repo, [...searched].sort()),
    ownersFile === null ? null : repo.read(ownersFile).then(parseCodeowners),
    hasPartialHistory(repo),
  ])
  const commits = partialHistory ? null : await authoredCommits(repo, since)
  const tracked = [...repo.files].sort()
  return features.map(feature => {
    if (!audited(feature)) return feature
    const audit: FeatureAudit = auditOf(feature, tracked, lines, adrDir)
    if (ownersFile !== null && ownersOfFile !== null) {
      audit.owners = ownersOf(feature, tracked, ownersFile, ownersOfFile)
    }
    if (commits === null) audit.partialHistory = true
    else audit.authors = authorsOf(feature, commits, since)
    return { ...feature, audit }
  })
}
