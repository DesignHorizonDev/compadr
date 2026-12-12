// The content of each view of VIEWS. Each entry names the data that the view
// needs, and renders the view from it. Without that data, or without an
// entry, the console shows the state of the reports instead.
import type { ReactNode } from 'react'
import type { DriftReport } from '@compadr/format'
import type { AccountState } from './account/account.ts'
import { AccountView } from './account/AccountView.tsx'
import { LinksView } from './anchor/LinksView.tsx'
import type { DraftDecisionSource, PlainSource } from './assist.ts'
import type { CreditsManager } from './assist-confirm.tsx'
import { LocalConsoleContext } from './local-console.ts'
import { DecisionsView } from './decisions/DecisionsView.tsx'
import { DocumentsView } from './documents/DocumentsView.tsx'
import { DraftView } from './drafts/DraftView.tsx'
import { LocalAndHostedView } from './about/LocalAndHostedView.tsx'
import { DriftView, type DriftScope } from './drift/DriftView.tsx'
import type { DriftLevel } from './drift/signals.ts'
import { FeaturesView } from './features/FeaturesView.tsx'
import { openedFeature } from './features/feature-page.ts'
import { placeAddress, readPlace, type FeaturePlace } from './place.ts'
import { FilesView } from './files/FilesView.tsx'
import { CiTokensPanel } from './integrations/CiTokensPanel.tsx'
import { GitHubAppPanel } from './integrations/GitHubAppPanel.tsx'
import { LoadOverview } from './LoadOverview.tsx'
import { OverviewView } from './overview/OverviewView.tsx'
import { PeopleView } from './people/PeopleView.tsx'
import type { Me, PortalOverview, PortalSource } from './portal.ts'
import type { ReportSource } from './reports.ts'
import { ReviewsView } from './review/ReviewsView.tsx'
import type { ReviewSource } from './reviews.ts'
import { UsageView } from './usage/UsageView.tsx'
import type { ViewId } from './views.ts'
import { CoverageView } from './zones/CoverageView.tsx'

export type Loadable<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

/** The item that a view shows open, as its address names it. */
export interface OpenItems {
  decision?: number
  feature?: FeaturePlace
  file?: string
  /**
   * The tab of the Drift view that a step names, for the report of that
   * step. Another report opens on its broken signals.
   */
  level?: { reportId: string; level: DriftLevel }
}

/** The decisions of the feature that the Drift view shows alone, if any. */
function driftScope(
  report: DriftReport,
  place: FeaturePlace | undefined
): DriftScope | undefined {
  const feature = openedFeature(report, place)
  return feature && { label: feature.label, decisions: feature.decisions }
}

/**
 * Who manages the AI credits: on a portal, the administrator who reads the
 * page, or an administrator. Nobody on a console without a portal.
 */
function creditsManager(c: ViewContext): CreditsManager | undefined {
  if (!c.portal || !c.me) return undefined
  if (c.me.role !== 'admin') return 'administrator'
  const here =
    typeof window === 'undefined'
      ? { pathname: '/', search: '' }
      : window.location
  return {
    href: placeAddress(
      { ...readPlace(here.pathname, here.search), view: 'usage' },
      here.search
    ),
    manage: () => c.select('usage'),
  }
}

/** What the views read from the console, and how they move to another view. */
export interface ViewContext {
  source: ReportSource
  reviews: ReviewSource
  /** The versions in plain language, once the server says it asks for them. */
  plain: PlainSource | undefined
  /** The drafting of records, once the server says it drafts them. */
  drafting: DraftDecisionSource | undefined
  portal: PortalSource | undefined
  overview: PortalOverview | null
  /**
   * A console without portal: the source of the portal, with the overview
   * read from the reports that the console serves.
   */
  localOverview: PortalSource | undefined
  /** Whether the server says it is the console on a workstation. */
  localConsole: boolean
  /** Whether the server has not yet said if it is a portal. */
  overviewPending: boolean
  me: Me | null
  account: AccountState
  signOut: () => void
  signOutFailure: string | undefined
  /** The report chosen in the top bar, and its state. */
  selectedId: string | undefined
  report: Loadable<DriftReport> | undefined
  open: OpenItems
  selectDecision: (decision: number | undefined) => void
  selectFeature: (feature: FeaturePlace | undefined) => void
  /**
   * Shows a view. The items that `items` names change, and the others stay,
   * so that a decision opened from the Files view keeps its file.
   */
  go: (view: ViewId, items?: OpenItems) => void
  /** Shows a view from the sidebar, without an open item. */
  select: (view: ViewId) => void
  /** Shows the report of a repository, by its identifier. */
  openReport: (id: string) => void
  /** Reads the plan and the credits again. */
  refreshAccount: () => void
}

