// The branches of a repository that propose decisions: each branch that
// adds or changes a record with the status "proposed", compared with the
// commit it starts from on the followed reference. Only read-only git
// commands run, and the repository is never written.
import {
  isCode,
  numberDatedRecords,
  pathMatcher,
  runGit,
} from '@compadr/engine'
import type { Feature } from '@compadr/format'
import { isRecordFileName, parseAdr } from '@compadr/format'
import type { ProposedRecord, ReviewBase } from '../src/reviews.ts'

export interface Branch {
  /** Full name, `refs/heads/x` or `refs/remotes/origin/x`. */
  ref: string
  /** Name without `refs/heads/` or the remote: what a pull request names. */
  name: string
  commit: string
}

const LOCAL = 'refs/heads/'
const REMOTE = /^refs\/remotes\/[^/]+\//

/**
 * The local and remote-tracking branches. A remote branch with the name of a
 * local branch is left out: the local branch is the one the team works on.
 * Of the remote branches that share a name, the one of origin is kept, or
 * else the first: a pull request names its branch without its remote.
 */
export async function branchesOf(repository: string): Promise<Branch[]> {
  const refs = (
    await runGit(repository, 'rev-parse', [
      '--symbolic-full-name',
      '--branches',
      '--remotes',
    ])
  )
    .split('\n')
    .filter(ref => ref !== '' && !ref.endsWith('/HEAD'))
  if (refs.length === 0) return []
  // Each name starts with refs/: none reads as an option. rev-parse would
  // print --end-of-options back as a line of its output.
  const commits = (await runGit(repository, 'rev-parse', refs))
    .trim()
    .split('\n')
  const branches = refs.map((ref, i) => ({
    ref,
    name: ref.startsWith(LOCAL)
      ? ref.slice(LOCAL.length)
      : ref.replace(REMOTE, ''),
    commit: commits[i]!,
  }))
  const kept = new Map<string, Branch>()
  const rank = (b: Branch) =>
    b.ref.startsWith(LOCAL)
      ? 0
      : b.ref.startsWith('refs/remotes/origin/')
        ? 1
        : 2
  for (const branch of branches) {
    const current = kept.get(branch.name)
    if (current === undefined || rank(branch) < rank(current)) {
      kept.set(branch.name, branch)
    }
  }
  return branches.filter(b => kept.get(b.name) === b)
}

/** The records of the ADR folder at a commit, with the object of each. */
async function recordObjects(
  repository: string,
  commit: string,
  adrDir: string
): Promise<Map<string, string>> {
  const listing = await runGit(repository, 'ls-tree', [
    '-z',
    commit,
    '--',
    `${adrDir}/`,
  ])
  const records = new Map<string, string>()
  for (const entry of listing.split('\0')) {
    // <mode> <type> <object>\t<path>
    const tab = entry.indexOf('\t')
    if (tab === -1) continue
    const [, type, object] = entry.slice(0, tab).split(' ')
    const path = entry.slice(tab + 1)
    const name = path.slice(path.lastIndexOf('/') + 1)
    if (type === 'blob' && isRecordFileName(name)) {
      records.set(path, object!)
    }
  }
  return records
}

/**
 * The records that `commit` adds or changes since `from`, and that have the
 * status "proposed" at `commit`.
 */
export async function proposedRecords(
  repository: string,
  adrDir: string,
  from: string,
  commit: string
): Promise<ProposedRecord[]> {
  const [before, after] = await Promise.all([
    recordObjects(repository, from, adrDir),
    recordObjects(repository, commit, adrDir),
  ])
  // A record named by its date is numbered by its rank among the records of
  // the branch, as the engine numbers it.
  const dated = numberDatedRecords([...after.keys()].sort())
  const proposed: ProposedRecord[] = []
  for (const [file, object] of after) {
    const previous = before.get(file)
    if (previous === object) continue
    const content = await runGit(repository, 'show', [`${commit}:${file}`])
    const record = parseAdr(file.slice(file.lastIndexOf('/') + 1), content, {
      number: dated.byFile.get(file),
      names: dated.byName,
    })
    if (record?.status !== 'proposed') continue
    proposed.push({
      number: record.number,
      ...(record.name === undefined ? {} : { name: record.name }),
      title: record.title,
      file,
      change: previous === undefined ? 'added' : 'changed',
    })
  }
  return proposed.sort((a, b) => a.number - b.number)
}

