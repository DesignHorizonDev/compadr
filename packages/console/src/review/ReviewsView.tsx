import { PortalHint } from '../hints.tsx'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { DriftReport } from '@compadr/format'
import {
  decisionLabelIn,
  formatDate,
  type DecisionName,
} from '../drift/signals.ts'
import { Markdown } from '../features/markdown.tsx'
import { count, shortCommit } from '../format.ts'
import type { ReportSource } from '../reports.ts'
import type { DraftDecisionSource, KeptDraft } from '../assist.ts'
import type {
  BranchChange,
  ProposedRecord,
  ReviewBase,
  ReviewLists,
  ReviewSource,
  ReviewSummary,
} from '../reviews.ts'
import { byLastCommit, groupChanges, isDependencyBranch } from './branches.ts'
import type { CreditsManager } from '../assist-confirm.tsx'
import { draftNoun, sentToAssist } from '../local-console.ts'
import { DraftDecisionCell } from './DraftDecisionCell.tsx'
import { openPullRequestCommand, reviewCommands } from './commands.ts'
import { reviewPage, type OverlapReason } from './overlaps.ts'
import { safeHref } from '../links.ts'
import { placeAddress, readPlace } from '../place.ts'
import {
  ActionBanner,
  DataTable,
  LocalCommand,
  useLocalCommand,
  type DataColumn,
} from '../ui/index.ts'
import './review.css'

type Loadable<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/**
 * The branches that propose decisions, and the review of one record. With
 * `drafting`, the branches that propose none follow, each with the button
 * that asks the assist service for a record.
 */
export function ReviewsView({
  reviews,
  reports,
  baseReportId,
  drafting,
  credits,
  local,
}: {
  reviews: ReviewSource
  reports: ReportSource
  /** The report the console shows: its repository's reviews are listed. */
  baseReportId: string
  /** The drafting of records, when the server offers it. */
  drafting?: DraftDecisionSource
  /** Who manages the AI credits, for the dialog of a draft. */
  credits?: CreditsManager
  /** Whether the server says it is the console on a workstation. */
  local?: boolean
}) {
  const [list, setList] = useState<Loadable<ReviewLists | null>>({
    state: 'loading',
  })
  const [open, setOpen] = useState<{ review: ReviewSummary; number: number }>()

  useEffect(() => {
    let active = true
    reviews.list().then(
      value => active && setList({ state: 'ready', value }),
      (error: unknown) =>
        active && setList({ state: 'error', message: message(error) })
    )
    return () => {
      active = false
    }
  }, [reviews])

  if (open) {
    return (
      <ReviewPageView
        review={open.review}
        number={open.number}
        reports={reports}
        onBack={() => setOpen(undefined)}
      />
    )
  }
  if (list.state === 'loading') {
    return <p className="content-note">Loading the proposed decisions…</p>
  }
  if (list.state === 'error') {
    return (
      <p className="content-note" role="alert">
        The reviews cannot be loaded: {list.message}
      </p>
    )
  }
  if (list.value === null) {
    return (
      <div className="content-note">
        <p>
          The reviews read the branches of the repository. Start the console on
          the repository to see them:
        </p>
        <pre className="code-block">compadr console &lt;repository&gt;</pre>
      </div>
    )
  }
  const mine = list.value.reviews.filter(r => r.baseReportId === baseReportId)
  const changes = list.value.changes.filter(
    c => c.baseReportId === baseReportId
  )
  const others =
    drafting === undefined || changes.length === 0 ? null : (
      <ChangesSection
        changes={changes}
        drafting={drafting}
        reports={reports}
        baseReportId={baseReportId}
        credits={credits}
        local={local}
      />
    )
  const behind = list.value.bases?.find(
    base => base.baseReportId === baseReportId && base.behind > 0
  )
  const unreadable = [...mine, ...changes].some(
    row => row.pullRequestUnreadable === true
  )
  // What the page says first about the reference and the pull requests.
  const behindNote = (
    <>
      {behind && <BehindNote base={behind} />}
      {unreadable && (
        <p className="content-note" role="status">
          The server could not read the pull requests of this repository. Each
          branch shows the pull request of the previous reading, if any.
        </p>
      )}
    </>
  )
  const onReference = (
    <ProposedOnReference reports={reports} baseReportId={baseReportId} />
  )
  if (mine.length === 0) {
    return (
      <>
        {behindNote}
        <p className="content-note">
          No branch adds or changes a decision with the status “proposed”.
        </p>
        <PortalHint>
          On a hosted portal, the GitHub App reads each push, and this page also
          lists the decisions that the pull requests of the team propose.
        </PortalHint>
        {onReference}
        {others}
      </>
    )
  }
  const bots = mine.filter(review => isDependencyBranch(review.branch))
  const people = mine.filter(review => !isDependencyBranch(review.branch))
  const openReview = (review: ReviewSummary, number: number) =>
    setOpen({ review, number })
  return (
    <>
      {behindNote}
      {onReference}
      {people.length > 0 && (
        <ProposedTable
          label="Proposed decisions"
          reviews={people}
          onOpen={openReview}
        />
      )}
      {bots.length > 0 && (
        <details className="branch-group">
          <summary>
            Dependency updates that change a record ({bots.length})
          </summary>
          <p className="hint">
            A dependency update tool opened these branches. A change of a record
            on such a branch usually comes from a reference that is behind the
            branch: the record changed on the remote after the last pull.
          </p>
          <ProposedTable
            label="Dependency updates that change a record"
            reviews={bots}
            onOpen={openReview}
          />
        </details>
      )}
      {others}
    </>
  )
}

