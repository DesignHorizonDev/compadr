import type { BranchChange } from '../reviews.ts'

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
