import { useEffect, useId, useMemo, useRef, useState } from 'react'
import logoUrl from '@compadr/tokens/logo-light.svg'
import type { DriftReport } from '@compadr/format'
import {
  DEFAULT_VIEW,
  navCounts,
  navigation,
  viewLabel,
  type NavCount,
  type ViewId,
} from './navigation.ts'
import { decisionLabel, decisionLabelIn } from './drift/signals.ts'
import { openedFeature } from './features/feature-page.ts'
import { placeAddress, readPlace, type Place } from './place.ts'
import { localView, NAV_LINKS, portalView } from './views.ts'
import {
  OPTIONAL_VIEWS,
  ServedViewsContext,
  servedView,
} from './served-views.ts'
import { AssistMissingContext, HintsContext } from './hints.tsx'
import {
  draftingCalling,
  plainCalling,
  type DraftDecisionSource,
  type PlainSource,
} from './assist.ts'
import { count, shortCommit } from './format.ts'
import type { ReportSource, ReportSummary } from './reports.ts'
import type { ReviewSource } from './reviews.ts'
import {
  COMMAND_KINDS,
  draftActionsOf,
  type CapabilitySource,
  type CommandKind,
} from './capabilities.ts'
import type { DraftActionName, DraftSource, DraftState } from './drafts.ts'
import {
  DraftContext,
  repositoryDraftActions,
  type DraftContextValue,
} from './drafts/draft-context.tsx'
import { useAccount } from './account/account.ts'
import {
  EmptyState,
  LocalCommand,
  LocalCommandsContext,
  PageHeader,
  useLocalCommand,
} from './ui/index.ts'
import {
  viewContent,
  type Loadable,
  type OpenItems,
  type ViewContext,
} from './view-content.tsx'
import { withRetry } from './retry.ts'
import { withLocalOverview } from './local-overview.ts'
import { AccountSummary } from './account/AccountSummary.tsx'
import { LocalAndHostedView } from './about/LocalAndHostedView.tsx'
import {
  SIGNED_OUT_PATH,
  type Me,
  type PortalOverview,
  type PortalSource,
} from './portal.ts'

export interface AppProps {
  source: ReportSource
  /** Where the Reviews view finds the branches that propose decisions. */
  reviews?: ReviewSource
  /** Where the actions of correction add their commit. */
  drafts?: DraftSource
  /** The overview of a portal, when the server is one. */
  portal?: PortalSource
  /** The versions in plain language, when the server asks the assist service. */
  plain?: PlainSource
  /** The drafting of records from the change of a branch. */
  drafting?: DraftDecisionSource
  /** What the person can do on the pages, as the server describes it. */
  capabilities?: CapabilitySource
}

const NOT_FOUND = 'Page not found'

// Without a review source, the Reviews view explains where to find them.
const NO_REVIEWS: ReviewSource = { list: () => Promise.resolve(null) }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Repository names, in the order of their first report. */
/** Moves the focus to the title of the page, or to the page without one. */
function focusPage(content: HTMLElement | null) {
  const title = content?.querySelector<HTMLElement>('h1[tabindex]')
  ;(title ?? content)?.focus()
}

function repositoryNames(reports: ReportSummary[]): string[] {
  return [...new Set(reports.map(report => report.repository.name))]
}

/** The place that the address of the page names. */
function addressPlace(): Place {
  return typeof window === 'undefined'
    ? {}
    : readPlace(window.location.pathname, window.location.search)
}

