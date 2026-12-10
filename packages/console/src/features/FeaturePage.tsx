// The page of a feature: its decisions, its rules in force, the files of its
// paths and its facts, in cards.
import { useMemo, useState } from 'react'
import type { Decision, DriftReport, Feature } from '@compadr/format'
import type { DriftLevel } from '../drift/signals.ts'
import { decisionLabelIn } from '../drift/signals.ts'
import { count } from '../format.ts'
import type { ReportSource } from '../reports.ts'
import {
  ActionBanner,
  Button,
  Card,
  DataTable,
  DecisionStatus,
  EmptyState,
  PageHeader,
  StatusPill,
  type DataColumn,
} from '../ui/index.ts'
import {
  featureDecisionRows,
  featureLinks,
  featureOrigin,
  type FeatureDecisionRow,
} from './feature-page.ts'
import { RulesInForce, StateBadge } from './FeaturesView.tsx'
import { Markdown } from './markdown.tsx'

export interface FeaturePageProps {
  report: DriftReport
  feature: Feature
  consolidationOf?: { source: ReportSource; id: string }
  onOpenDecision: (number: number) => void
  onOpenDrift: (level: DriftLevel) => void
  onFirstRecord: () => void
}

function statusText(decision: Decision): string {
  if (decision.status === 'unknown') return decision.rawStatus || 'No status'
  return decision.status[0]!.toUpperCase() + decision.status.slice(1)
}

/** The page of a declared or a proposed feature. */
export function FeaturePage(props: FeaturePageProps) {
  const { report, feature } = props
  const proposed = feature.source === 'proposed'
  const origin = featureOrigin(report, feature)
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  const decisions = feature.decisions.length
  return (
    <article className="feature-page" aria-label={feature.label}>
      <PageHeader
        title={feature.label}
        meta={
          <>
            <StatusPill tone={proposed ? 'info' : 'in-sync'}>
              {proposed ? 'Proposed' : 'Declared'}
            </StatusPill>
            <code>{feature.id}</code>
            <span>
              {decisions === 0
                ? proposed
                  ? 'No decision yet'
                  : 'No decision'
                : count(decisions, 'decision')}
            </span>
            {feature.main !== null && (
              <span>
                Main decision <code>{label(feature.main)}</code>
              </span>
            )}
            <span>
              from{' '}
              {feature.basis === undefined && proposed ? (
                origin.where
              ) : (
                <>
                  {feature.basis === undefined
                    ? ''
                    : `the ${origin.kind.toLowerCase()} `}
                  <code>{origin.where}</code>
                </>
              )}
            </span>
          </>
        }
      />
      <FeatureCards {...props} />
    </article>
  )
}

function FeatureCards({
  report,
  feature,
  consolidationOf,
  onOpenDecision,
  onOpenDrift,
  onFirstRecord,
}: FeaturePageProps) {
  const links = useMemo(() => featureLinks(report, feature), [report, feature])
  const rows = useMemo(
    () => featureDecisionRows(report, feature),
    [report, feature]
  )
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  const proposed = feature.source === 'proposed'
  const level =
    links.broken > 0 ? 'broken' : links.review > 0 ? 'review' : undefined
  const origin = featureOrigin(report, feature)
  return (
    <>
      {level !== undefined && (
        <ActionBanner
          tone={level}
          kicker="Next step"
          title={`${count(links[level], 'code link')} of this feature ${level === 'review' ? 'to review' : links.broken === 1 ? 'is broken' : 'are broken'}`}
          actions={
            <Button variant="primary" onClick={() => onOpenDrift(level)}>
              {level === 'broken'
                ? 'Review the broken links'
                : 'Review the links'}
            </Button>
          }
        />
      )}
      <div className="feature-columns">
        <div className="feature-main">
          <Card title="Description">
            {feature.description === undefined ? (
              <p className="hint">
                The glossary gives no description for this feature.
              </p>
            ) : (
              <Markdown source={feature.description} />
            )}
          </Card>
          {rows.length === 0 ? (
            <Card title="Decisions">
              {/* The Overview offers a first record only to a repository
                  without records. */}
              {report.decisions.length === 0 ? (
                <EmptyState
                  title="No decision belongs to this feature yet"
                  action={
                    <Button onClick={onFirstRecord}>
                      Write a first record
                    </Button>
                  }
                >
                  This repository has no decision record yet. The Overview
                  writes the first one.
                </EmptyState>
              ) : (
                <EmptyState title="No decision belongs to this feature yet">
                  To attach a decision, add its number under{' '}
                  <code>decisions</code> in the entry <code>{feature.id}</code>{' '}
                  of the glossary. The record does not change.
                </EmptyState>
              )}
            </Card>
          ) : (
            <Card
              title={
                <>
                  Decisions <span className="muted">{rows.length}</span>
                </>
              }
              description="The main decision first, then the details"
              flush
            >
              <DecisionTable
                rows={rows}
                label={label}
                onOpenDecision={onOpenDecision}
              />
            </Card>
          )}
          {rows.length > 0 && (
            <RulesInForce
              report={report}
              feature={feature}
              consolidationOf={consolidationOf}
            />
          )}
        </div>
        <aside className="feature-aside" aria-label="About the feature">
          <PathsCard feature={feature} />
          <Card title="Facts">
            <dl className="facts">
              <dt>Identifier</dt>
              <dd>
                <code>{feature.id}</code>
              </dd>
              <dt>Address</dt>
              <dd>
                <code>
                  /features/{proposed ? 'proposed/' : ''}
                  {feature.id}
                </code>
              </dd>
              {proposed ? (
                <>
                  <dt>Source</dt>
                  <dd>
                    {origin.kind === 'Relations'
                      ? 'Relations between the records'
                      : origin.kind}
                  </dd>
                </>
              ) : (
                <>
                  <dt>Declared in</dt>
                  <dd>
                    <code>{origin.where}</code>
                  </dd>
                </>
              )}
              <dt>Links</dt>
              <dd>
                {links.total}
                {links.broken > 0 && ` · ${links.broken} broken`}
                {links.review > 0 && ` · ${links.review} to review`}
              </dd>
            </dl>
          </Card>
        </aside>
      </div>
    </>
  )
}

