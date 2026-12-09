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

/**
 * The oldest date of citation among the signals of one level, from the
 * signal or else from its reference. Undefined when none carries one.
 */
function oldestCitedAt(
  report: DriftReport,
  level: 'broken' | 'review'
): string | undefined {
  const citedAt = new Map(report.references.map(r => [r.id, r.citedAt]))
  let oldest: string | undefined
  for (const signal of report.signals) {
    if (signal.level !== level) continue
    const date =
      ('citedAt' in signal ? signal.citedAt : null) ??
      ('reference' in signal ? citedAt.get(signal.reference) : null)
    // The dates share one UTC format: their text order is their time order.
    if (date != null && (oldest === undefined || date < oldest)) oldest = date
  }
  return oldest
}

/** The data of a date of citation, or none when there is no date. */
const citedSince = (date: string | undefined): Record<string, string> =>
  date === undefined ? {} : { oldestCitedAt: date }

/** Whether the decisions in force reach a zone, as the coverage step counts it. */
const isCovered = (coverage: string) =>
  coverage === 'strong' || coverage === 'partial'

/** The steps of a repository, the first one to take first. */
export function nextSteps(report: DriftReport): NextStep[] {
  const decisions = report.decisions
  if (decisions.length === 0) {
    // The documents that look like decisions come first: a person reads
    // them before writing the first record.
    const inventory = report.inventory
    const candidates =
      inventory === undefined
        ? 0
        : inventory.probableDecisions + inventory.drafts
    const documents: NextStep[] =
      inventory === undefined || candidates === 0
        ? []
        : [
            {
              kind: NEXT_STEP_KINDS.candidateDocuments,
              target: repository,
              method: 'automatic',
              verification: 'has-decision',
              data: {
                probableDecisions: inventory.probableDecisions,
                drafts: inventory.drafts,
                citations: inventory.citations,
                citingFiles: inventory.citingFiles,
              },
            },
          ]
    return [
      ...documents,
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
  const proposedDecisions = proposed.map(d => d.number).join(',')
  if (accepted === 0 && proposed.length > 0) {
    steps.push({
      kind: NEXT_STEP_KINDS.acceptDecision,
      target: { kind: 'decision', number: proposed[0]!.number },
      method: 'automatic',
      verification: 'has-accepted-decision',
      data: { proposed: proposed.length, proposedDecisions },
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
      data: { broken, ...citedSince(oldestCitedAt(report, 'broken')) },
    })
  }
  if (review > 0) {
    steps.push({
      kind: NEXT_STEP_KINDS.reviewSignals,
      target: repository,
      method: 'automatic',
      verification: 'no-review-signal',
      data: { review, ...citedSince(oldestCitedAt(report, 'review')) },
    })
  }

  if (accepted > 0 && proposed.length > 0) {
    steps.push({
      kind: NEXT_STEP_KINDS.acceptProposed,
      target: { kind: 'decision', number: proposed[0]!.number },
      method: 'automatic',
      verification: 'no-proposed-decision',
      data: { proposed: proposed.length, proposedDecisions },
    })
  }

  const zones = report.zones
  if (zones !== undefined && zones.length > 0) {
    const covered = zones.filter(z => isCovered(z.coverage)).length
    if (covered < zones.length * COVERAGE_STEP_THRESHOLD) {
      // The uncovered zone with the most files, the first path on a tie.
      const largest = zones
        .filter(z => !isCovered(z.coverage) && z.files > 0)
        .sort((a, b) => b.files - a.files || (a.path < b.path ? -1 : 1))[0]
      steps.push({
        kind: NEXT_STEP_KINDS.readCoverage,
        target: repository,
        method: 'automatic',
        verification: 'half-zones-covered',
        data: {
          covered,
          zones: zones.length,
          ...(largest === undefined
            ? {}
            : {
                largestUncoveredZone: largest.path,
                largestUncoveredZoneFiles: largest.files,
                largestUncoveredZoneCoverage: largest.coverage,
              }),
        },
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