// The data that a view needs, read from the context. Undefined when the
// console does not have it yet, or never has it, as a console without portal.
const NEEDS = {
  none: () => ({}),
  'report-id': (c: ViewContext) =>
    c.selectedId === undefined ? undefined : { reportId: c.selectedId },
  report: (c: ViewContext) =>
    c.report?.state === 'ready'
      ? { report: c.report.value, reportId: c.selectedId }
      : undefined,
  overview: (
    c: ViewContext
  ):
    | { portal: PortalSource | undefined; overview: PortalOverview | null }
    | undefined =>
    c.portal && c.overview
      ? { portal: c.portal, overview: c.overview }
      : c.localOverview
        ? { portal: c.localOverview, overview: null }
        : c.overviewPending
          ? { portal: undefined, overview: null }
          : undefined,
  member: (c: ViewContext) =>
    c.portal && c.me ? { portal: c.portal, me: c.me } : undefined,
  admin: (c: ViewContext) =>
    c.portal && c.me?.role === 'admin' ? { portal: c.portal } : undefined,
}

export type ViewNeed = keyof typeof NEEDS

type NeedData<N extends ViewNeed> = NonNullable<ReturnType<(typeof NEEDS)[N]>>

interface ViewContent<N extends ViewNeed> {
  needs: N
  render: (context: ViewContext, data: NeedData<N>) => ReactNode
}

function content<N extends ViewNeed>(
  needs: N,
  render: ViewContent<N>['render']
): ViewContent<N> {
  return { needs, render }
}