/**
 * Says that the reference that the console reads is behind its remote
 * branch, as the repository holds it. The console runs nothing.
 */
function BehindNote({ base }: { base: ReviewBase }) {
  const commits = base.limited
    ? `more than ${base.behind.toLocaleString('en-US')} commits`
    : base.behind === 1
      ? '1 commit'
      : `${base.behind.toLocaleString('en-US')} commits`
  return (
    // A screen reader hears the banner when it appears after the list.
    <div role="status">
      <ActionBanner
        tone="review"
        title={
          <>
            <code>{base.ref}</code> is {commits} behind{' '}
            <code>{base.upstream}</code>
          </>
        }
      >
        <p>
          The branches below can show changes that <code>{base.upstream}</code>{' '}
          already holds. Compadr compares them again once{' '}
          <code>{base.ref}</code> holds these commits.
        </p>
      </ActionBanner>
    </div>
  )
}

/** One proposed record on one branch. */
interface ProposedOnBranch {
  review: ReviewSummary
  record: ProposedRecord
}

/**
 * The proposed records by decision, in the order of their numbers. Two
 * branches that give one number to records of different titles propose two
 * records: each gets its own row.
 */
function byDecision(reviews: readonly ReviewSummary[]): {
  key: string
  number: number
  title: string
  entries: ProposedOnBranch[]
}[] {
  const decisions = new Map<
    string,
    { key: string; number: number; title: string; entries: ProposedOnBranch[] }
  >()
  for (const review of reviews) {
    for (const record of review.proposed) {
      // A dated record has a rank of its branch, which two branches can share:
      // its name tells it apart.
      const key = record.name ?? `${record.number}:${record.title}`
      const group = decisions.get(key) ?? {
        key,
        number: record.number,
        title: record.title,
        entries: [],
      }
      group.entries.push({ review, record })
      decisions.set(key, group)
    }
  }
  for (const group of decisions.values()) {
    group.entries.sort((a, b) => byLastCommit(a.review, b.review))
  }
  return [...decisions.values()].sort(
    (a, b) => a.number - b.number || a.title.localeCompare(b.title)
  )
}

