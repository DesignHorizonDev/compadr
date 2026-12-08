import { useId, useMemo, useState } from 'react'
import { proposedApplied, type DriftReport } from '@compadr/format'
import { decisionLabel } from '../drift/signals.ts'
import { StateBadge } from '../features/FeaturesView.tsx'
import { count, shortCommit } from '../format.ts'
import type { ReportSource } from '../reports.ts'
import type { PlainSource } from '../assist.ts'
import { DecisionPageView } from './DecisionPage.tsx'
import { decisionPage, decisionRows, type DecisionRow } from './decisions.ts'

/** The decisions of a report, and the page of the one selected. */
export function DecisionsView({
  report,
  selected,
  onSelect,
  recommendationOf,
  plainOf,
  fileOf,
  onOpenDraft,
}: {
  report: DriftReport
  selected: number | undefined
  onSelect: (number: number | undefined) => void
  /** Shows the Draft view, once a person added to the draft. */
  onOpenDraft?: () => void
  /** Where the recommendations on proposed decisions come from, if anywhere. */
  recommendationOf?: { source: ReportSource; id: string }
  /** Where the versions in plain language come from, when the server can ask. */
  plainOf?: { source: PlainSource; id: string }
  /** Where the whole file of a decision comes from, when the server serves it. */
  fileOf?: { source: ReportSource; id: string }
}) {
  // The search outlives the page of a decision, so that Back finds it again.
  const [query, setQuery] = useState('')
  const page =
    selected === undefined ? undefined : decisionPage(report, selected)
  return page ? (
    <DecisionPageView
      // A new decision starts on its Decision tab, with no link ticked.
      key={selected}
      report={report}
      number={selected!}
      onBack={() => onSelect(undefined)}
      onSelect={onSelect}
      onOpenDraft={onOpenDraft}
      recommendationOf={recommendationOf}
      plainOf={plainOf}
      fileOf={fileOf}
    />
  ) : (
    <DecisionList
      report={report}
      query={query}
      onQuery={setQuery}
      onSelect={onSelect}
    />
  )
}

function matches(row: DecisionRow, query: string): boolean {
  const text = `${decisionLabel(row.decision.number)} ${row.decision.number} ${row.decision.title} ${row.feature?.label ?? ''}`
  return text.toLowerCase().includes(query.trim().toLowerCase())
}

function DecisionList({
  report,
  query,
  onQuery,
  onSelect,
}: {
  report: DriftReport
  query: string
  onQuery: (query: string) => void
  onSelect: (number: number) => void
}) {
  const rows = useMemo(() => decisionRows(report), [report])
  const applied = useMemo(() => proposedApplied(report), [report])
  const searchId = useId()
  const appliedId = useId()
  const visible = rows.filter(row => matches(row, query))
  return (
    <div className="decisions">
      <p className="content-note">
        {report.repository.ref} at commit{' '}
        {shortCommit(report.repository.commit)} ·{' '}
        {count(rows.length, 'decision')}
      </p>
      {applied.length > 0 && (
        <section className="proposed-applied" aria-labelledby={appliedId}>
          <h2 id={appliedId} className="section-title">
            Proposed but applied
          </h2>
          <p className="tab-hint">
            These decisions are proposed, and files of the code cite them
            already. If the code applies a decision, a person accepts it, or
            says in the record why it waits.
          </p>
          <ul className="file-list">
            {applied.map(({ decision, files }) => (
              <li key={decision.number}>
                <button
                  type="button"
                  className="signal-title"
                  onClick={() => onSelect(decision.number)}
                >
                  <code>{decisionLabel(decision.number)}</code> {decision.title}
                </button>
                <span className="muted">
                  {' '}
                  · cited by {count(files.length, 'file')} of the code
                  {decision.date && ` · proposed ${decision.date}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <label className="visually-hidden" htmlFor={searchId}>
        Search the decisions
      </label>
      <input
        id={searchId}
        className="search"
        type="search"
        placeholder="Search by number, title or feature"
        value={query}
        onChange={event => onQuery(event.target.value)}
      />
      <div className="table-wrap">
        {rows.length === 0 ? (
          <div className="empty">
            <p>
              The folder <code>{report.repository.adrDir}</code> holds no
              decision record at {report.repository.ref}.
            </p>
            <p>
              A decision record is a Markdown file such as{' '}
              <code>
                {report.repository.adrDir}/0001-record-architecture-decisions.md
              </code>
              . This page lists the records once the first one is on{' '}
              {report.repository.ref}.
            </p>
          </div>
        ) : visible.length === 0 ? (
          <p className="empty">No decision matches the search.</p>
        ) : (
          <table className="signals decision-table">
            <thead>
              <tr>
                <th scope="col">Decision</th>
                <th scope="col">Status</th>
                <th scope="col">State</th>
                <th scope="col">Feature</th>
                <th scope="col">Links</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(row => (
                <tr key={row.decision.number}>
                  <td>
                    <button
                      type="button"
                      className="signal-title"
                      onClick={() => onSelect(row.decision.number)}
                    >
                      <code>{decisionLabel(row.decision.number)}</code>{' '}
                      {row.decision.title}
                    </button>
                  </td>
                  <td className="muted">{row.decision.status}</td>
                  <td>
                    <StateBadge state={row.state} />
                  </td>
                  <td className="area">{row.feature?.label ?? '–'}</td>
                  <td className="muted">
                    {row.links} · {row.citations} cited
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
