import { useMemo, useState } from 'react'
import { proposedApplied, type DriftReport } from '@compadr/format'
import { decisionLabel } from '../drift/signals.ts'
import { StateBadge } from '../features/FeaturesView.tsx'
import { count, shortCommit } from '../format.ts'
import type { ReportSource } from '../reports.ts'
import type { PlainSource } from '../assist.ts'
import {
  Button,
  Card,
  DataTable,
  DecisionStatus,
  EmptyState,
  type DataColumn,
} from '../ui/index.ts'
import { DecisionPageView } from './DecisionPage.tsx'
import './decisions.css'
import {
  decisionPage,
  decisionRows,
  TALLIES,
  tallyOf,
  type DecisionRow,
  type Tally,
} from './decisions.ts'

/** The decisions of a report, and the page of the one selected. */
export function DecisionsView({
  report,
  selected,
  onSelect,
  recommendationOf,
  plainOf,
  fileOf,
  draftReports,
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
  /** Where the report of the tip of the draft comes from. */
  draftReports?: Pick<ReportSource, 'get'>
}) {
  // The search and the card outlive the page of a decision, so that Back
  // finds the same list again.
  const [query, setQuery] = useState('')
  const [tally, setTally] = useState<Tally>('all')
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
      draftReports={draftReports}
    />
  ) : (
    <DecisionList
      report={report}
      query={query}
      onQuery={setQuery}
      tally={tally}
      onTally={setTally}
      onSelect={onSelect}
    />
  )
}

const TALLY_LABELS: Record<Tally, string> = {
  all: 'All decisions',
  'in-force': 'In force',
  proposed: 'Proposed',
  drift: 'With drift',
}

/** What the table says when a card selects no decision. */
const TALLY_EMPTY: Record<Tally, string> = {
  all: 'No decision.',
  'in-force': 'No decision is accepted.',
  proposed: 'No decision is proposed.',
  drift: 'No decision has a link that drifted.',
}

/** The text that the search covers, beyond the columns that the table shows. */
function searchText(row: DecisionRow): string {
  const text = row.decision.text
  return [
    decisionLabel(row.decision.number),
    ...(text?.relations ?? []),
    ...(text?.sections ?? []).flatMap(section => [
      section.heading ?? '',
      section.markdown,
    ]),
  ].join(' ')
}

function decisionColumns(
  onSelect: (number: number) => void
): DataColumn<DecisionRow>[] {
  return [
    {
      id: 'decision',
      header: 'Decision',
      value: row => row.decision.number,
      cell: row => (
        <button
          type="button"
          className="signal-title"
          onClick={() => onSelect(row.decision.number)}
        >
          <code>{decisionLabel(row.decision.number)}</code> {row.decision.title}
        </button>
      ),
      hideable: false,
      width: 340,
    },
    {
      id: 'title',
      header: 'Title',
      value: row => row.decision.title,
      hidden: true,
      hideable: false,
    },
    {
      id: 'status',
      header: 'Status',
      value: row => row.decision.status,
      cell: row => <DecisionStatus status={row.decision.status} />,
      filter: true,
      width: 130,
    },
    {
      id: 'state',
      header: 'State',
      value: row => row.state,
      cell: row => <StateBadge state={row.state} />,
      width: 130,
    },
    {
      id: 'feature',
      header: 'Feature',
      value: row => row.feature?.label ?? '',
      cell: row => <span className="area">{row.feature?.label ?? '–'}</span>,
    },
    {
      id: 'links',
      header: 'Links',
      value: row => row.links,
      cell: row => (
        <span className="muted">
          {row.links} · {row.citations} cited
        </span>
      ),
      align: 'end',
      width: 120,
    },
    {
      // The text of the decision: searched, never shown.
      id: 'text',
      header: 'Text',
      value: searchText,
      hidden: true,
      hideable: false,
      sortable: false,
    },
  ]
}

function DecisionList({
  report,
  query,
  onQuery,
  tally,
  onTally,
  onSelect,
}: {
  report: DriftReport
  query: string
  onQuery: (query: string) => void
  tally: Tally
  onTally: (tally: Tally) => void
  onSelect: (number: number) => void
}) {
  const rows = useMemo(() => decisionRows(report), [report])
  const applied = useMemo(() => proposedApplied(report), [report])
  const columns = useMemo(() => decisionColumns(onSelect), [onSelect])
  const shown = useMemo(
    () => rows.filter(row => tallyOf(row, tally)),
    [rows, tally]
  )
  return (
    <div className="decisions">
      <p className="content-note">
        {report.repository.ref} at commit{' '}
        {shortCommit(report.repository.commit)} ·{' '}
        {count(rows.length, 'decision')}
      </p>
      {rows.length > 0 && (
        <div className="decision-tallies" role="group" aria-label="Show">
          {TALLIES.map(candidate => (
            <button
              key={candidate}
              type="button"
              className="decision-tally"
              aria-pressed={tally === candidate}
              onClick={() => onTally(candidate)}
            >
              <span className="decision-tally-value">
                {rows.filter(row => tallyOf(row, candidate)).length}
              </span>{' '}
              <span className="decision-tally-label">
                {TALLY_LABELS[candidate]}
              </span>
            </button>
          ))}
        </div>
      )}
      {applied.length > 0 && (
        <div className="proposed-applied">
          <Card
            title={
              <>
                Proposed but applied{' '}
                <span className="tab-count">{applied.length}</span>
              </>
            }
            description="These decisions are proposed, and files of the code cite them already. If the code applies a decision, a person accepts it, or says in the record why it waits."
          >
            <ul className="file-list">
              {applied.map(({ decision, files }) => (
                <li key={decision.number} className="proposed-applied-row">
                  <span>
                    <code>{decisionLabel(decision.number)}</code>{' '}
                    {decision.title}
                    <span className="muted">
                      {' '}
                      · cited by {count(files.length, 'file')} of the code
                      {decision.date && ` · proposed ${decision.date}`}
                    </span>
                  </span>
                  <Button
                    size="small"
                    onClick={() => onSelect(decision.number)}
                    aria-label={`Review ${decisionLabel(decision.number)}`}
                  >
                    Review
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      <Card flush>
        {rows.length === 0 ? (
          <EmptyState title="No decision record yet">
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
          </EmptyState>
        ) : (
          <DataTable
            label="Decisions"
            rows={shown}
            columns={columns}
            rowId={row => String(row.decision.number)}
            search="Search the decisions"
            query={query}
            onQuery={onQuery}
            initialSort={{ id: 'decision' }}
            empty={
              query.trim() !== ''
                ? 'No decision matches the search.'
                : TALLY_EMPTY[tally]
            }
          />
        )}
      </Card>
    </div>
  )
}