const branches = (n: number) => (n === 1 ? '1 branch' : `${n} branches`)

/** The change of a record on its branches, in words. */
function changeText(entries: readonly ProposedOnBranch[]): string {
  const added = entries.filter(e => e.record.change === 'added').length
  const changed = entries.length - added
  const parts = [
    added > 0 && `New record on ${branches(added)}`,
    changed > 0 && `Changed record on ${branches(changed)}`,
  ].filter(Boolean)
  return parts.join('\u00a0· ')
}

/** One proposed decision and the branches that change it. */
interface ProposedRow {
  key: string
  number: number
  title: string
  entries: ProposedOnBranch[]
}

/** The proposed records, one row per decision with the branches that change it. */
function ProposedTable({
  label,
  reviews,
  onOpen,
}: {
  label: string
  reviews: readonly ReviewSummary[]
  onOpen: (review: ReviewSummary, number: number) => void
}) {
  const rows = useMemo(() => byDecision(reviews), [reviews])
  // Two branches can propose records of the same day: their labels add the
  // rest of their names.
  const labelOf = useMemo(
    () => decisionLabelIn(reviews.flatMap(review => review.proposed)),
    [reviews]
  )
  const columns = useMemo(
    () => proposedColumns(onOpen, labelOf),
    [onOpen, labelOf]
  )
  return (
    <DataTable
      label={label}
      rows={rows}
      columns={columns}
      rowId={row => row.key}
      stack
    />
  )
}

function proposedColumns(
  onOpen: (review: ReviewSummary, number: number) => void,
  label: (decision: number | DecisionName) => string
): DataColumn<ProposedRow>[] {
  return [
    {
      id: 'decision',
      header: 'Proposed decision',
      value: row => row.number,
      cell: ({ number, title, entries }) => (
        <div className="review-decision">
          <code>{label(entries[0]?.record ?? number)}</code> {title}
          <p className="signal-target muted">{changeText(entries)}</p>
        </div>
      ),
      sortable: false,
      hideable: false,
    },
    {
      id: 'branches',
      header: 'Branches',
      value: row => row.entries.map(entry => entry.review.branch).join(' '),
      cell: ({ entries }) => (
        <ul className="review-branches">
          {entries.map(({ review, record }) => (
            <li key={review.reportId}>
              <button
                type="button"
                className="link-button"
                aria-label={`Review ${label(record)} on ${review.branch}`}
                onClick={() => onOpen(review, record.number)}
              >
                <code>{review.branch}</code>
              </button>{' '}
              <span className="muted">
                {shortCommit(review.commit)}
                {review.lastCommitAt
                  ? `\u00a0· ${formatDate(review.lastCommitAt)}`
                  : ''}
                {record.change === 'added' ? '\u00a0· new' : ''}
                {'\u00a0· '}
              </span>
              <PullRequestCell row={review} none="No pull request" />
            </li>
          ))}
        </ul>
      ),
      sortable: false,
      hideable: false,
    },
  ]
}

/**
 * The pull request of a branch. When the server could not read the pull
 * requests, the cell says so rather than "none", and marks a pull request of
 * the previous reading.
 */
function PullRequestCell({
  row,
  none,
}: {
  row: Pick<ReviewSummary, 'pullRequest' | 'pullRequestUnreadable'>
  none: string
}) {
  const unreadable = row.pullRequestUnreadable === true
  if (row.pullRequest) {
    return (
      <>
        <a href={safeHref(row.pullRequest.url)} rel="noreferrer">
          #{row.pullRequest.number}
          {row.pullRequest.draft ? ' (draft)' : ''}
        </a>
        {row.pullRequest.title.trim() !== '' && (
          <span className="pull-request-title"> {row.pullRequest.title}</span>
        )}
        {unreadable && <span className="muted"> · previous reading</span>}
      </>
    )
  }
  return (
    <span className="muted">
      {unreadable ? 'Pull requests not read' : none}
    </span>
  )
}

