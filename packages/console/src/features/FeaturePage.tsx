// The page of a feature: its decisions, its rules in force, the files of its
// paths and its facts, in cards. A proposal from the code explains its
// grouping.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Decision, DriftReport, Feature } from '@compadr/format'
import { FEATURE_GLOSSARY } from '@compadr/format'
import type { DriftLevel } from '../drift/signals.ts'
import { decisionLabelIn } from '../drift/signals.ts'
import { AddToDraftButton, useDraft } from '../drafts/draft-context.tsx'
import { count } from '../format.ts'
import type { ReportSource } from '../reports.ts'
import type { ReviewSource } from '../reviews.ts'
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
  featureLinkDetail,
  featureLinks,
  featureOrigin,
  featurePulls,
  type FeatureDecisionRow,
} from './feature-page.ts'
import { RulesInForce, StateBadge } from './FeaturesView.tsx'
import { FeatureForm } from './FeatureForm.tsx'
import { AuditCard, type AuditPulls } from './AuditCard.tsx'
import { Markdown } from './markdown.tsx'

export interface FeaturePageProps {
  report: DriftReport
  feature: Feature
  consolidationOf?: { source: ReportSource; id: string }
  onOpenDecision: (number: number) => void
  onOpenDrift: (level: DriftLevel) => void
  onFirstRecord: () => void
  /** Where the page reads the report of the draft, when it keeps one. */
  draftReports?: Pick<ReportSource, 'get'>
  onOpenDraft?: () => void
  /** Where the audit reads the open pull requests, with the report they compare to. */
  pullRequests?: { reviews: ReviewSource; baseReportId: string }
  onOpenReviews?: () => void
}

/**
 * The open pull requests that change the code of a declared feature with
 * paths, read from the list of reviews once the page shows: undefined when
 * the page reads none, or when the server does not give them.
 */
export function useFeaturePulls(
  pullRequests: FeaturePageProps['pullRequests'],
  feature: Feature
): AuditPulls | undefined {
  const reviews = pullRequests?.reviews
  const baseReportId = pullRequests?.baseReportId
  const audited =
    feature.source === 'declared' && (feature.paths ?? []).length > 0
  const [pulls, setPulls] = useState<AuditPulls | undefined>(
    reviews === undefined ? undefined : { state: 'loading' }
  )
  useEffect(() => {
    if (reviews === undefined || baseReportId === undefined || !audited) return
    let current = true
    // The reviews of the repository of the page are enough.
    reviews
      .list(baseReportId)
      .then(list => {
        if (!current) return
        setPulls(
          list === null
            ? undefined
            : featurePulls(list, baseReportId, feature.id)
        )
      })
      .catch(() => {
        if (current) setPulls({ state: 'unread' })
      })
    return () => {
      current = false
    }
  }, [reviews, baseReportId, audited, feature.id])
  return pulls
}

/**
 * The features that the report of the draft declares, by identifier:
 * undefined until read.
 */