/** The content of the views. A view without an entry has no page yet. */
export const VIEW_CONTENT: { [Id in ViewId]?: ViewContent<ViewNeed> } = {
  overview: content('overview', (c, { portal, overview }) => {
    // Until the server says whether it is a portal, the view waits.
    if (portal === undefined) {
      return <p className="muted">Loading the overview…</p>
    }
    const view = (value: PortalOverview) => (
      <OverviewView
        overview={value}
        portal={portal}
        reports={c.source}
        onOpenRepository={id => {
          c.openReport(id)
          c.go('drift', { decision: undefined })
        }}
        onOpenDecision={(id, number) => {
          c.openReport(id)
          c.go('decisions', { decision: number })
        }}
        onOpenStep={(id, action) => {
          c.openReport(id)
          c.go(action.view, {
            decision: action.decision,
            level:
              action.level === undefined
                ? undefined
                : { reportId: id, level: action.level },
          })
        }}
      />
    )
    // A console without portal reads its overview when the view opens.
    return overview ? (
      view(overview)
    ) : (
      <LoadOverview portal={portal}>{view}</LoadOverview>
    )
  }),
  account: content('member', (c, { portal, me }) => (
    <AccountView
      portal={portal}
      me={me}
      account={c.account}
      onOpenUsage={() => c.select('usage')}
      onOpenPeople={() => c.select('people')}
      onSignOut={c.signOut}
      signOutFailure={c.signOutFailure}
    />
  )),
  usage: content('admin', (c, { portal }) => (
    <UsageView
      portal={portal}
      // The sidebar counts the credits against the new cap.
      onChange={c.refreshAccount}
    />
  )),
  integrations: content('admin', (_c, { portal }) => (
    <div className="ui-cards">
      <GitHubAppPanel portal={portal} />
      <CiTokensPanel portal={portal} />
    </div>
  )),
  people: content('member', (_c, { portal, me }) => (
    <PeopleView portal={portal} me={me} />
  )),
  drift: content('report', (c, { report, reportId }) => (
    <DriftView
      // A proposal and a declared feature can share an identifier.
      key={`${reportId}:${c.open.feature?.proposed ? 'proposed/' : ''}${c.open.feature?.id}`}
      report={report}
      scope={driftScope(report, c.open.feature)}
      onShowAll={() => c.go('drift', { feature: undefined })}
      initialLevel={
        c.open.level?.reportId === reportId ? c.open.level?.level : undefined
      }
      onOpenDecision={number =>
        c.go('decisions', { decision: number, feature: undefined })
      }
      findingsOf={
        c.source.findings === undefined || reportId === undefined
          ? undefined
          : { source: c.source, id: reportId }
      }
    />
  )),
  'links-to-repair': content('report', (_c, { report, reportId }) => (
    <LinksView key={reportId} report={report} />
  )),
  'feature-map': content('report', (c, { report, reportId }) => (
    <FeaturesView
      key={reportId}
      report={report}
      open={c.open.feature}
      onOpen={c.selectFeature}
      onOpenDecision={number => c.go('decisions', { decision: number })}
      // The Drift view then shows the signals of this feature alone.
      onOpenDrift={level =>
        reportId === undefined
          ? c.go('drift')
          : c.go('drift', {
              level: { reportId, level },
              feature: c.open.feature,
            })
      }
      onFirstRecord={() => c.go('overview', { feature: undefined })}
      draftReports={c.source}
      onOpenDraft={() => c.select('draft')}
      pullRequests={
        reportId === undefined
          ? undefined
          : { reviews: c.reviews, baseReportId: reportId }
      }
      onOpenReviews={() => c.select('reviews')}
      consolidationOf={
        c.source.consolidation === undefined || reportId === undefined
          ? undefined
          : { source: c.source, id: reportId }
      }
    />
  )),
  decisions: content('report', (c, { report, reportId }) => (
    <DecisionsView
      key={reportId}
      report={report}
      selected={c.open.decision}
      onSelect={c.selectDecision}
      onOpenDraft={() => c.select('draft')}
      reportId={reportId}
      recommendationOf={
        c.source.recommendation === undefined || reportId === undefined
          ? undefined
          : { source: c.source, id: reportId }
      }
      plainOf={
        c.plain === undefined || reportId === undefined
          ? undefined
          : {
              source: c.plain,
              id: reportId,
              credits: creditsManager(c),
              local: c.localConsole,
            }
      }
      fileOf={
        c.source.decisionFile === undefined || reportId === undefined
          ? undefined
          : { source: c.source, id: reportId }
      }
      searchOf={
        c.source.searchDecisions === undefined || reportId === undefined
          ? undefined
          : { source: c.source, id: reportId }
      }
      checkedAt={
        c.overview?.repositories.find(r => r.reportId === reportId)?.refreshedAt
      }
      draftReports={c.source}
    />
  )),
  documents: content('report', (c, { report, reportId }) => (
    <DocumentsView
      key={reportId}
      report={report}
      reportId={reportId}
      onOpenDecisions={() => c.select('decisions')}
      onOpenDraft={() => c.select('draft')}
    />
  )),
  reviews: content('report-id', (c, { reportId }) => (
    <ReviewsView
      key={reportId}
      reviews={c.reviews}
      reports={c.source}
      baseReportId={reportId}
      drafting={c.drafting}
      credits={creditsManager(c)}
      local={c.localConsole}
    />
  )),
  'local-and-hosted': content('none', () => <LocalAndHostedView />),
  draft: content('none', c => (
    <DraftView
      reportId={c.selectedId}
      portal={c.overview ? c.portal : undefined}
      me={c.me}
      onOpenDrift={() => c.select('drift')}
    />
  )),
  files: content('report', (c, { report, reportId }) => (
    <FilesView
      key={`${reportId}:${c.open.file ?? ''}`}
      report={report}
      initialPath={c.open.file}
      onOpenDecision={number => c.go('decisions', { decision: number })}
    />
  )),
  coverage: content('report', (c, { report, reportId }) => (
    <CoverageView
      key={reportId}
      report={report}
      onOpenDecision={number => c.go('decisions', { decision: number })}
      onOpenFile={path => c.go('files', { file: path })}
    />
  )),
}

/**
 * The content of a view, or undefined when the view has no page yet or
 * when the console does not have the data that the view needs.
 */
export function viewContent(
  view: ViewId,
  context: ViewContext
): ReactNode | undefined {
  const entry = VIEW_CONTENT[view]
  if (entry === undefined) return undefined
  const data = NEEDS[entry.needs](context)
  if (data === undefined) return undefined
  return (
    <LocalConsoleContext.Provider value={context.localConsole}>
      {entry.render(context, data)}
    </LocalConsoleContext.Provider>
  )
}