/**
 * The decisions with the status “proposed” on the followed reference itself,
 * which no branch proposes: the page Decisions lists them.
 */
function ProposedOnReference({
  reports,
  baseReportId,
}: {
  reports: ReportSource
  baseReportId: string
}) {
  const [report, setReport] = useState<DriftReport>()
  useEffect(() => {
    let active = true
    // The console has read this report already: a failure shows nothing.
    reports.get(baseReportId).then(
      value => active && setReport(value),
      () => {}
    )
    return () => {
      active = false
    }
  }, [reports, baseReportId])
  if (report === undefined) return null
  const proposed = report.decisions.filter(d => d.status === 'proposed').length
  if (proposed === 0) return null
  const here =
    typeof window === 'undefined'
      ? { pathname: '/', search: '' }
      : window.location
  const decisions = placeAddress(
    {
      ...readPlace(here.pathname, here.search),
      view: 'decisions',
      decision: undefined,
    },
    here.search
  )
  return (
    <p className="content-note">
      {count(proposed, 'decision')} of <code>{report.repository.ref}</code>{' '}
      {proposed === 1 ? 'has' : 'have'} the status “proposed”.{' '}
      <a href={decisions}>
        See {proposed === 1 ? 'it' : 'them'} on the page Decisions
      </a>
      .
    </p>
  )
}

/**
 * The branches that change the code without proposing a record. The section
 * reads what the server keeps for all of them at once. A server without that
 * list leaves each cell to ask for its branch. A failed read of the list
 * shows its error in each cell, with the button: asking each branch then
 * would make the server compute the report of every branch.
 */
function ChangesSection({
  changes,
  drafting,
  reports,
  baseReportId,
  credits,
  local,
}: {
  changes: BranchChange[]
  drafting: DraftDecisionSource
  /** Reads the report of a branch, the first step of its draft. */
  reports: ReportSource
  baseReportId: string
  credits?: CreditsManager
  local?: boolean
}) {
  const headingId = useId()
  const [kept, setKept] = useState<
    | { state: 'loading' }
    | { state: 'ready'; value: Map<string, KeptDraft> | null }
    | { state: 'error'; message: string }
  >(() =>
    drafting.keptAll === undefined
      ? { state: 'ready', value: null }
      : { state: 'loading' }
  )
  useEffect(() => {
    if (drafting.keptAll === undefined) return
    let active = true
    drafting.keptAll(baseReportId).then(
      value => active && setKept({ state: 'ready', value }),
      (error: unknown) =>
        active && setKept({ state: 'error', message: message(error) })
    )
    return () => {
      active = false
    }
  }, [drafting, baseReportId])
  const groups = useMemo(() => groupChanges(changes), [changes])
  const draftCell = useCallback(
    (change: BranchChange) =>
      kept.state !== 'loading' && (
        <DraftDecisionCell
          key={change.commit}
          source={drafting}
          reportId={change.reportId}
          branch={change.branch}
          credits={credits}
          local={local}
          prepare={
            reports.prepare === undefined
              ? undefined
              : () => reports.prepare!(change.reportId)
          }
          kept={
            kept.state === 'error'
              ? {
                  reportId: change.reportId,
                  state: 'error',
                  error: kept.message,
                }
              : kept.value?.get(change.reportId)
          }
        />
      ),
    [kept, drafting, reports, credits, local]
  )
  return (
    <section className="findings" aria-labelledby={headingId}>
      <h3 id={headingId} className="rules-title">
        Branches without a proposed decision
      </h3>
      {groups.code.length > 0 ? (
        <>
          <p className="hint">
            These branches change the code and propose no record. The assist
            service can suggest a record from the change of a branch.{' '}
            {sentToAssist('The change', local === true)} The suggested record,
            with the status proposed, goes into a new{' '}
            {draftNoun(local === true)} that starts at the tip of the branch. A
            person reviews it there before publishing it.
          </p>
          <BranchTable
            label="Branches that change the code"
            changes={groups.code}
            decision={draftCell}
          />
        </>
      ) : (
        <p className="hint">No other branch changes the code.</p>
      )}
      {groups.dependencies.length > 0 && (
        <details className="branch-group">
          <summary>Dependency updates ({groups.dependencies.length})</summary>
          <p className="hint">
            A dependency update tool opened these branches. They rarely need a
            decision record. The assist service can still draft one.
          </p>
          <BranchTable
            label="Dependency updates"
            changes={groups.dependencies}
            decision={draftCell}
          />
        </details>
      )}
      {groups.noCode.length > 0 && (
        <details className="branch-group">
          <summary>
            Branches without a change of code ({groups.noCode.length})
          </summary>
          <p className="hint">
            These branches change only records or documentation. They need no
            record drafted from their change.
          </p>
          <BranchTable
            label="Branches without a change of code"
            changes={groups.noCode}
          />
        </details>
      )}
    </section>
  )
}