/** A branch ahead of the base, with the records it proposes. */
export interface BranchUnderReview {
  branch: Branch
  /** The commit where the branch leaves the base. */
  from: string
  /** Empty for a branch that changes the code without proposing a record. */
  proposed: ProposedRecord[]
  /**
   * Whether the branch changes a file of code, beyond the records and the
   * documentation. Read for a branch that proposes no record only.
   */
  changesCode?: boolean
  /**
   * The files that the branch changes since `from`, when the comparison
   * read them: for a branch that proposes no record only.
   */
  files?: string[]
  /**
   * The committer date of the head commit of the branch, in ISO 8601 with
   * its offset, or null when git could not read it.
   */
  lastCommitAt: string | null
}

/**
 * The committer dates of commits, by commit, read with one git command. The
 * map is empty when git cannot read them, and lacks a commit it did not show.
 */
export async function commitDates(
  repository: string,
  commits: readonly string[]
): Promise<Map<string, string>> {
  const dates = new Map<string, string>()
  const unique = [...new Set(commits)]
  if (unique.length === 0) return dates
  let output: string
  try {
    // Each commit is a full object name: none reads as an option.
    output = await runGit(repository, 'log', [
      '--no-walk=unsorted',
      '--format=%H %cI',
      ...unique,
    ])
  } catch {
    return dates
  }
  for (const line of output.split('\n')) {
    const [commit, date] = line.split(' ')
    if (commit && date) dates.set(commit, date)
  }
  return dates
}

/**
 * The files that the change from `from` to `commit` touches. A moved file
 * gives its old path and its new one: the folder that loses the file
 * changes too.
 */
export async function changedFiles(
  repository: string,
  from: string,
  commit: string
): Promise<string[]> {
  const files = await runGit(repository, 'diff', [
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '--name-only',
    '-z',
    from,
    commit,
  ])
  return files.split('\0').filter(file => file !== '')
}

/**
 * Whether one of the files is a file of code: a file outside the folder of
 * the records that is not Markdown or text.
 */
function holdCode(files: readonly string[], adrDir: string): boolean {
  return files.some(file => isCode(file) && !file.startsWith(`${adrDir}/`))
}

/**
 * Whether the change from `from` to `commit` touches a file of code: a file
 * outside the folder of the records that is not Markdown or text.
 */
export async function changesCode(
  repository: string,
  adrDir: string,
  from: string,
  commit: string
): Promise<boolean> {
  return holdCode(await changedFiles(repository, from, commit), adrDir)
}

/**
 * The declared features whose paths hold one of the files, by identifier,
 * in the order of the report. A feature without paths holds no file.
 */
export function featuresHolding(
  features: readonly Pick<Feature, 'id' | 'source' | 'paths'>[],
  files: readonly string[]
): string[] {
  return features
    .filter(feature => feature.source === 'declared')
    .filter(feature => {
      const matchers = (feature.paths ?? []).map(pathMatcher)
      return files.some(file => matchers.some(matches => matches(file)))
    })
    .map(feature => feature.id)
}

/** Branches compared with the base at once. */
export const REVIEWS_AT_ONCE = 8

/**
 * The declared features that each of the branches changes, by branch name.
 * A branch that carries its changed files costs no git command. One
 * `git diff` runs for each of the others, REVIEWS_AT_ONCE at once, and none
 * when no declared feature has paths.
 */
export async function featuresChangedBy(
  repository: string,
  branches: readonly Pick<BranchUnderReview, 'branch' | 'from' | 'files'>[],
  features: readonly Pick<Feature, 'id' | 'source' | 'paths'>[]
): Promise<Map<string, string[]>> {
  const changed = new Map<string, string[]>()
  const withPaths = features.filter(
    feature => feature.source === 'declared' && (feature.paths ?? []).length > 0
  )
  let next = 0
  async function work() {
    while (next < branches.length) {
      const { branch, from, files } = branches[next++]!
      changed.set(
        branch.name,
        withPaths.length === 0
          ? []
          : featuresHolding(
              withPaths,
              files ?? (await changedFiles(repository, from, branch.commit))
            )
      )
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(REVIEWS_AT_ONCE, branches.length) }, () =>
      work()
    )
  )
  return changed
}

