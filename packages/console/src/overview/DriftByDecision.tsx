import { Fragment, useId, useMemo, useState } from 'react'
import { LevelBadge } from '../drift/DriftView.tsx'
import { LevelLegend } from '../drift/LevelLegend.tsx'
import {
  DRIFT_LEVELS,
  decisionLabel,
  formatDate,
  LEVELS,
  type DriftLevel,
} from '../drift/signals.ts'
import type { QueueRow, RepositoryOverview } from '../portal.ts'
import { Card, FilterChips } from '../ui/index.ts'

type Level = DriftLevel | 'all'

/** The signals of one decision of one repository. */
interface DecisionDrift {
  key: string
  reportId: string
  repository: string
  decision: number
  label: string
  title: string | null
  signals: QueueRow[]
  /** The most severe level among the signals. */
  worst: DriftLevel
  /** The oldest date of citation, or null when no signal has one. */
  oldest: string | null
}

/** The label that the server gives, or the label of the number. */
const labelOf = (row: QueueRow) =>
  row.decisionLabel ?? decisionLabel(row.decision)

const rank = (level: DriftLevel) => DRIFT_LEVELS.indexOf(level)

/** The signals grouped by decision, the most severe first, then the oldest. */
function byDecision(rows: readonly QueueRow[]): DecisionDrift[] {
  const groups = new Map<string, DecisionDrift>()
  for (const row of rows) {
    const key = `${row.reportId}:${row.decision}`
    let group = groups.get(key)
    if (group === undefined) {
      group = {
        key,
        reportId: row.reportId,
        repository: row.repository,
        decision: row.decision,
        label: labelOf(row),
        title: row.decisionTitle,
        signals: [],
        worst: row.level,
        oldest: null,
      }
      groups.set(key, group)
    }
    group.signals.push(row)
    if (rank(row.level) < rank(group.worst)) group.worst = row.level
    if (row.citedAt && (group.oldest === null || row.citedAt < group.oldest)) {
      group.oldest = row.citedAt
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      rank(a.worst) - rank(b.worst) ||
      b.signals.length - a.signals.length ||
      (a.oldest ?? '9999').localeCompare(b.oldest ?? '9999') ||
      a.decision - b.decision
  )
}

/** The signals of a decision by title, as its open line lists them. */
function byTitle(signals: readonly QueueRow[]): [string, QueueRow[]][] {
  const titles = new Map<string, QueueRow[]>()
  for (const signal of signals) {
    titles.set(signal.title, [...(titles.get(signal.title) ?? []), signal])
  }
  return [...titles]
}

/**
 * The drift of every repository, one line per decision. A line opens on the
 * signals of the decision, grouped by kind.
 */
export function DriftByDecision({
  rows,
  repositories,
  onOpenDecision,
}: {
  rows: readonly QueueRow[]
  repositories: readonly RepositoryOverview[]
  onOpenDecision: (reportId: string, decision: number) => void
}) {
  const [level, setLevel] = useState<Level>('broken')
  const [repository, setRepository] = useState('')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const repositoryId = useId()
  const searchId = useId()

  const ofRepository = useMemo(
    () => rows.filter(row => repository === '' || row.reportId === repository),
    [rows, repository]
  )
  const text = query.trim().toLowerCase()
  const groups = useMemo(
    () =>
      byDecision(
        ofRepository.filter(
          row =>
            (level === 'all' || row.level === level) &&
            (text === '' ||
              [labelOf(row), row.decisionTitle ?? '', row.target, row.title]
                .join(' ')
                .toLowerCase()
                .includes(text))
        )
      ),
    [ofRepository, level, text]
  )
  const chips = [...DRIFT_LEVELS, 'all' as const].map(id => ({
    id,
    label: id === 'all' ? 'All' : LEVELS[id].label,
    count:
      id === 'all'
        ? ofRepository.length
        : ofRepository.filter(row => row.level === id).length,
  }))
  const toggle = (key: string) =>
    setOpen(previous => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  // The name of the column of counts, which a stacked row repeats.
  const counted = level === 'all' ? 'Signals' : LEVELS[level].label
  return (
    <Card
      title="Drift by decision"
      description="The most severe first, then the oldest citation"
      flush
    >
      <div className="ui-table">
        <div className="ui-table-toolbar">
          <FilterChips
            label="Show the signals"
            chips={chips}
            value={level}
            onChange={setLevel}
          />
          {repositories.length > 1 && (
            <>
              <label className="visually-hidden" htmlFor={repositoryId}>
                Repository
              </label>
              <select
                id={repositoryId}
                className="select ui-table-filter"
                value={repository}
                onChange={event => setRepository(event.target.value)}
              >
                <option value="">All repositories</option>
                {repositories.map(r => (
                  <option key={r.reportId} value={r.reportId}>
                    {r.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <label className="visually-hidden" htmlFor={searchId}>
            Search a decision or a path
          </label>
          <input
            id={searchId}
            className="ui-table-search"
            type="search"
            placeholder="Search a decision or a path"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </div>
        <div className="table-wrap">
          <table
            className="signals signals-stack drift-by-decision"
            role="table"
          >
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">
                  Decision
                </th>
                <th scope="col" role="columnheader">
                  Repository
                </th>
                <th scope="col" role="columnheader" className="num">
                  {counted}
                </th>
                <th scope="col" role="columnheader">
                  Oldest citation
                </th>
                <th scope="col" role="columnheader">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {groups.map(group => {
                const expanded = open.has(group.key)
                return (
                  <Fragment key={group.key}>
                    <tr role="row">
                      <td role="cell">
                        <button
                          type="button"
                          className="signal-title drift-decision-toggle"
                          aria-expanded={expanded}
                          onClick={() => toggle(group.key)}
                        >
                          <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>{' '}
                          <code>{group.label}</code> {group.title ?? ''}
                        </button>
                      </td>
                      <td role="cell" className="muted" data-label="Repository">
                        {group.repository}
                      </td>
                      <td role="cell" className="num" data-label={counted}>
                        {group.signals.length}
                      </td>
                      <td
                        role="cell"
                        className="muted"
                        data-label="Oldest citation"
                      >
                        {group.oldest ? formatDate(group.oldest) : '–'}
                      </td>
                      <td role="cell" className="drift-decision-open">
                        <button
                          type="button"
                          className="link-button"
                          aria-label={`Open the decision ${group.label}`}
                          onClick={() =>
                            onOpenDecision(group.reportId, group.decision)
                          }
                        >
                          Open the decision
                        </button>
                      </td>
                    </tr>
                    {expanded &&
                      byTitle(group.signals).map(([title, signals]) => (
                        <Fragment key={title}>
                          <tr role="row" className="drift-signal-group">
                            <td role="cell" colSpan={5}>
                              <LevelBadge level={signals[0]!.level} /> {title}
                            </td>
                          </tr>
                          {signals.map(signal => (
                            <tr
                              key={signal.signalId}
                              role="row"
                              className="drift-signal"
                            >
                              <td role="cell" colSpan={3}>
                                <code>{signal.target}</code>
                                {signal.note && (
                                  <span className="muted">
                                    {'\u00a0'}· {signal.note}
                                  </span>
                                )}
                              </td>
                              <td
                                role="cell"
                                className="muted"
                                data-label="Cited"
                              >
                                {signal.citedAt
                                  ? formatDate(signal.citedAt)
                                  : '–'}
                              </td>
                              <td role="cell" />
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          {groups.length === 0 && (
            <p className="empty">
              {text === ''
                ? 'No signal at this level.'
                : 'No decision matches the search.'}
            </p>
          )}
        </div>
        <div className="ui-table-foot">
          {groups.length === 1 ? '1 decision' : `${groups.length} decisions`}
        </div>
      </div>
      <LevelLegend />
    </Card>
  )
}