/**
 * The cell of the decision of a table of branches. The rows read it from
 * here, so that the columns stay the same when the page gives a new one: a
 * new column would start every cell again, and a cell would lose the answer
 * or the refusal that a person got from it.
 */
const DecisionCell = createContext<
  ((change: BranchChange) => ReactNode) | undefined
>(undefined)

function DecisionSlot({ change }: { change: BranchChange }) {
  const decision = useContext(DecisionCell)
  return <>{decision?.(change)}</>
}

/** The branches of one group, the most recent first, with their pull request. */
function BranchTable({
  label,
  changes,
  decision,
}: {
  label: string
  changes: BranchChange[]
  /** The cell of the decision, for the branches that can get one drafted. */
  decision?: (change: BranchChange) => ReactNode
}) {
  const rows = useMemo(() => [...changes].sort(byLastCommit), [changes])
  // An older server gives no date: the column then stays out.
  const dated = changes.some(change => change.lastCommitAt !== undefined)
  const withDecision = decision !== undefined
  // DataTable asks for a stable list of columns.
  const columns = useMemo<DataColumn<BranchChange>[]>(
    () => [
      {
        id: 'branch',
        header: 'Branch',
        value: change => change.branch,
        cell: change => (
          <>
            <code>{change.branch}</code>
            <p className="signal-target muted">{shortCommit(change.commit)}</p>
          </>
        ),
        sortable: false,
        hideable: false,
      },
      ...(dated
        ? [
            {
              id: 'lastCommit',
              header: 'Last commit',
              value: (change: BranchChange) => change.lastCommitAt ?? '',
              cell: (change: BranchChange) => (
                <span className="muted">
                  {change.lastCommitAt ? formatDate(change.lastCommitAt) : '–'}
                </span>
              ),
              sortable: false,
            },
          ]
        : []),
      {
        id: 'pullRequest',
        header: 'Pull request',
        value: change => change.pullRequest?.number ?? '',
        cell: change => <PullRequestCell row={change} none="None" />,
        sortable: false,
      },
      ...(withDecision
        ? [
            {
              id: 'decision',
              header: 'Decision',
              value: () => '',
              cell: (change: BranchChange) => <DecisionSlot change={change} />,
              sortable: false,
              hideable: false,
            },
          ]
        : []),
    ],
    [dated, withDecision]
  )

  return (
    <DecisionCell value={decision}>
      <DataTable
        label={label}
        rows={rows}
        columns={columns}
        rowId={change => change.reportId}
        stack
      />
    </DecisionCell>
  )
}

