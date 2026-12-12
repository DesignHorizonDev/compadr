// The audit of a declared feature: what the repository holds for the code
// under its paths. The engine counts the test files and the documents under
// the paths, and the documents elsewhere whose text names a path. It reads
// the tracked files and runs one `git grep` for all the features. The audit
// counts files: it gives no drift signal.
import type { Feature, FeatureAudit } from '@compadr/format'
import { pathMatcher } from './feature-paths.ts'
import { isTestFile } from './features-from-code.ts'
import { forEachGitLine } from './git.ts'
import type { Repository } from './repository.ts'

/** The most files that the audit lists for one count. */
export const MAX_AUDIT_FILES = 20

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

/**
 * Each declared feature that has paths, with its audit. A proposed feature
 * and a feature without paths stay as they are, and a repository without
 * such a feature runs no git command.
 */
export async function withAudit(
  features: readonly Feature[],
  repo: Pick<Repository, 'path' | 'commit' | 'files'>,
  adrDir: string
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
  const lines = await documentLines(repo, [...searched].sort())
  const tracked = [...repo.files].sort()
  return features.map(feature =>
    audited(feature)
      ? { ...feature, audit: auditOf(feature, tracked, lines, adrDir) }
      : feature
  )
}
