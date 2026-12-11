import { useEffect, useMemo, useState } from 'react'
import { proposedApplied, type DriftReport } from '@compadr/format'
import { decisionLabelIn, type DecisionName } from '../drift/signals.ts'
import { StateBadge } from '../features/FeaturesView.tsx'
import { useDraft } from '../drafts/draft-context.tsx'
import { formatDate } from '../drift/signals.ts'
import { count, shortCommit } from '../format.ts'
import { SEARCH_LENGTH, type ReportSource } from '../reports.ts'
import type { CreditsManager } from '../assist-confirm.tsx'
import type { PlainSource } from '../assist.ts'
import {
  Button,
  Card,
  DataTable,
  DecisionStatus,
  EmptyState,
  Tallies,
  type DataColumn,
} from '../ui/index.ts'
import { DecisionPageView } from './DecisionPage.tsx'
import { FirstRecordOfReport } from './FirstRecordOfReport.tsx'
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
  checkedAt,
  searchOf,
  reportId,
}: {
  report: DriftReport
  /** The identifier of the report, for the actions of the draft. */
  reportId?: string
  selected: number | undefined
  onSelect: (number: number | undefined) => void
  /** Shows the Draft view, once a person added to the draft. */
  onOpenDraft?: () => void
  /** Where the recommendations on proposed decisions come from, if anywhere. */
  recommendationOf?: { source: ReportSource; id: string }
  /** Where the versions in plain language come from, when the server can ask. */
  plainOf?: {
    source: PlainSource
    id: string
    /** Who manages the AI credits, for the dialog of a new version. */
    credits?: CreditsManager
    /** Whether the server says it is the console on a workstation. */
    local?: boolean
  }
  /** Where the whole file of a decision comes from, when the server serves it. */
  fileOf?: { source: ReportSource; id: string }
  /** Where the report of the tip of the draft comes from. */
  draftReports?: Pick<ReportSource, 'get'>
  /** The last check of the reference by the portal, when it gives one. */
  checkedAt?: string | null
  /** Where the search in the whole files of decisions comes from. */
  searchOf?: { source: ReportSource; id: string }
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
      checkedAt={checkedAt}
      searchOf={searchOf}
      draftReports={draftReports}
      reportId={reportId}
      onOpenDraft={onOpenDraft}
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
  drift: 'No decision has a broken link or a link to review.',
}

/** The state of the links of a decision, as its filter names it. */
const STATE_LABELS: Record<DecisionRow['state'], string> = {
  broken: 'Broken',
  review: 'To review',
  order: 'Review order',
  'in-sync': 'In sync',
}

type Label = (decision: number | DecisionName) => string

const statusLabel = (row: DecisionRow) =>
  row.decision.status === 'unknown'
    ? row.decision.rawStatus || 'No status'
    : row.decision.status[0]!.toUpperCase() + row.decision.status.slice(1)

/** The text that the search covers, beyond the columns that the table shows. */
function searchText(row: DecisionRow, label: Label): string {
  const text = row.decision.text
  return [
    label(row.decision),
    ...(text?.relations ?? []),
    ...(text?.sections ?? []).flatMap(section => [
      section.heading ?? '',
      section.markdown,
    ]),
    // The search that the server found in the whole file.
    row.found ?? '',
  ].join(' ')
}

function decisionColumns(
  onSelect: (number: number) => void,
  label: Label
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
          <code>{label(row.decision)}</code> {row.decision.title}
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
      value: statusLabel,
      cell: row => <DecisionStatus status={statusLabel(row)} />,
      filter: true,
      width: 130,
    },
    {
      id: 'state',
      header: 'State',
      value: row => STATE_LABELS[row.state],
      cell: row => <StateBadge state={row.state} />,
      filter: true,
      width: 140,
    },
    {
      id: 'feature',
      header: 'Feature',
      value: row => row.feature?.label ?? '',
      cell: row => <span className="area">{row.feature?.label ?? '–'}</span>,
      filter: true,
    },
    {
      id: 'links',
      header: 'Links',
      value: row => row.links,
      cell: row => <span className="muted">{row.links}</span>,
      align: 'end',
      width: 80,
    },
    {
      id: 'citedBy',
      header: 'Cited by',
      value: row => row.citingFiles,
      cell: row => <span className="muted">{row.citingFiles}</span>,
      align: 'end',
      width: 90,
    },
    {
      id: 'decided',
      header: 'Decided',
      value: row => row.decision.date ?? '',
      cell: row => (
        <span className="muted">
          {row.decision.date ? formatDate(row.decision.date) : '–'}
        </span>
      ),
      width: 130,
    },
    {
      // The text of the decision: searched, never shown.
      id: 'text',
      header: 'Text',
      value: row => searchText(row, label),
      hidden: true,
      hideable: false,
      sortable: false,
    },
  ]
}