function ReviewPageView({
  review,
  number,
  reports,
  onBack,
}: {
  review: ReviewSummary
  number: number
  reports: ReportSource
  onBack: () => void
}) {
  const [report, setReport] = useState<Loadable<DriftReport>>({
    state: 'loading',
  })
  useEffect(() => {
    let active = true
    reports.get(review.reportId).then(
      value => active && setReport({ state: 'ready', value }),
      (error: unknown) =>
        active && setReport({ state: 'error', message: message(error) })
    )
    return () => {
      active = false
    }
  }, [reports, review.reportId])

  const back = (
    <button type="button" className="close" onClick={onBack}>
      ← Reviews
    </button>
  )
  if (report.state === 'loading') {
    return (
      <>
        {back}
        <p className="content-note">
          Loading the decisions of <code>{review.branch}</code>…
        </p>
      </>
    )
  }
  if (report.state === 'error') {
    return (
      <>
        {back}
        <p className="content-note" role="alert">
          The report of the branch cannot be loaded: {report.message}
        </p>
      </>
    )
  }
  return (
    <>
      {back}
      <ReviewDetail review={review} number={number} report={report.value} />
    </>
  )
}

const CRITERIA = [
  { id: 'hard', label: 'Hard to reverse' },
  { id: 'surprising', label: 'Surprising for a reader without context' },
  { id: 'trade-off', label: 'The result of a real trade-off' },
] as const

function Reason({ reason }: { reason: OverlapReason }) {
  if (reason.kind === 'relation') return <>{reason.text}</>
  const items = reason.kind === 'files' ? reason.files : reason.terms
  return (
    <>
      {reason.kind === 'files' ? 'Both cite ' : 'Both use '}
      {items.map((item, i) => (
        <span key={item}>
          {i > 0 && ', '}
          <code>{item}</code>
        </span>
      ))}
    </>
  )
}

