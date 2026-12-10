import { decisionLabel, SIGNAL_TITLES } from '../drift/signals.ts'
import type { QueueRow, RepositoryOverview } from '../portal.ts'
import { Card } from '../ui/index.ts'
import './overview.css'

const numbers = new Intl.NumberFormat('en-US')

/** A decision number that the code of one repository cites. */
interface CitedNumber {
  decision: number
  citations: number
  files: number
}

/** The repositories that hold no record, so that no row names a record. */
export function withoutRecords(
  repositories: readonly RepositoryOverview[]
): Set<string> {
  return new Set(
    repositories.filter(r => r.decisions.total === 0).map(r => r.reportId)
  )
}

/** The cited numbers of one repository, the most cited first. */
function citedNumbers(rows: readonly QueueRow[]): CitedNumber[] {
  const byNumber = new Map<number, { citations: number; files: Set<string> }>()
  for (const row of rows) {
    const cited = byNumber.get(row.decision) ?? {
      citations: 0,
      files: new Set<string>(),
    }
    cited.citations += 1
    // The target of the signal is the file and the line of the citation.
    cited.files.add(row.target.replace(/:\d+$/, ''))
    byNumber.set(row.decision, cited)
  }
  return [...byNumber]
    .map(([decision, cited]) => ({
      decision,
      citations: cited.citations,
      files: cited.files.size,
    }))
    .sort((a, b) => b.citations - a.citations || a.decision - b.decision)
}

/** The numbers that the code cites without a record, by report. */
export function citedByReport(
  rows: readonly QueueRow[]
): Record<string, { decision: number; citations: number }[]> {
  const byReport: Record<string, QueueRow[]> = {}
  for (const row of rows) {
    if (row.title !== SIGNAL_TITLES['unknown-decision-cited']) continue
    ;(byReport[row.reportId] ??= []).push(row)
  }
  return Object.fromEntries(
    Object.entries(byReport).map(([reportId, cited]) => [
      reportId,
      citedNumbers(cited),
    ])
  )
}

/**
 * The decision numbers that the code of a repository without a record cites,
 * in place of the drift by decision: no record holds these numbers yet.
 */
export function CitedWithoutRecord({
  rows,
  repositories,
}: {
  rows: readonly QueueRow[]
  repositories: readonly RepositoryOverview[]
}) {
  const empty = withoutRecords(repositories)
  const groups = repositories
    .filter(r => empty.has(r.reportId))
    .map(r => ({
      repository: r,
      numbers: citedNumbers(
        rows.filter(
          row =>
            row.reportId === r.reportId &&
            row.title === SIGNAL_TITLES['unknown-decision-cited']
        )
      ),
    }))
    .filter(group => group.numbers.length > 0)
  if (groups.length === 0) return null
  const named = repositories.length > 1
  return (
    <Card
      title="Decision numbers cited without a record"
      description="The first records can take these numbers"
      flush
    >
      {groups.map(group => (
        <section
          key={group.repository.reportId}
          className="cited-without-record"
          aria-label={named ? group.repository.name : undefined}
        >
          {named && <h3>{group.repository.name}</h3>}
          <ul>
            {group.numbers.map(cited => (
              <li key={cited.decision}>
                <span>
                  <code>{decisionLabel(cited.decision)}</code>{' '}
                  <span className="muted">
                    in {numbers.format(cited.files)} code{' '}
                    {cited.files === 1 ? 'file' : 'files'}
                  </span>
                </span>
                <span className="muted">
                  {cited.citations === 1
                    ? '1 citation'
                    : `${numbers.format(cited.citations)} citations`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Card>
  )
}