export function App({
  source,
  reviews = NO_REVIEWS,
  drafts,
  portal,
  plain,
  drafting,
  capabilities,
}: AppProps) {
  // Every kind of local command shows until the server says otherwise, and
  // on a server older than the capabilities.
  // The actions of correction follow the capabilities in the same way.
  const [commands, setCommands] = useState<ReadonlySet<CommandKind>>(
    () => new Set(COMMAND_KINDS)
  )
  const [acceptedActions, setAcceptedActions] =
    useState<ReadonlySet<DraftActionName>>()
  // The optional views wait for the first answer of the capabilities, which
  // names those that the server serves. Without a source of capabilities, or
  // when the server does not answer, every optional view shows.
  const [optionalViews, setOptionalViews] = useState<readonly string[]>()
  const [viewsRead, setViewsRead] = useState(capabilities === undefined)
  // The mentions of the hosted portal, unless the server hides them.
  const [hintsHidden, setHintsHidden] = useState(false)
  // Whether the server says it is the console on a workstation.
  const [localConsole, setLocalConsole] = useState(false)
  useEffect(() => {
    let active = true
    capabilities?.read().then(
      read => {
        if (!active) return
        setViewsRead(true)
        if (read === null) return
        setCommands(new Set(read.commands))
        setAcceptedActions(draftActionsOf(read))
        setOptionalViews(read.optionalViews)
        setHintsHidden(read.hints === false)
        setLocalConsole(read.mode === 'local')
      },
      () => {
        if (active) setViewsRead(true)
      }
    )
    return () => {
      active = false
    }
  }, [capabilities])
  // The button "Read in plain language" shows once the server says it can
  // ask the assist service.
  const [plainReady, setPlainReady] = useState(false)
  // The source that said it asks no assist service. A failed answer tells
  // nothing, so the mention of the hosted portal waits.
  const [plainMissing, setPlainMissing] = useState<PlainSource>()
  const assistMissing = plain === undefined || plainMissing === plain
  useEffect(() => {
    let active = true
    plain?.available().then(
      ready => {
        if (!active) return
        setPlainReady(ready)
        if (!ready) setPlainMissing(plain)
      },
      () => {}
    )
    return () => {
      active = false
    }
  }, [plain])
  // The branches without a record show their button once the server says it
  // drafts records.
  const [draftingReady, setDraftingReady] = useState(false)
  useEffect(() => {
    let active = true
    drafting?.available().then(
      ready => active && setDraftingReady(ready),
      () => {}
    )
    return () => {
      active = false
    }
  }, [drafting])
  const [list, setList] = useState<Loadable<ReportSummary[]>>({
    state: 'loading',
  })
  // The selection holds names only. A name missing from the list falls back
  // to the first repository and to its first report.
  // The address names the first place, such as /decisions/12.
  const [initialPlace] = useState(addressPlace)
  const [repositoryName, setRepositoryName] = useState(initialPlace.repository)
  const [reportId, setReportId] = useState(initialPlace.report)
  const [loaded, setLoaded] = useState<{
    id: string
    report: Loadable<DriftReport>
  }>()
  // Until a view is chosen, the console opens on its overview: the overview
  // of a portal, or the one that a local console computes from its reports.
  const [chosenView, setView] = useState(initialPlace.view)
  // An address that names no view shows a page of its own until a view is
  // chosen.
  const [unknownPath, setUnknownPath] = useState(initialPlace.unknown)
  const unknown = chosenView === undefined ? unknownPath : undefined
  const [overview, setOverview] = useState<PortalOverview | null>(null)
  // Whether the server said that it is not a portal: its overview then comes
  // from the reports that it serves. Undefined until the server answers.
  const [notPortal, setNotPortal] = useState<boolean>()
  const localOverview = useMemo(
    () =>
      portal !== undefined && notPortal === true
        ? withLocalOverview(portal, source)
        : undefined,
    [portal, notPortal, source]
  )
  const [me, setMe] = useState<Me | null>(null)
  const [signOutFailure, setSignOutFailure] = useState<string>()
  // The plan and the credits are read again each time the Account view
  // opens, so that a change of the cap or of the plan shows there.
  const [accountVersion, setAccountVersion] = useState(0)
  const account = useAccount(portal, me, accountVersion)
  // Each request to the assist service can spend credits: the counter of
  // the credits is read again once the request ends.
  const countedPlain = useMemo(
    () =>
      plain &&
      plainCalling(plain, () => setAccountVersion(version => version + 1)),
    [plain]
  )
  const countedDrafting = useMemo(
    () =>
      drafting &&
      draftingCalling(drafting, () =>
        setAccountVersion(version => version + 1)
      ),
    [drafting]
  )
  const view: ViewId =
    chosenView ?? (portal !== undefined ? 'overview' : DEFAULT_VIEW)
  // The decision open in the Decisions view, which the Files view can set.
  const [openDecision, setOpenDecision] = useState(initialPlace.decision)
  // The feature open in the Feature map, at its own address.
  const [openFeature, setOpenFeature] = useState(initialPlace.feature)
  const [openFile, setOpenFile] = useState(initialPlace.file)
  // The tab of the Drift view that a step of the Overview opens.
  const [openLevel, setOpenLevel] = useState<OpenItems['level']>()

  // Each change of place adds an entry to the history of the browser, so
  // that its back button returns to the previous screen of the console.
  const address = placeAddress(
    {
      view: chosenView,
      repository: repositoryName,
      report: reportId,
      decision: openDecision,
      feature: openFeature,
      file: openFile,
      unknown,
    },
    typeof window === 'undefined' ? '' : window.location.search
  )
  // The first address only changes to its own form, such as
  // /?view=integrations to /integrations, without a new entry.
  const placed = useRef(false)
  useEffect(() => {
    const { pathname, search, hash } = window.location
    const first = !placed.current
    placed.current = true
    if (address === `${pathname}${search}`) return
    if (first) window.history.replaceState(null, '', `${address}${hash}`)
    else window.history.pushState(null, '', `${address}${hash}`)
  }, [address])

  // The back and forward buttons bring back the place of their entry.
  useEffect(() => {
    function restore() {
      const place = addressPlace()
      if (place.view === 'account') setAccountVersion(version => version + 1)
      setView(place.view)
      setUnknownPath(place.unknown)
      setRepositoryName(place.repository)
      setReportId(place.report)
      setOpenDecision(place.decision)
      setOpenFeature(place.feature)
      setOpenFile(place.file)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  const repositoryLabel = useId()
  const menuId = useId()
  const contentId = useId()
  // On a narrow screen the navigation stays folded until the person opens it.
  const [menuOpen, setMenuOpen] = useState(false)
  const refLabel = useId()
  // A change of the draft adds its report to the list, and changes that
  // report when it is on screen.
  const [listVersion, setListVersion] = useState(0)
  const [reportVersion, setReportVersion] = useState(0)
  // The draft that the actions fill, by name: the default of the server
  // until the person picks another one.
  const [draftName, setDraftName] = useState<string>()
  const [draftState, setDraftState] = useState<{
    id: string
    name: string | undefined
    value: DraftState | null
  }>()

  useEffect(() => {
    let active = true
    source.list().then(
      reports => active && setList({ state: 'ready', value: reports }),
      (error: unknown) =>
        active && setList({ state: 'error', message: errorMessage(error) })
    )
    return () => {
      active = false
    }
  }, [source, listVersion])

  useEffect(() => {
    if (portal === undefined) return
    let active = true
    // A server that is not a portal answers null. A failure is tried again,
    // then leaves the last overview on screen.
    withRetry(
      () => portal.overview(),
      () => active
    ).then(
      value => {
        if (!active) return
        setOverview(value)
        setNotPortal(value === null)
      },
      () => active && setNotPortal(false)
    )
    return () => {
      active = false
    }
  }, [portal, listVersion])

  useEffect(() => {
    if (portal === undefined) return
    let active = true
    withRetry(
      () => portal.me(),
      () => active
    ).then(
      value => active && setMe(value),
      () => {}
    )
    return () => {
      active = false
    }
  }, [portal])

  function signOut() {
    if (portal === undefined) return
    setSignOutFailure(undefined)
    portal.signOut().then(
      // The page of the console leaves the history: its back button would
      // otherwise start a new sign-in.
      () => window.location.replace(SIGNED_OUT_PATH),
      (error: unknown) => setSignOutFailure(errorMessage(error))
    )
  }

  const reports = list.state === 'ready' ? list.value : []
  const repositories = repositoryNames(reports)
  const repository = repositories.includes(repositoryName ?? '')
    ? repositoryName
    : repositories[0]
  const refs = reports.filter(report => report.repository.name === repository)
  // The Overview covers every repository: with more than one, the header
  // names none of them and offers no reference.
  const everyRepository =
    view === 'overview' && unknown === undefined && repositories.length > 1
  const selectedId = (refs.find(report => report.id === reportId) ?? refs[0])
    ?.id

  useEffect(() => {
    if (selectedId === undefined) return
    const id = selectedId
    let active = true
    source.get(id).then(
      report =>
        active && setLoaded({ id, report: { state: 'ready', value: report } }),
      (error: unknown) =>
        active &&
        setLoaded({
          id,
          report: { state: 'error', message: errorMessage(error) },
        })
    )
    return () => {
      active = false
    }
  }, [source, selectedId, reportVersion])

  useEffect(() => {
    if (selectedId === undefined || drafts === undefined) return
    const id = selectedId
    let active = true
    const name = draftName
    // A server without drafts, or a failed read, shows the commands instead.
    drafts.get(id, name).then(
      value => active && setDraftState({ id, name, value }),
      () => active && setDraftState({ id, name, value: null })
    )
    return () => {
      active = false
    }
  }, [drafts, selectedId, draftName])

  // The React compiler memoizes the value.
  const changed = (id: string) => (state: DraftState) => {
    // A change to another repository leaves the draft on screen as it is.
    if (id === selectedId) setDraftState({ id, name: draftName, value: state })
    setListVersion(version => version + 1)
    if (id === state.reportId) setReportVersion(version => version + 1)
    return state
  }
  const unavailable = () =>
    Promise.reject(new Error('The console keeps no draft'))
  const draftContext: DraftContextValue = {
    draft:
      drafts === undefined
        ? null
        : draftState !== undefined &&
            draftState.id === selectedId &&
            draftState.name === draftName
          ? draftState.value
          : undefined,
    check: request =>
      drafts === undefined || selectedId === undefined
        ? unavailable()
        : drafts
            .check(selectedId, { ...request, draft: draftName })
            .then(changed(selectedId)),
    anchor: request =>
      drafts === undefined || selectedId === undefined
        ? unavailable()
        : drafts
            .anchor(selectedId, { ...request, draft: draftName })
            .then(changed(selectedId)),
    accept: request =>
      drafts === undefined || selectedId === undefined
        ? unavailable()
        : drafts
            .accept(selectedId, { ...request, draft: draftName })
            .then(changed(selectedId)),
    validateRules: request =>
      drafts === undefined || selectedId === undefined
        ? unavailable()
        : drafts
            .validateRules(selectedId, { ...request, draft: draftName })
            .then(changed(selectedId)),
    feature: request =>
      drafts === undefined || selectedId === undefined
        ? unavailable()
        : drafts
            .feature(selectedId, { ...request, draft: draftName })
            .then(changed(selectedId)),
    ...repositoryDraftActions(drafts, draftName, changed, acceptedActions),
    showReport: id => {
      setReportId(id)
      setOpenDecision(undefined)
      setOpenFeature(undefined)
      setOpenFile(undefined)
    },
    selectDraft: setDraftName,
  }

  const report: Loadable<DriftReport> | undefined =
    selectedId === undefined
      ? undefined
      : loaded?.id === selectedId
        ? loaded.report
        : { state: 'loading' }
  // The page of a decision gives its own title: the decision it shows.
  const decisionOpen =
    unknown === undefined &&
    view === 'decisions' &&
    openDecision !== undefined &&
    report?.state === 'ready' &&
    report.value.decisions.some(d => d.number === openDecision)
  // The page of a feature gives its own title too: the label of the feature.
  const featureOpen =
    unknown === undefined && view === 'feature-map' && report?.state === 'ready'
      ? openedFeature(report.value, openFeature)
      : undefined

  // A decision stays open only while its view and its report stay on screen.
  function selectRepository(name: string) {
    setRepositoryName(name)
    setDraftName(undefined)
    setReportId(undefined)
    setOpenDecision(undefined)
    setOpenFeature(undefined)
    setOpenFile(undefined)
  }

  /**
   * Follows the choice of the repository list. "All repositories" opens the
   * Overview. A repository chosen on the Overview of several repositories
   * opens its Drift view, as its card does.
   */
  function chooseRepository(name: string) {
    // The list keeps the focus: a person who goes through its values with
    // the keyboard changes the page without leaving the list.
    if (name === '') {
      showView('overview')
      return
    }
    selectRepository(name)
    if (everyRepository) showView('drift')
  }

  /** Shows the report of a repository, by its identifier. */
  function openReport(id: string) {
    const name = reports.find(r => r.id === id)?.repository.name
    if (name !== undefined) setRepositoryName(name)
    setReportId(id)
    setOpenFile(undefined)
  }

  // A person who chooses a view moves to its page: the focus follows, so
  // that the keyboard and a screen reader start at the title of the page.
  const content = useRef<HTMLElement>(null)
  const [pageChosen, setPageChosen] = useState(0)
  useEffect(() => {
    if (pageChosen === 0) return
    focusPage(content.current)
  }, [pageChosen])

  /** Opens a view that a person chose, and moves the focus to its page. */
  function selectView(id: ViewId) {
    setPageChosen(chosen => chosen + 1)
    showView(id)
  }

  /** Shows a view and leaves the focus where it is. */
  function showView(id: ViewId) {
    if (id === 'account') setAccountVersion(version => version + 1)
    setView(id)
    setOpenDecision(undefined)
    setOpenFeature(undefined)
    setOpenFile(undefined)
    setMenuOpen(false)
    setOpenLevel(undefined)
  }

  function go(id: ViewId, items: OpenItems = {}) {
    if ('decision' in items) setOpenDecision(items.decision)
    if ('feature' in items) setOpenFeature(items.feature)
    if ('file' in items) setOpenFile(items.file)
    setOpenLevel(items.level)
    setView(id)
  }

  // Whether the server is a portal: a person signed in, or a server that
  // served the overview of a portal. Until the server answers, the views of
  // the portal wait. Any other answer, a failure included, leaves the
  // console local.
  const hosting: 'portal' | 'local' | 'pending' =
    me !== null || overview !== null
      ? 'portal'
      : portal !== undefined && notPortal === undefined
        ? 'pending'
        : 'local'
  // A portal refuses the address of a view of the local console as it
  // refuses an address that names no page, and offers its overview. A
  // server refuses the address of a view that it does not serve the same way.
  // Until the capabilities answer, the optional views stay out, and the
  // address of one waits rather than shows "Page not found".
  const shownViews = viewsRead ? optionalViews : []
  const draftOnScreen = draftContext.draft
  const counts = navCounts(
    report?.state === 'ready' ? report.value : undefined,
    draftOnScreen ? draftOnScreen.commits.length : undefined
  )
  const served = (id: ViewId) => servedView(id, shownViews)
  const waiting = !viewsRead && OPTIONAL_VIEWS.includes(view)
  const refused =
    unknown ??
    ((hosting === 'portal' && localView(view)) || (viewsRead && !served(view))
      ? `/${view}`
      : undefined)
  const fallback: ViewId = unknown === undefined ? 'overview' : view

  const context: ViewContext = {
    source,
    reviews,
    plain: plainReady ? countedPlain : undefined,
    drafting: draftingReady ? countedDrafting : undefined,
    portal,
    overview,
    localOverview,
    localConsole,
    overviewPending: portal !== undefined && notPortal === undefined,
    me,
    account,
    signOut,
    signOutFailure,
    selectedId,
    report,
    open: {
      decision: openDecision,
      feature: openFeature,
      file: openFile,
      level: openLevel,
    },
    selectDecision: setOpenDecision,
    selectFeature: setOpenFeature,
    go,
    select: selectView,
    openReport,
    refreshAccount: () => setAccountVersion(version => version + 1),
  }

  return (
    <LocalCommandsContext.Provider value={commands}>
      <DraftContext.Provider value={draftContext}>
        <div className="shell">
          {/* The first stop of the keyboard leads past the menu. */}
          <a
            className="skip-link"
            href={`#${contentId}`}
            onClick={event => {
              // The address of the console names its view: it keeps no anchor.
              event.preventDefault()
              content.current?.focus()
            }}
          >
            Skip to the content
          </a>
          <aside className="sidebar">
            <div className="sidebar-head">
              <img className="sidebar-logo" src={logoUrl} alt="Compadr" />
              {/* On a narrow screen the navigation folds under this button. */}
              <button
                type="button"
                className="sidebar-toggle"
                aria-expanded={menuOpen}
                aria-controls={menuId}
                onClick={() => setMenuOpen(open => !open)}
              >
                {menuOpen ? 'Close the menu' : 'Menu'}
              </button>
            </div>
            <div
              id={menuId}
              className="sidebar-body"
              data-open={menuOpen || undefined}
            >
              <label className="visually-hidden" htmlFor={repositoryLabel}>
                Repository
              </label>
              <select
                id={repositoryLabel}
                className="select repository-select"
                value={everyRepository ? '' : (repository ?? '')}
                disabled={repositories.length === 0}
                onChange={event => chooseRepository(event.target.value)}
              >
                {repositories.length > 1 && (
                  <option value="">All repositories</option>
                )}
                {repositories.map(name => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <nav aria-label="Main">
                {navigation(hosting === 'portal', served).map(
                  ({ group, titled, views }) => (
                    <div key={group} className="nav-group">
                      <h2
                        className={
                          titled ? 'nav-group-title' : 'visually-hidden'
                        }
                      >
                        {group}
                      </h2>
                      <ul>
                        {views.map(item => (
                          <li key={item.id}>
                            <button
                              type="button"
                              className="nav-item"
                              aria-current={
                                refused === undefined && item.id === view
                                  ? 'page'
                                  : undefined
                              }
                              aria-describedby={
                                counts[item.id] === undefined
                                  ? undefined
                                  : `${menuId}-count-${item.id}`
                              }
                              onClick={() => selectView(item.id)}
                            >
                              <span>{item.label}</span>
                              <NavCountPill count={counts[item.id]} />
                            </button>
                            <NavCountLabel
                              id={`${menuId}-count-${item.id}`}
                              count={counts[item.id]}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                )}
              </nav>
              <ul className="sidebar-links">
                {NAV_LINKS.map(link => (
                  <li key={link.href}>
                    <a
                      className="nav-item nav-link"
                      href={link.href}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {link.label}
                      <span aria-hidden="true"> ↗</span>
                      <span className="visually-hidden">
                        {' '}
                        (opens in a new tab)
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
              {me && (
                <AccountSummary
                  me={me}
                  account={account}
                  current={view === 'account'}
                  onOpen={() => selectView('account')}
                />
              )}
              {hosting === 'local' && (
                <div className="sidebar-account">
                  <button
                    type="button"
                    className="account-card local-console"
                    aria-current={
                      unknown === undefined && view === 'local-and-hosted'
                        ? 'page'
                        : undefined
                    }
                    onClick={() => selectView('local-and-hosted')}
                  >
                    <span className="account-who">
                      <span className="account-name">Local console</span>
                      <span className="account-role">Local and hosted</span>
                    </span>
                  </button>
                </div>
              )}
            </div>
          </aside>
          <div className="main">
            <header className="topbar">
              <p className="breadcrumb">
                {repository && !everyRepository && (
                  <span className="breadcrumb-repository">
                    <span>{repository}</span>
                    <span aria-hidden="true">/</span>
                  </span>
                )}
                {featureOpen !== undefined ? (
                  <>
                    <button
                      type="button"
                      className="link-button breadcrumb-link"
                      onClick={() => setOpenFeature(undefined)}
                    >
                      {viewLabel(view)}
                    </button>
                    <span aria-hidden="true">/</span>
                    <span className="breadcrumb-current" aria-current="page">
                      {featureOpen.label}
                    </span>
                  </>
                ) : decisionOpen ? (
                  <>
                    <button
                      type="button"
                      className="link-button breadcrumb-link"
                      onClick={() => setOpenDecision(undefined)}
                    >
                      {viewLabel(view)}
                    </button>
                    <span aria-hidden="true">/</span>
                    <span className="breadcrumb-current" aria-current="page">
                      {report?.state === 'ready'
                        ? decisionLabelIn(report.value.decisions)(openDecision)
                        : decisionLabel(openDecision)}
                    </span>
                  </>
                ) : (
                  <span className="breadcrumb-current">
                    {refused === undefined ? viewLabel(view) : NOT_FOUND}
                  </span>
                )}
              </p>
              <label
                className="visually-hidden"
                htmlFor={refLabel}
                hidden={everyRepository}
              >
                Git reference
              </label>
              <select
                hidden={everyRepository}
                id={refLabel}
                className="select ref-select"
                value={selectedId ?? ''}
                disabled={refs.length === 0}
                onChange={event => {
                  setReportId(event.target.value)
                  setOpenDecision(undefined)
                  setOpenFeature(undefined)
                  setOpenFile(undefined)
                }}
              >
                {refs.map(candidate => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.repository.ref} ·{' '}
                    {shortCommit(candidate.repository.commit)}
                  </option>
                ))}
              </select>
            </header>
            <main
              id={contentId}
              ref={content}
              className="content"
              tabIndex={-1}
            >
              {!decisionOpen && featureOpen === undefined && (
                <PageHeader
                  title={refused === undefined ? viewLabel(view) : NOT_FOUND}
                />
              )}
              {refused !== undefined ? (
                <div className="content-note" role="alert">
                  <p>
                    The address <code>{refused}</code> names no page of the
                    console.
                  </p>
                  <p>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => selectView(fallback)}
                    >
                      Open {viewLabel(fallback)}
                    </button>
                  </p>
                </div>
              ) : waiting ? (
                <p className="content-note" role="status">
                  Loading the console…
                </p>
              ) : portalView(view) && hosting !== 'portal' ? (
                hosting === 'local' ? (
                  <LocalAndHostedView portalPage />
                ) : (
                  <p className="content-note" role="status">
                    Loading the console…
                  </p>
                )
              ) : (
                <ServedViewsContext.Provider value={shownViews}>
                  <HintsContext.Provider
                    value={
                      hosting === 'local' && viewsRead && !hintsHidden
                        ? () => selectView('local-and-hosted')
                        : null
                    }
                  >
                    <AssistMissingContext.Provider value={assistMissing}>
                      {viewContent(view, context) ?? (
                        <Status list={list} report={report} />
                      )}
                    </AssistMissingContext.Provider>
                  </HintsContext.Provider>
                </ServedViewsContext.Provider>
              )}
            </main>
          </div>
        </div>
      </DraftContext.Provider>
    </LocalCommandsContext.Provider>
  )
}

function Status({
  list,
  report,
}: {
  list: Loadable<ReportSummary[]>
  report: Loadable<DriftReport> | undefined
}) {
  const driftCommand = useLocalCommand('drift')
  if (list.state === 'loading') {
    return (
      <p className="content-note" role="status">
        Loading the reports… The first computation of a repository can take a
        few minutes.
      </p>
    )
  }
  if (list.state === 'error') {
    return (
      <p className="content-note" role="alert">
        The list of reports cannot be loaded: {list.message}
      </p>
    )
  }
  if (!report) {
    return (
      <EmptyState title="No drift report yet">
        <LocalCommand
          kind="drift"
          command={
            <>
              compadr drift &lt;repository&gt; --out
              &lt;folder&gt;/&lt;name&gt;.json
            </>
          }
        >
          <p>Write one with the command line:</p>
        </LocalCommand>
        {driftCommand && (
          <p>
            Then start the console with <code>COMPADR_REPORTS_DIR</code> set to
            that folder.
          </p>
        )}
      </EmptyState>
    )
  }
  if (report.state === 'loading') {
    return (
      <p className="content-note" role="status">
        Loading the report… The first computation of a repository can take a few
        minutes.
      </p>
    )
  }
  if (report.state === 'error') {
    return (
      <p className="content-note" role="alert">
        The report cannot be loaded: {report.message}
      </p>
    )
  }
  const { decisions, signals, repository } = report.value
  return (
    <p className="content-note">
      {repository.name} at {repository.ref}, commit{' '}
      {shortCommit(repository.commit)}: {count(decisions.length, 'decision')},{' '}
      {count(signals.length, 'signal')}. This view will be available in a later
      version.
    </p>
  )
}

/** The count next to an entry of the sidebar, if any. */
function NavCountPill({ count }: { count: NavCount | undefined }) {
  if (count === undefined) return null
  return (
    <span
      className={count.broken ? 'nav-count nav-count-broken' : 'nav-count'}
      aria-hidden="true"
    >
      {count.value}
    </span>
  )
}

/** What the count of an entry says, as the description of the entry. */
function NavCountLabel({
  id,
  count,
}: {
  id: string
  count: NavCount | undefined
}) {
  if (count === undefined) return null
  return (
    <span id={id} hidden>
      {count.value} {count.label}
    </span>
  )
}
