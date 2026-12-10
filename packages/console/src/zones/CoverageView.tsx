import { useMemo, useState } from 'react'
import type { DriftReport, Zone, ZoneCoverage } from '@compadr/format'
import { decisionLabelIn } from '../drift/signals.ts'
import { count, shortCommit } from '../format.ts'
import {
  Card,
  DataTable,
  Tallies,
  useReveal,
  type DataColumn,
} from '../ui/index.ts'
import {
  COVERAGE_HINTS,
  COVERAGE_LABELS,
  zoneFiles,
  zoneKey,
  zoneName,
  zonesOf,
  type CoverageTab,
} from './zones.ts'

const TABS: { tab: CoverageTab; label: string; detail: string }[] = [
  {
    tab: 'covered',
    label: 'Under decisions',
    detail: 'A decision in force names some of their files',
  },
  {
    tab: 'uncovered',
    label: 'Without decision',
    detail: 'Code that no decision covers yet',
  },
  { tab: 'all', label: 'All zones', detail: 'Every folder of code' },
]

/** Zones on one page of the table. */
const PAGE_SIZE = 50

/** Decisions named on the row of a zone; the others are counted. */
const SHOWN_DECISIONS = 4

export function CoverageBadge({ coverage }: { coverage: ZoneCoverage }) {
  return (
    <span className={`badge badge-coverage-${coverage}`}>
      {COVERAGE_LABELS[coverage]}
    </span>
  )
}

/** The zones of the code, and how much the decisions in force reach them. */
export function CoverageView({
  report,
  onOpenDecision,
  onOpenFile,
}: {
  report: DriftReport
  onOpenDecision: (number: number) => void
  onOpenFile: (path: string) => void
}) {
  // Without a covered zone, the useful list is the zones without decision.
  const [tab, setTab] = useState<CoverageTab>(() =>
    zonesOf(report, 'covered').length === 0 ? 'uncovered' : 'covered'
  )
  const [selectedKey, setSelectedKey] = useState<string>()
  const zones = report.zones
  const visible = useMemo(() => zonesOf(report, tab), [report, tab])
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  const columns = useMemo(() => zoneColumns(setSelectedKey, label), [label])
  const selected = zones?.find(zone => zoneKey(zone) === selectedKey)

  if (zones === undefined) {
    return (
      <p className="notice">
        This report has no zones: it comes from an earlier version of Compadr.
        Compute it again to see the coverage of the code.
      </p>
    )
  }
  const tally = (tab: CoverageTab) => zonesOf(report, tab).length
  const linked = zones.reduce((sum, zone) => sum + zone.linkedFiles, 0)
  const files = zones.reduce((sum, zone) => sum + zone.files, 0)

  return (
    <div className="drift">
      <div className="drift-main">
        <p className="content-note">
          {report.repository.ref} at commit{' '}
          {shortCommit(report.repository.commit)} ·{' '}
          {count(zones.length, 'zone')} · {linked} of{' '}
          {count(files, 'code file')} linked to a decision in force
        </p>
        <Tallies
          label="Zones"
          tallies={TABS.map(({ tab: candidate, label, detail }) => ({
            id: candidate,
            label,
            value: tally(candidate),
            detail,
          }))}
          value={tab}
          onChange={setTab}
        />
        <Card flush>
          <DataTable
            label="Zones of the code"
            rows={visible}
            columns={columns}
            rowId={zoneKey}
            current={selected === undefined ? undefined : zoneKey(selected)}
            search="Search a folder or a decision"
            pageSize={PAGE_SIZE}
            stack
            empty="No zone in this list."
            foot="A zone without decision is not a problem: it marks code that no decision covers yet. Open a zone to see its decisions and its files."
          />
        </Card>
      </div>
      {selected && (
        <ZoneDetail
          report={report}
          zone={selected}
          onClose={() => setSelectedKey(undefined)}
          onOpenDecision={onOpenDecision}
          onOpenFile={onOpenFile}
        />
      )}
    </div>
  )
}

const COVERAGE_RANK: Record<ZoneCoverage, number> = {
  strong: 0,
  partial: 1,
  thin: 2,
  'folder-only': 3,
  none: 4,
}

