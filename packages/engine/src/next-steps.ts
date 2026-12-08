// The next steps of a repository, computed from its drift report alone. The
// list holds every step that applies, the first one to take first. A server
// adds the steps that the report cannot know, such as a report that is still
// being computed.
import {
  NEXT_STEP_KINDS,
  NEXT_STEPS_SCHEMA_VERSION,
  type DriftReport,
  type NextStep,
  type NextStepList,
} from '@compadr/format'

/**
 * Below this share of covered zones, the list proposes to read the coverage.
 * A zone is covered when its coverage is strong or partial.
 */
export const COVERAGE_STEP_THRESHOLD = 0.5

const repository = { kind: 'repository' } as const

/** The steps of a repository, the first one to take first. */
export function nextSteps(report: DriftReport): NextStep[] {
  const decisions = report.decisions
  if (decisions.length === 0) {
    return [
      {
        kind: NEXT_STEP_KINDS.writeFirstDecision,
        target: repository,
        method: 'automatic',
        verification: 'has-decision',
        data: {
          decisionsDir: report.repository.adrDir,
          ...(report.decisionsFolder === undefined
            ? {}
            : {
                decisionsDirSource: report.decisionsFolder.source,
                ignoredFiles: report.decisionsFolder.ignored.count,
              }),
        },
      },
    ]
  }

  const steps: NextStep[] = []
  const accepted = decisions.filter(d => d.status === 'accepted').length
  const proposed = decisions
    .filter(d => d.status === 'proposed')
    .sort((a, b) => a.number - b.number)
  if (accepted === 0 && proposed.length > 0) {
    steps.push({
      kind: NEXT_STEP_KINDS.acceptDecision,
      target: { kind: 'decision', number: proposed[0]!.number },
      method: 'automatic',
      verification: 'has-accepted-decision',
      data: { proposed: proposed.length },
    })
  }

  let broken = 0
  let review = 0
  for (const signal of report.signals) {
    if (signal.level === 'broken') broken += 1
    else if (signal.level === 'review') review += 1
  }
  if (broken > 0) {
    steps.push({
      kind: NEXT_STEP_KINDS.fixBroken,
      target: repository,
      method: 'automatic',
      verification: 'no-broken-signal',
      data: { broken },
    })
  }
  if (review > 0) {
    steps.push({
      kind: NEXT_STEP_KINDS.reviewSignals,
      target: repository,
      method: 'automatic',
      verification: 'no-review-signal',
      data: { review },
    })
  }

  if (accepted > 0 && proposed.length > 0) {
    steps.push({
      kind: NEXT_STEP_KINDS.acceptProposed,
      target: { kind: 'decision', number: proposed[0]!.number },
      method: 'automatic',
      verification: 'no-proposed-decision',
      data: { proposed: proposed.length },
    })
  }

  const zones = report.zones
  if (zones !== undefined && zones.length > 0) {
    const covered = zones.filter(
      z => z.coverage === 'strong' || z.coverage === 'partial'
    ).length
    if (covered < zones.length * COVERAGE_STEP_THRESHOLD) {
      steps.push({
        kind: NEXT_STEP_KINDS.readCoverage,
        target: repository,
        method: 'automatic',
        verification: 'half-zones-covered',
        data: { covered, zones: zones.length },
      })
    }
  }
  return steps
}

/** The list of next steps of a repository, as a server serves it. */
export function nextStepList(report: DriftReport): NextStepList {
  const { name, ref, commit, adrDir } = report.repository
  return {
    schemaVersion: NEXT_STEPS_SCHEMA_VERSION,
    repository: { name, ref, commit, decisionsDir: adrDir },
    steps: nextSteps(report),
  }
}