/**
 * The branches ahead of `base`, compared with it: those that propose
 * decisions, and those that propose none. REVIEWS_AT_ONCE branches are
 * compared at once, and the list is sorted by name. One git command reads the
 * date of the head commit of every branch.
 */
export async function findReviews(
  repository: string,
  adrDir: string,
  base: string
): Promise<BranchUnderReview[]> {
  const branches = (await branchesOf(repository)).filter(
    branch => branch.commit !== base
  )
  const found: (Omit<BranchUnderReview, 'lastCommitAt'> | undefined)[] = []
  let next = 0
  async function work() {
    while (next < branches.length) {
      const index = next++
      found[index] = await underReview(
        repository,
        adrDir,
        base,
        branches[index]!
      )
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(REVIEWS_AT_ONCE, branches.length) }, () =>
      work()
    )
  )
  const ahead = found.filter(review => review !== undefined)
  const dates = await commitDates(
    repository,
    ahead.map(review => review.branch.commit)
  )
  return ahead
    .map(review => ({
      ...review,
      lastCommitAt: dates.get(review.branch.commit) ?? null,
    }))
    .sort((a, b) => a.branch.name.localeCompare(b.branch.name))
}

/** A branch compared with the base, or nothing when it is not ahead of it. */
async function underReview(
  repository: string,
  adrDir: string,
  base: string,
  branch: Branch
): Promise<Omit<BranchUnderReview, 'lastCommitAt'> | undefined> {
  // The commit the branch starts from: a branch behind the base does not
  // propose the records that the base changed since.
  let from: string
  try {
    from = (
      await runGit(repository, 'merge-base', [base, branch.commit])
    ).trim()
  } catch {
    return undefined // No common history with the base.
  }
  if (from === branch.commit) return undefined
  const proposed = await proposedRecords(
    repository,
    adrDir,
    from,
    branch.commit
  )
  if (proposed.length > 0) return { branch, from, proposed }
  // The files are kept: the features that the branch changes read them too.
  const files = await changedFiles(repository, from, branch.commit)
  return { branch, from, proposed, files, changesCode: holdCode(files, adrDir) }
}

/** The most commits that `baseBehind` counts. */
export const BEHIND_LIMIT = 1000

/**
 * How far the commit that the console reads is behind the remote-tracking
 * branch of its reference, from what the repository already holds: nothing
 * is fetched. Undefined when the reference follows no remote branch, or when
 * git cannot tell.
 */
export async function baseBehind(
  repository: string,
  ref: string,
  base: string,
  limit = BEHIND_LIMIT
): Promise<Omit<ReviewBase, 'baseReportId'> | undefined> {
  // A name that reads as an option is no branch of the repository.
  if (ref === '' || ref.startsWith('-')) return undefined
  let upstream: string
  try {
    upstream = (
      await runGit(repository, 'rev-parse', [
        '--symbolic-full-name',
        `${ref}@{upstream}`,
      ])
    ).trim()
  } catch {
    return undefined // No remote branch to follow.
  }
  if (!upstream.startsWith('refs/')) return undefined
  try {
    // The console names the branch that HEAD points to, not HEAD.
    const name =
      ref === 'HEAD'
        ? (
            await runGit(repository, 'rev-parse', ['--abbrev-ref', 'HEAD'])
          ).trim()
        : ref
    const commits = (
      await runGit(repository, 'log', [
        '--format=%H',
        `--max-count=${limit + 1}`,
        `${base}..${upstream}`,
      ])
    )
      .split('\n')
      .filter(line => line !== '')
    return {
      ref: name,
      upstream: upstream.replace(/^refs\/(remotes|heads)\//, ''),
      behind: Math.min(commits.length, limit),
      ...(commits.length > limit ? { limited: true as const } : {}),
    }
  } catch {
    return undefined
  }
}