/** The decisions of a zone, as its row names them. */
function zoneDecisions(zone: Zone, label: (number: number) => string): string {
  const shown = zone.decisions.slice(0, SHOWN_DECISIONS)
  const more = zone.decisions.length - shown.length
  if (zone.decisions.length === 0) {
    return zone.folderCited.length > 0
      ? `Folder cited by ${zone.folderCited.map(n => label(n)).join(' ')}`
      : ''
  }
  return (
    shown.map(d => label(d.number)).join(' ') + (more > 0 ? ` +${more}` : '')
  )
}

function zoneColumns(
  onSelect: (key: string) => void,
  label: (number: number) => string
): DataColumn<Zone>[] {
  return [
    {
      id: 'zone',
      header: 'Zone',
      value: zoneName,
      cell: zone => (
        <button
          type="button"
          className="signal-title"
          onClick={() => onSelect(zoneKey(zone))}
        >
          <code>{zoneName(zone)}</code>
        </button>
      ),
      hideable: false,
      width: 300,
    },
    {
      id: 'coverage',
      header: 'Coverage',
      // Sorted from the strongest coverage, as the list comes.
      value: zone => COVERAGE_RANK[zone.coverage],
      cell: zone => <CoverageBadge coverage={zone.coverage} />,
      width: 130,
    },
    {
      id: 'linked',
      header: 'Linked files',
      value: zone => zone.linkedFiles,
      cell: zone => (
        <span className="numeric">
          {zone.linkedFiles} of {zone.files}
        </span>
      ),
      align: 'end',
      width: 110,
    },
    {
      id: 'both',
      header: 'Both ways',
      value: zone => zone.crossChecked,
      align: 'end',
      width: 100,
    },
    {
      id: 'decisions',
      header: 'Decisions',
      value: zone => zoneDecisions(zone, label),
      cell: zone =>
        zoneDecisions(zone, label) || <span className="muted">–</span>,
    },
  ]
}

function ZoneDetail({
  report,
  zone,
  onClose,
  onOpenDecision,
  onOpenFile,
}: {
  report: DriftReport
  zone: Zone
  onClose: () => void
  onOpenDecision: (number: number) => void
  onOpenFile: (path: string) => void
}) {
  const titles = new Map(report.decisions.map(d => [d.number, d.title]))
  const label = decisionLabelIn(report.decisions)
  const files = useMemo(() => zoneFiles(report, zone), [report, zone])
  const ref = useReveal<HTMLElement>(zoneKey(zone))
  return (
    <aside ref={ref} className="detail" aria-label="Zone">
      <div className="detail-head">
        <p className="detail-kicker">Zone</p>
        <button type="button" className="close" onClick={onClose}>
          Close
        </button>
      </div>
      <h2 className="detail-title">
        <code>{zoneName(zone)}</code>
      </h2>
      <p>
        <CoverageBadge coverage={zone.coverage} />
      </p>
      <p className="hint">{COVERAGE_HINTS[zone.coverage]}</p>
      <p>
        {zone.linkedFiles} of {count(zone.files, 'code file')} linked,{' '}
        {zone.crossChecked} both ways. Weight of the links: {zone.weight}.
      </p>
      {zone.decisions.length > 0 && (
        <section aria-label="Decisions of the zone">
          <h3>Decisions in force</h3>
          <ul className="file-decisions">
            {zone.decisions.map(d => (
              <li key={d.number}>
                <button
                  type="button"
                  className="signal-title"
                  onClick={() => onOpenDecision(d.number)}
                >
                  <code>{label(d.number)}</code> {titles.get(d.number)}
                </button>
                <p className="hint">Weight {d.weight}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {zone.folderCited.length > 0 && (
        <p className="hint">
          The folder is cited by{' '}
          {zone.folderCited.map(n => label(n)).join(', ')}, which says little
          about each file.
        </p>
      )}
      {files.length > 0 && (
        <section aria-label="Linked files">
          <h3>Linked files</h3>
          <ul className="path-list">
            {files.map(file => (
              <li key={file.path}>
                <button
                  type="button"
                  className="signal-title"
                  onClick={() => onOpenFile(file.path)}
                >
                  <code>{file.path}</code>
                </button>{' '}
                <span className="muted">
                  {count(file.decisions, 'decision')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  )
}
