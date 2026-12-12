import { useMemo, useState } from 'react'
import type { DriftReport } from '@compadr/format'
import type { ReportSource } from '../reports.ts'
import {
  anchoredShare,
  anchoring,
  countSignals,
  decisionLabelIn,
  driftRows,
  formatDate,
  indexReport,
  LEVELS,
  summarizeLevels,
  type DriftLevel,
  type SignalRow,
} from './signals.ts'
import { count as count_, shortCommit } from '../format.ts'
import { Card, DataTable, Tallies, type DataColumn } from '../ui/index.ts'
import { FindingsSection } from './FindingsSection.tsx'
import { LevelLegend } from './LevelLegend.tsx'
import { SignalDetail } from './SignalDetail.tsx'
import './drift.css'

type Tab = DriftLevel | 'all'

const TAB_LABELS: Record<Tab, string> = {
  all: 'All signals',
  broken: LEVELS.broken.label,
  review: LEVELS.review.label,
  order: LEVELS.order.label,
}

const TABS: Tab[] = ['all', 'broken', 'review', 'order']

/** Signals on one page of the table. */
const PAGE_SIZE = 50

const numbers = new Intl.NumberFormat('en-US')

/** "1 decision", "1,200 decisions": a scope can leave a single one. */
const counted = (value: number, noun: string) =>
  `${numbers.format(value)} ${noun}${value === 1 ? '' : 's'}`

export function LevelBadge({ level }: { level: DriftLevel }) {
  return (
    <span className={`badge badge-${level}`}>
      <span aria-hidden="true">{LEVELS[level].symbol}</span>{' '}
      {LEVELS[level].label}
    </span>
  )
}

/** The decisions that the Drift view shows alone, such as those of a feature. */
export interface DriftScope {
  label: string
  decisions: readonly number[]
}

/** The report reduced to the decisions of a scope, or the report itself. */
function scopedReport(report: DriftReport, scope?: DriftScope): DriftReport {
  if (scope === undefined) return report
  const kept = (item: { decision: number }) =>
    scope.decisions.includes(item.decision)
  return {
    ...report,
    decisions: report.decisions.filter(d => scope.decisions.includes(d.number)),
    references: report.references.filter(kept),
    citations: report.citations.filter(kept),
  }
}

/**
 * Drift of one report: a card of numbers per level, which filters the
 * signals, their detail, then the findings of a semantic check when the
 * server keeps some.
 */