export function useDeclaredInDraft(
  reports: Pick<ReportSource, 'get'> | undefined
): ReadonlySet<string> | undefined {
  const { draft } = useDraft()
  const reportId = draft?.reportId ?? null
  const [read, setRead] = useState<{ reportId: string; ids: Set<string> }>()
  useEffect(() => {
    if (reports === undefined || reportId === null) return
    let active = true
    reports.get(reportId).then(
      report => {
        if (!active) return
        const ids = (report.features ?? [])
          .filter(feature => feature.source !== 'proposed')
          .map(feature => feature.id)
        setRead({ reportId, ids: new Set(ids) })
      },
      () => {}
    )
    return () => {
      active = false
    }
  }, [reports, reportId])
  // A reading of another report says nothing here.
  return read?.reportId === reportId ? read.ids : undefined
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
  const { actions } = useDraft()
  const [editing, setEditing] = useState(false)
  // Counts the requests for the paths: the form then focuses that field.
  const [pathsFocus, setPathsFocus] = useState(0)
  // The element that had the focus when the form opened. Once the form
  // closes, the focus goes back to it, or to "Edit the feature" when the
  // page no longer holds it: that button leaves the page while the form is
  // open.
  const opener = useRef<Element | null>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const closing = useRef(false)
  const open = () => {
    if (!editing) opener.current = document.activeElement
    setEditing(true)
  }
  const close = () => {
    closing.current = true
    setEditing(false)
  }
  useEffect(() => {
    if (editing || !closing.current) return
    closing.current = false
    const previous = opener.current
    opener.current = null
    if (
      previous instanceof HTMLElement &&
      previous.isConnected &&
      previous !== document.body
    ) {
      previous.focus()
    } else {
      editButton.current?.focus()
    }
  }, [editing])
  // Without a link to fix, the correction is the main action of the page.
  const links = featureLinks(report, feature)
  const quiet = links.broken === 0 && links.review === 0
  // Without paths, the audit asks for them: its button is the main action.
  const needsPaths = (feature.paths ?? []).length === 0
  return (
    <article className="feature-page" aria-label={feature.label}>
      <PageHeader
        title={feature.label}
        actions={
          !proposed &&
          actions.has('features') &&
          !editing && (
            <Button
              ref={editButton}
              variant={quiet && !needsPaths ? 'primary' : 'secondary'}
              onClick={() => {
                setPathsFocus(0)
                open()
              }}
            >
              Edit the feature
            </Button>
          )
        }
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
      {proposed && feature.decisions.length === 0 ? (
        <ProposedFeature {...props} />
      ) : (
        <FeatureCards
          {...props}
          form={
            editing && (
              <FeatureForm
                report={report}
                feature={feature}
                pathsFocus={pathsFocus}
                onClose={close}
              />
            )
          }
          onEditPaths={
            actions.has('features')
              ? () => {
                  setPathsFocus(pathsFocus + 1)
                  open()
                }
              : undefined
          }
        />
      )}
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
  form,
  onEditPaths,
  pullRequests,
  onOpenReviews,
}: FeaturePageProps & { form: ReactNode; onEditPaths?: () => void }) {
  const pulls = useFeaturePulls(pullRequests, feature)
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
        >
          <p>{featureLinkDetail(report, feature, level)}</p>
        </ActionBanner>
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
          <AuditCard
            feature={feature}
            pulls={pulls}
            onOpenReviews={onOpenReviews}
            onEditPaths={onEditPaths}
          />
        </div>
        <aside className="feature-aside" aria-label="About the feature">
          {form}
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

function ProposedFeature({
  report,
  feature,
  onFirstRecord,
  draftReports,
  onOpenDraft,
}: FeaturePageProps) {
  const basis = feature.basis
  const origin = featureOrigin(report, feature)
  const { draft, actions, feature: declare } = useDraft()
  // Once the draft declares the feature, the page offers the draft instead.
  const declared = useDeclaredInDraft(draftReports)?.has(feature.id) === true
  const glossary = `${report.repository.adrDir}/${FEATURE_GLOSSARY}`
  return (
    <>
      <ActionBanner
        tone="info"
        kicker="Proposed feature"
        actions={
          declared
            ? onOpenDraft && (
                <Button variant="primary" onClick={onOpenDraft}>
                  Open the draft
                </Button>
              )
            : actions.has('features') && (
                <AddToDraftButton
                  primary
                  label="Declare in the draft"
                  add={() =>
                    declare({
                      feature: feature.id,
                      label: feature.label,
                      description: feature.description ?? '',
                      paths: feature.paths ?? [],
                      main: null,
                    })
                  }
                />
              )
        }
        title={
          basis === undefined ? (
            <>Compadr proposes the feature {feature.label}</>
          ) : basis.path === '.' && basis.name === undefined ? (
            <>
              Compadr proposes the feature {feature.label} from the root of the
              repository
            </>
          ) : (
            <>
              Compadr proposes the feature {feature.label} from the {basis.kind}{' '}
              <code>
                {basis.kind === 'package'
                  ? (basis.name ?? basis.path)
                  : basis.path}
              </code>
            </>
          )
        }
        fine={
          <>
            <span className="ui-tag">Automatic</span>{' '}
            {basis === undefined
              ? 'Proposed from the relations between the records and the code files they cite.'
              : 'Proposed by a script from the packages and the zones of the code.'}
          </>
        }
      >
        <p>
          {declared ? (
            <>
              The draft <code>{draft?.name}</code> declares this feature in{' '}
              <code>{glossary}</code>. Nothing changes in the repository before
              a person publishes the draft.
            </>
          ) : actions.has('features') ? (
            <>
              The declaration adds the feature to <code>{glossary}</code> in the
              draft. Nothing changes in the repository before a person publishes
              the draft.
            </>
          ) : (
            'The repository does not declare this feature. Nothing changes in the repository until a person declares it.'
          )}
        </p>
      </ActionBanner>
      <div className="feature-columns">
        <div className="feature-main">
          {basis !== undefined && (
            <Card title="Why this grouping">
              <p>
                {basis.kind === 'package' ? (
                  <>
                    {basis.path === '.' ? (
                      'The root of the repository'
                    ) : (
                      <>
                        The package <code>{basis.path}</code>
                      </>
                    )}
                    {basis.name !== undefined && (
                      <>
                        {' '}
                        (name <code>{basis.name}</code>)
                      </>
                    )}{' '}
                    holds {count(basis.files, 'file')} of code.
                  </>
                ) : (
                  <>
                    The zone <code>{basis.path}</code> holds{' '}
                    {count(basis.files, 'file')} of code outside the packages.
                  </>
                )}
              </p>
              {/* A proposal from the code covers each file once: no other
                  proposal can share its files. */}
              <p>No other proposed feature shares these files.</p>
            </Card>
          )}
          <Card title="Decisions">
            <EmptyState
              title="No decision covers this feature yet"
              action={
                <Button onClick={onFirstRecord}>Write a first record</Button>
              }
            >
              A first record for {feature.label} gives the feature its main
              decision.
            </EmptyState>
          </Card>
        </div>
        <aside className="feature-aside" aria-label="About the feature">
          <PathsCard feature={feature} />
          <Card title="Facts">
            <dl className="facts">
              <dt>Address</dt>
              <dd>
                <code>/features/proposed/{feature.id}</code>
              </dd>
              <dt>Source</dt>
              <dd>
                {origin.kind === 'Relations'
                  ? 'Relations between the records'
                  : origin.kind}
              </dd>
              <dt>Repository</dt>
              <dd>
                {report.repository.name}
                {report.decisions.length === 0 && ' · no decision record'}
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
    // A feature holds few decisions: every column stays, without a menu.
    () => [
      {
        id: 'decision',
        hideable: false,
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
        sortable: false,
      },
      {
        id: 'role',
        hideable: false,
        header: 'Role',
        value: row => row.role,
        sortable: false,
        width: 90,
      },
      {
        id: 'status',
        hideable: false,
        header: 'Status',
        value: row => statusText(row.decision),
        cell: row => <DecisionStatus status={statusText(row.decision)} />,
        sortable: false,
        width: 130,
      },
      {
        id: 'links',
        hideable: false,
        header: 'Links',
        value: row => row.state,
        cell: row => <StateBadge state={row.state} />,
        sortable: false,
        width: 130,
      },
      {
        id: 'cited',
        hideable: false,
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
                    <span
                      className={matched === 0 ? 'feature-path-empty' : 'muted'}
                    >
                      {matched === 0 ? 'no file' : count(matched, 'file')}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
          {files !== undefined && files.cited + files.uncited > 0 && (
            <>
              <div className="feature-path-bar" aria-hidden="true">
                <span
                  className="feature-path-bar-cited"
                  style={{ flexGrow: files.cited }}
                />
                <span style={{ flexGrow: files.uncited }} />
              </div>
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