function ReviewDetail({
  review,
  number,
  report,
}: {
  review: ReviewSummary
  number: number
  report: DriftReport
}) {
  const page = useMemo(() => reviewPage(report, number), [report, number])
  const label = useMemo(() => decisionLabelIn(report.decisions), [report])
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [reason, setReason] = useState('')
  const pullRequestCommands = useLocalCommand('pull-request')
  const reasonId = useId()
  if (page === undefined) {
    return (
      <p className="content-note" role="alert">
        {label(number)} is not in the report of <code>{review.branch}</code>.
      </p>
    )
  }
  const { decision } = page
  const commands = reviewCommands(review, reason)
  const pr = review.pullRequest
  const worthIt = checked.size > 0
  const toggle = (id: string) =>
    setChecked(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <article
      className="decision-page"
      aria-label={`Review of ${label(decision)}`}
    >
      <h2 className="feature-title">
        <code>{label(decision)}</code> {decision.title}
      </h2>
      <p className="reading-meta">
        {decision.rawStatus || 'proposed'} ·{' '}
        {pr ? (
          <a href={safeHref(pr.url)} rel="noreferrer">
            pull request #{pr.number}
          </a>
        ) : (
          <>
            branch <code>{review.branch}</code>
          </>
        )}
      </p>
      <dl className="facts">
        <dt>Feature</dt>
        <dd>{page.feature?.label ?? 'None'}</dd>
        {page.detailOf && (
          <>
            <dt>Detail of</dt>
            <dd>
              <code>{label(page.detailOf)}</code> {page.detailOf.title}
            </dd>
          </>
        )}
        <dt>Record</dt>
        <dd>
          <code>{decision.file}</code>
        </dd>
      </dl>

      <section className="page-section" aria-label="Overlaps found">
        <h3 className="rules-title">
          Overlaps found{' '}
          <span className="tab-count">{page.overlaps.length}</span>
        </h3>
        {page.overlaps.length === 0 ? (
          <p className="hint">
            No decision shares a relation, a cited file or a term with this one.
          </p>
        ) : (
          <ul className="overlaps">
            {page.overlaps.map(({ decision: other, reasons }) => (
              <li key={other.number}>
                <code>{label(other)}</code> {other.title}{' '}
                <span className="muted">({other.status})</span>
                <ul className="hint">
                  {reasons.map((reason, i) => (
                    <li key={i}>
                      <Reason reason={reason} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
        {page.sameFeature.length > 0 && (
          <details className="page-section">
            <summary>
              Other decisions of {page.feature?.label} (
              {page.sameFeature.length})
            </summary>
            <ul className="overlaps">
              {page.sameFeature.map(other => (
                <li key={other.number}>
                  <code>{label(other)}</code> {other.title}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {(decision.text?.sections ?? []).length > 0 && (
        <section className="page-section" aria-label="Proposed decision">
          <h3 className="rules-title">Proposed decision</h3>
          {decision.text!.sections.map(section => (
            <div key={section.line} className="reading-section">
              {section.heading && (
                <h4 className="reading-section-title">{section.heading}</h4>
              )}
              <Markdown source={section.markdown} />
            </div>
          ))}
        </section>
      )}

      <section className="page-section" aria-label="Is it worth a record?">
        <h3 className="rules-title">Is it worth a record?</h3>
        <fieldset className="criteria">
          <legend className="visually-hidden">
            Criteria of a decision record
          </legend>
          {CRITERIA.map(criterion => (
            <label key={criterion.id}>
              <input
                type="checkbox"
                checked={checked.has(criterion.id)}
                onChange={() => toggle(criterion.id)}
              />{' '}
              {criterion.label}
            </label>
          ))}
        </fieldset>
        {!worthIt && (
          <div className="notice">
            <p>
              A decision that meets none of the three criteria belongs in the
              code. Make it a code note: a comment next to the code it governs,
              or a line of the documentation of that code.
            </p>
            {page.files.length > 0 ? (
              <p>
                The record cites{' '}
                {page.files.map((file, i) => (
                  <span key={file}>
                    {i > 0 && ', '}
                    <code>{file}</code>
                  </span>
                ))}
                .
              </p>
            ) : (
              <p>The record cites no file of the repository.</p>
            )}
          </div>
        )}
      </section>

      <section className="page-section" aria-label="Decide">
        <h3 className="rules-title">Decide</h3>
        {commands === null || pr === null ? (
          <>
            <p className="hint">
              A decision is accepted, changed or rejected on its pull request.
              This branch has none yet
              {pullRequestCommands ? ': open one as a draft.' : '.'}
            </p>
            <LocalCommand
              kind="pull-request"
              command={openPullRequestCommand(
                review,
                `docs(adr): ${decision.title}`
              )}
            />
          </>
        ) : (
          <>
            <p className="hint">
              The decision is accepted, changed or rejected on{' '}
              <a href={safeHref(pr.url)} rel="noreferrer">
                pull request #{pr.number}
              </a>
              . The merge of the pull request sets the date of acceptance.
            </p>
            {pullRequestCommands && (
              <dl className="facts review-actions">
                <dt>Accept</dt>
                <dd>
                  <LocalCommand kind="pull-request" command={commands.accept} />
                </dd>
                <dt>Request changes</dt>
                <dd>
                  <LocalCommand
                    kind="pull-request"
                    command={commands.requestChanges}
                  />
                </dd>
                <dt>
                  <label htmlFor={reasonId}>Reject</label>
                </dt>
                <dd>
                  <textarea
                    id={reasonId}
                    className="search"
                    rows={2}
                    placeholder="Reason of the rejection (required)"
                    value={reason}
                    onChange={event => setReason(event.target.value)}
                  />
                  {commands.reject === null ? (
                    <p className="hint">A rejection carries its reason.</p>
                  ) : (
                    <LocalCommand
                      kind="pull-request"
                      command={commands.reject}
                    />
                  )}
                </dd>
              </dl>
            )}
          </>
        )}
        <p className="hint">
          {count(page.overlaps.length, 'overlap')} found in the report of{' '}
          <code>{review.branch}</code> at {shortCommit(review.commit)}.
        </p>
      </section>
    </article>
  )
}