export function DriftView({
  report,
  findingsOf,
  initialLevel,
  scope,
  onShowAll,
  onOpenDecision,
}: {
  report: DriftReport
  /** The level that the view opens on, broken by default. */
  initialLevel?: DriftLevel
  /** The decisions that the view shows alone, all of them by default. */
  scope?: DriftScope
  /** Shows the signals of every decision again. */
  onShowAll?: () => void
  /** Where to read the findings of the report; absent when the source has none. */
  findingsOf?: { source: ReportSource; id: string }
  /** Opens the page of a decision, where a person checks its links. */
  onOpenDecision?: (number: number) => void
}) {
  const index = useMemo(() => indexReport(report), [report])
  const rows = useMemo(
    () =>
      driftRows(index).filter(
        row => scope?.decisions.includes(row.signal.decision) ?? true
      ),
    [index, scope]
  )
  const levels = summarizeLevels(rows)
  // Under a scope, the counts of the page are those of its decisions too.
  // The findings stay those of the whole commit, which the check reads.
  const shown = useMemo(() => scopedReport(report, scope), [report, scope])
  const links = anchoring(shown)
  const citationsInCode = shown.citations.filter(c => c.inCode).length
  // Only certain drift alerts, so the view opens on it, unless a step of
  // the Overview names another level.
  const [tab, setTab] = useState<Tab>(initialLevel ?? 'broken')
  const [selectedId, setSelectedId] = useState<string>()
  const columns = useMemo(
    () =>
      signalColumns(
        setSelectedId,
        onOpenDecision,
        decisionLabelIn(report.decisions)
      ),
    [onOpenDecision, setSelectedId, report]
  )

  const visible = useMemo(
    () => (tab === 'all' ? rows : rows.filter(row => row.signal.level === tab)),
    [rows, tab]
  )
  // A signal outside the level shown has no detail: the table does not show it.
  const selected = visible.find(row => row.signal.id === selectedId)
  const count = (tab: Tab) =>
    tab === 'all'
      ? rows.length
      : (levels.find(summary => summary.level === tab)?.count ?? 0)
  const detail = (tab: Tab) => {
    if (tab === 'all') {
      return `${numbers.format(links.anchored)} of ${count_(links.paths, 'path link')} anchored on symbols (${anchoredShare(links)})`
    }
    const types = levels.find(summary => summary.level === tab)?.types ?? []
    return types.length > 0
      ? types.map(({ type, count }) => countSignals(type, count)).join(' · ')
      : 'Nothing at this level'
  }

  return (
    <div className="drift">
      <div className="drift-main">
        <p className="content-note">
          {report.repository.ref} at commit{' '}
          {shortCommit(report.repository.commit)} · scanned{' '}
          {formatDate(report.generatedAt)} ·{' '}
          {counted(shown.decisions.length, 'decision')} ·{' '}
          {counted(links.paths, 'path link')} ·{' '}
          {counted(citationsInCode, 'citation')} in code
        </p>
        {scope !== undefined && (
          <p className="content-note">
            Signals of the decisions of the feature {scope.label}.{' '}
            <button type="button" className="link-button" onClick={onShowAll}>
              Show all the signals
            </button>
          </p>
        )}

        <Tallies
          label="Signal levels"
          tallies={TABS.map(candidate => ({
            id: candidate,
            label:
              candidate === 'all' ? (
                TAB_LABELS.all
              ) : (
                <LevelBadge level={candidate} />
              ),
            value: numbers.format(count(candidate)),
            detail: detail(candidate),
          }))}
          value={tab}
          onChange={setTab}
        />
        <LevelLegend />

        <Card flush>
          <DataTable
            label="Drift signals"
            rows={visible}
            columns={columns}
            rowId={row => row.signal.id}
            current={selected?.signal.id}
            search="Search a signal, a path or a decision"
            pageSize={PAGE_SIZE}
            stack
            empty={
              report.decisions.length === 0
                ? 'No signal: this repository has no decision record yet.'
                : rows.length === 0
                  ? 'No signal: the cited code still matches the decisions.'
                  : visible.length === 0
                    ? 'No signal at this level.'
                    : 'No signal matches the search.'
            }
            foot={
              tab === 'all'
                ? 'Broken comes first, then To review, then Review order.'
                : LEVELS[tab].hint
            }
          />
        </Card>
        {findingsOf && (
          <FindingsSection
            report={report}
            source={findingsOf.source}
            id={findingsOf.id}
          />
        )}
      </div>
      {selected && (
        <SignalDetail
          row={selected}
          index={index}
          onClose={() => setSelectedId(undefined)}
        />
      )}
    </div>
  )
}

const LEVEL_RANK: Record<DriftLevel, number> = {
  broken: 0,
  review: 1,
  order: 2,
}

function signalColumns(
  onSelect: (id: string) => void,
  onOpenDecision: ((number: number) => void) | undefined,
  label: (number: number) => string
): DataColumn<SignalRow>[] {
  return [
    {
      id: 'signal',
      header: 'Signal',
      value: row => `${row.title} ${row.target} ${row.note ?? ''}`,
      cell: row => (
        <>
          <button
            type="button"
            className="signal-title"
            onClick={() => onSelect(row.signal.id)}
          >
            {row.title}
          </button>
          <p className="signal-target">
            <code>{row.target}</code>
            {row.note && <span className="muted"> · {row.note}</span>}
          </p>
        </>
      ),
      hideable: false,
      width: 360,
    },
    {
      id: 'state',
      header: 'State',
      // Sorted by severity, as the list comes.
      value: row => LEVEL_RANK[row.signal.level],
      cell: row => <LevelBadge level={row.signal.level} />,
      width: 130,
    },
    {
      id: 'area',
      header: 'Area',
      value: row => row.area ?? '',
      cell: row => <span className="area">{row.area ?? '–'}</span>,
      filter: true,
    },
    {
      id: 'decision',
      header: 'Decision',
      value: row => label(row.signal.decision),
      cell: row =>
        onOpenDecision === undefined || row.decision === undefined ? (
          <code>{label(row.signal.decision)}</code>
        ) : (
          <button
            type="button"
            className="link-button"
            aria-label={`Open the decision ${label(row.signal.decision)}`}
            onClick={() => onOpenDecision(row.signal.decision)}
          >
            <code>{label(row.signal.decision)}</code>
          </button>
        ),
      filter: true,
      width: 110,
    },
    {
      id: 'cited',
      header: 'Cited',
      value: row => row.citedAt ?? '',
      cell: row => (
        <span className="muted">
          {row.citedAt ? formatDate(row.citedAt) : '–'}
        </span>
      ),
      width: 120,
    },
  ]
}
