import type { BranchChange } from '../reviews.ts'

/** What the order of the branches reads from a branch. */
interface Dated {
  branch: string
  lastCommitAt?: string | null
}

/** The prefixes of the branches that the dependency update tools open. */
export const DEPENDENCY_PREFIXES = ['dependabot/', 'renovate/'] as const

/** Whether a dependency update tool opened the branch, from its name. */
export function isDependencyBranch(name: string): boolean {
  return DEPENDENCY_PREFIXES.some(prefix => name.startsWith(prefix))
}

/**
 * The branches that propose no record, in three groups: those that change
 * the code, the dependency updates, and those that change no code. A branch
 * from an older server, which does not say, counts as a change of the code.
 */
export function groupChanges(changes: readonly BranchChange[]): {
  code: BranchChange[]
  dependencies: BranchChange[]
  noCode: BranchChange[]
} {
  const groups = {
    code: [] as BranchChange[],
    dependencies: [] as BranchChange[],
    noCode: [] as BranchChange[],
  }
  for (const change of changes) {
    if (change.changesCode === false) groups.noCode.push(change)
    else if (isDependencyBranch(change.branch)) groups.dependencies.push(change)
    else groups.code.push(change)
  }
  return groups
}

/** The time of the last commit of a branch, or null when the server gives none. */
function commitTime(row: Dated): number | null {
  if (row.lastCommitAt == null) return null
  const time = Date.parse(row.lastCommitAt)
  return Number.isNaN(time) ? null : time
}

/**
 * The order of the branches: the most recent last commit first, then the
 * branches without a date by name. Two equal dates follow the name. The
 * dates compare as times, since their offsets can differ.
 */
export function byLastCommit(a: Dated, b: Dated): number {
  const ta = commitTime(a)
  const tb = commitTime(b)
  if (ta !== null && tb !== null && ta !== tb) return tb - ta
  if (ta === null && tb !== null) return 1
  if (ta !== null && tb === null) return -1
  return a.branch.localeCompare(b.branch)
}