/** How long the page waits after a keystroke before it asks the server. */
const SEARCH_DELAY_MS = 300

/**
 * The decisions whose whole file holds the search, as the server found
 * them, or undefined while it searches, without the route or after a
 * failure: the page then keeps its own search.
 */
function useFileSearch(
  searchOf: { source: ReportSource; id: string } | undefined,
  query: string
): { query: string; decisions: Set<number> } | undefined {
  const [found, setFound] = useState<{
    query: string
    decisions: Set<number>
  }>()
  const text = query.trim()
  useEffect(() => {
    if (
      searchOf?.source.searchDecisions === undefined ||
      text === '' ||
      text.length > SEARCH_LENGTH
    ) {
      return
    }
    const { source, id } = searchOf
    let active = true
    const timer = setTimeout(() => {
      source.searchDecisions!(id, text).then(
        decisions => {
          if (active && decisions !== null) {
            setFound({ query: text, decisions: new Set(decisions) })
          }
        },
        () => {}
      )
    }, SEARCH_DELAY_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [searchOf, text])
  return found?.query === text ? found : undefined
}

/**
 * The proposed decisions that the draft accepts, read from the report of
 * the tip of the draft. Empty without a draft or while its report loads.
 */
export function useAcceptedInDraft(
  reports: Pick<ReportSource, 'get'> | undefined
): AcceptedInDraft | undefined {
  const { draft } = useDraft()
  const id = draft?.reportId ?? null
  const [read, setRead] = useState<{
    id: string
    accepted: Set<number>
    records: Set<number>
  }>()
  useEffect(() => {
    if (reports === undefined || id === null) return
    let active = true
    reports.get(id).then(
      report => {
        if (!active) return
        setRead({
          id,
          accepted: new Set(
            report.decisions
              .filter(decision => decision.status === 'accepted')
              .map(decision => decision.number)
          ),
          records: new Set(report.decisions.map(decision => decision.number)),
        })
      },
      () => {}
    )
    return () => {
      active = false
    }
  }, [reports, id])
  if (draft === null || draft === undefined || read?.id !== id) {
    return undefined
  }
  return {
    name: draft.name,
    baseReportId: draft.baseReportId,
    decisions: read.accepted,
    records: read.records,
  }
}

/** The decisions that the current draft accepts, and the report it starts from. */
export interface AcceptedInDraft {
  name: string
  baseReportId: string
  decisions: ReadonlySet<number>
  /** Every record of the draft, whatever its status. */
  records: ReadonlySet<number>
}

/** Days from a date to today, in whole days. */
function daysSince(date: string, now: number): number {
  return Math.max(0, Math.floor((now - Date.parse(date)) / 86_400_000))
}

function DecisionList({
  report,
  query,
  onQuery,
  tally,
  onTally,
  onSelect,
  checkedAt,
  searchOf,
  draftReports,
  reportId,
  onOpenDraft,
}: {
  report: DriftReport
  reportId?: string
  onOpenDraft?: () => void
  query: string
  onQuery: (query: string) => void
  tally: Tally
  onTally: (tally: Tally) => void
  onSelect: (number: number) => void
  checkedAt?: string | null
  searchOf?: { source: ReportSource; id: string }
  draftReports?: Pick<ReportSource, 'get'>
}) {
  const rows = useMemo(() => decisionRows(report), [report])
  const fileSearch = useFileSearch(searchOf, query)
  // A row that the server found holds the search, so that the table keeps
  // it beside the rows that its own search finds.
  const searched = useMemo(
    () =>
      fileSearch === undefined
        ? rows
        : rows.map(row =>
            fileSearch.decisions.has(row.decision.number)
              ? { ...row, found: fileSearch.query }
              : row
          ),
    [rows, fileSearch]
  )
  const inDraft = useAcceptedInDraft(draftReports)
  const allApplied = useMemo(() => proposedApplied(report), [report])
  const applied = allApplied.filter(
    ({ decision }) => !inDraft?.decisions.has(decision.number)
  )
  const acceptedInDraft = allApplied.length - applied.length
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  const columns = useMemo(
    () => decisionColumns(onSelect, label),
    [onSelect, label]
  )
  const shown = useMemo(
    () => searched.filter(row => tallyOf(row, tally)),
    [searched, tally]
  )
  const features = new Set(
    rows.flatMap(row => (row.feature ? [row.feature.id] : []))
  ).size
  const states = (state: DecisionRow['state']) =>
    rows.filter(row => row.state === state).length
  const detail: Record<Tally, string> = {
    all: features === 0 ? 'No feature' : `In ${count(features, 'feature')}`,
    'in-force': 'Accepted and not replaced',
    // The same count as Proposed but applied: a decision that the draft
    // accepts is counted apart.
    proposed:
      `${applied.length} already applied by the code` +
      (acceptedInDraft > 0
        ? `\u00a0· ${acceptedInDraft} accepted in the draft`
        : ''),
    drift: `${states('broken')} broken\u00a0· ${states('review')} to review\u00a0· ${states('order')} review order`,
  }
  // The day of the page, read once: the ages of the decisions count from it.
  const [now] = useState(() => Date.now())
  return (
    <div className="decisions">
      <p className="content-note decision-list-meta">
        <span>
          <code>{report.repository.ref}</code> at commit{' '}
          <code>{shortCommit(report.repository.commit)}</code>
        </span>
        <span>
          {checkedAt
            ? `Checked ${formatDate(checkedAt)}`
            : `Report of ${formatDate(report.generatedAt)}`}
        </span>
      </p>
      {rows.length > 0 && (
        <Tallies
          label="Show"
          tallies={TALLIES.map(candidate => ({
            id: candidate,
            label: TALLY_LABELS[candidate],
            value: rows.filter(row => tallyOf(row, candidate)).length,
            detail: detail[candidate],
          }))}
          value={tally}
          onChange={onTally}
        />
      )}
      {(applied.length > 0 || acceptedInDraft > 0) && (
        <div className="proposed-applied">
          <Card
            title={
              <>
                Proposed but applied{' '}
                <span className="tab-count">{applied.length}</span>
              </>
            }
            description="The code cites these decisions already. A person accepts each one, or writes in its record why it waits."
          >
            {applied.length > 0 && (
              <ul className="file-list">
                {applied.map(({ decision, files }) => (
                  <li key={decision.number} className="proposed-applied-row">
                    <div>
                      <p className="proposed-applied-title">
                        <code>{label(decision)}</code> {decision.title}
                      </p>
                      <p className="proposed-applied-detail muted">
                        Cited by {count(files.length, 'code file')}
                        {decision.date &&
                          `\u00a0· proposed on ${formatDate(decision.date)}\u00a0· ${count(daysSince(decision.date, now), 'day')} ago`}
                      </p>
                    </div>
                    <Button
                      size="small"
                      onClick={() => onSelect(decision.number)}
                      aria-label={`Open the decision ${label(decision)}`}
                    >
                      Open the decision
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {acceptedInDraft > 0 && inDraft && (
              <p className="hint">
                The draft <code>{inDraft.name}</code> accepts{' '}
                {count(acceptedInDraft, 'more decision')} of this list. The list
                drops them until a person publishes the draft.
              </p>
            )}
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
            {reportId !== undefined && (
              <FirstRecordOfReport
                report={report}
                reportId={reportId}
                draftReports={draftReports}
                onOpenDraft={onOpenDraft}
              />
            )}
          </EmptyState>
        ) : (
          <DataTable
            label="Decisions"
            rows={shown}
            columns={columns}
            rowId={row => String(row.decision.number)}
            search="Search in numbers, titles, features and the text of the records"
            query={query}
            onQuery={onQuery}
            initialSort={{ id: 'decision' }}
            stack
            empty={
              query.trim() !== ''
                ? 'No decision matches the search.'
                : TALLY_EMPTY[tally]
            }
            foot={visible => `${visible} of ${count(rows.length, 'decision')}`}
          />
        )}
      </Card>
    </div>
  )
}
