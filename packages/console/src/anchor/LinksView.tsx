import { useMemo, useState } from 'react'
import type { DriftReport } from '@compadr/format'
import { decisionLabelIn } from '../drift/signals.ts'
import { count, shortCommit } from '../format.ts'
import { Card, DataTable, useReveal, type DataColumn } from '../ui/index.ts'
import { AnchorProposal } from './AnchorProposal.tsx'
import { linksToRepair, symbolLength } from './proposals.ts'

const numbers = new Intl.NumberFormat('en-US')

/** Links on one page of the table. */
const PAGE_SIZE = 50

type LinkRow = ReturnType<typeof linksToRepair>[number]

function linkColumns(
  onSelect: (id: string) => void,
  label: (number: number) => string
): DataColumn<LinkRow>[] {
  return [
    {
      id: 'cited',
      header: 'Cited',
      value: row => row.reference.text,
      cell: row => (
        <button
          type="button"
          className="signal-title"
          onClick={() => onSelect(row.reference.id)}
        >
          <code>{row.reference.text}</code>
        </button>
      ),
      hideable: false,
      width: 300,
    },
    {
      id: 'anchor',
      header: 'Proposed anchor',
      value: row => row.proposal?.symbol ?? '',
      cell: row =>
        row.proposal ? (
          <code>{row.proposal.symbol}</code>
        ) : (
          <span className="muted">No proposal</span>
        ),
    },
    {
      id: 'symbol',
      header: 'Symbol',
      value: row => (row.proposal ? symbolLength(row.proposal) : null),
      cell: row => (
        <span className="muted">
          {row.proposal ? count(symbolLength(row.proposal), 'line') : '–'}
        </span>
      ),
      align: 'end',
      width: 90,
    },
    {
      id: 'decision',
      header: 'Decision',
      value: row => label(row.reference.decision),
      cell: row => <code>{label(row.reference.decision)}</code>,
      filter: true,
      width: 110,
    },
  ]
}

/** The links that still rely on a line number, and their proposed anchors. */
export function LinksView({ report }: { report: DriftReport }) {
  const rows = useMemo(() => linksToRepair(report), [report])
  const [selectedId, setSelectedId] = useState<string>()
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  const columns = useMemo(() => linkColumns(setSelectedId, label), [label])
  const selected = rows.find(row => row.reference.id === selectedId)
  const detail = useReveal<HTMLElement>(selected?.reference.id)
  const proposed = rows.filter(row => row.proposal !== null).length
  const titles = useMemo(
    () => new Map(report.decisions.map(d => [d.number, d.title])),
    [report]
  )

  return (
    <div className="drift">
      <div className="drift-main">
        <p className="content-note">
          {report.repository.ref} at commit{' '}
          {shortCommit(report.repository.commit)} ·{' '}
          {numbers.format(rows.length)}{' '}
          {rows.length === 1 ? 'link cites' : 'links cite'} a line number ·{' '}
          {numbers.format(proposed)} can be anchored on a symbol
        </p>
        <Card flush>
          <DataTable
            label="Links to repair"
            rows={rows}
            columns={columns}
            rowId={row => row.reference.id}
            current={selected?.reference.id}
            search="Search a path, a symbol or a decision"
            pageSize={PAGE_SIZE}
            stack
            empty={
              rows.length === 0
                ? 'No link relies on a line number.'
                : 'No link matches the search.'
            }
            foot="Open a link to see its proposed anchor, then add the anchor to the draft or copy its command."
          />
        </Card>
      </div>
      {selected && (
        <aside ref={detail} className="detail" aria-label="Link detail">
          <div className="detail-head">
            <p className="detail-kicker">Link to repair</p>
            <button
              type="button"
              className="close"
              onClick={() => setSelectedId(undefined)}
            >
              Close
            </button>
          </div>
          <h2 className="detail-title">
            <code>{selected.reference.text}</code>
          </h2>
          <dl className="facts">
            <dt>Decision</dt>
            <dd>
              {label(selected.reference.decision)}
              {titles.has(selected.reference.decision) &&
                ` · ${titles.get(selected.reference.decision)}`}
            </dd>
            <dt>In the record</dt>
            <dd>line {selected.reference.adrLine}</dd>
          </dl>
          <AnchorProposal
            key={selected.reference.id}
            report={report}
            reference={selected.reference}
          />
        </aside>
      )}
    </div>
  )
}