function DecisionTable({
  rows,
  label,
  onOpenDecision,
}: {
  rows: FeatureDecisionRow[]
  label: (decision: Decision | number) => string
  onOpenDecision?: (number: number) => void
}) {
  const columns = useMemo<DataColumn<FeatureDecisionRow>[]>(
    () => [
      {
        id: 'decision',
        header: 'Decision',
        value: row => `${label(row.decision)} ${row.decision.title}`,
        cell: row => (
          <span className="feature-decision">
            {onOpenDecision === undefined ? (
              <code>{label(row.decision)}</code>
            ) : (
              <button
                type="button"
                className="link-button"
                onClick={() => onOpenDecision(row.decision.number)}
              >
                <code>{label(row.decision)}</code>
              </button>
            )}{' '}
            {row.decision.title}
          </span>
        ),
        hideable: false,
        sortable: false,
      },
      {
        id: 'role',
        header: 'Role',
        value: row => row.role,
        sortable: false,
        width: 90,
      },
      {
        id: 'status',
        header: 'Status',
        value: row => statusText(row.decision),
        cell: row => <DecisionStatus status={statusText(row.decision)} />,
        sortable: false,
        width: 130,
      },
      {
        id: 'links',
        header: 'Links',
        value: row => row.state,
        cell: row => <StateBadge state={row.state} />,
        sortable: false,
        width: 130,
      },
      {
        id: 'cited',
        header: 'Cited by',
        value: row => row.citingFiles,
        align: 'end',
        sortable: false,
        width: 90,
      },
    ],
    [label, onOpenDecision]
  )
  return (
    <DataTable
      label="Decisions of the feature"
      stack
      rows={rows}
      columns={columns}
      rowId={row => String(row.decision.number)}
    />
  )
}

/** The files of the paths of a feature, and those that no decision cites. */
function PathsCard({ feature }: { feature: Feature }) {
  const [shown, setShown] = useState(false)
  const files = feature.pathFiles
  // A proposal lists no file: its paths name them all.
  const listed = files?.uncitedFiles ?? []
  const paths = feature.paths ?? []
  return (
    <Card
      title="Paths"
      description={feature.source === 'proposed' ? 'Proposed' : undefined}
    >
      {paths.length === 0 ? (
        <p className="hint">The glossary gives no path for this feature.</p>
      ) : (
        <>
          <ul className="feature-paths">
            {paths.map((path, index) => {
              const matched = files?.paths[index]?.files
              return (
                <li key={path}>
                  <code>{path}</code>
                  {matched !== undefined && (
                    <span className={matched === 0 ? 'hint' : 'muted'}>
                      {matched === 0 ? 'no file' : count(matched, 'file')}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
          {files !== undefined && files.cited + files.uncited > 0 && (
            <>
              <dl className="facts feature-path-counts">
                <dt>Cited by a decision of the feature</dt>
                <dd>{files.cited}</dd>
                <dt>Cited by none</dt>
                <dd>{files.uncited}</dd>
              </dl>
              {listed.length > 0 && (
                <button
                  type="button"
                  className="link-button"
                  aria-expanded={shown}
                  onClick={() => setShown(!shown)}
                >
                  {shown
                    ? 'Hide the files'
                    : `Show the ${count(files.uncited, 'file')}`}
                </button>
              )}
              {shown && (
                <>
                  <ul className="feature-uncited">
                    {listed.map(file => (
                      <li key={file}>
                        <code>{file}</code>
                      </li>
                    ))}
                  </ul>
                  {files.uncited > listed.length && (
                    <p className="hint">
                      The report lists the first {listed.length} of{' '}
                      {files.uncited} files.
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </Card>
  )
}
