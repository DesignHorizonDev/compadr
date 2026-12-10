import { useEffect, useRef, useState } from 'react'
import { useDraft } from '../drafts/draft-context.tsx'
import type { DraftState } from '../drafts.ts'
import { LicenseNote } from '../license/LicenseNote.tsx'
import { UnservedNote } from './UnservedNote.tsx'
import type { NextStepList } from '@compadr/format'
import { OverviewPurpose, type FirstRecordInDraft } from './OverviewPurpose.tsx'
import { DriftByDecision } from './DriftByDecision.tsx'
import {
  CitedWithoutRecord,
  citedByReport,
  withoutRecords,
} from './CitedWithoutRecord.tsx'
import type { FirstRecordStart } from './first-record.ts'
import {
  proposedInDraft,
  type DraftAcceptance,
  type StepAction,
  type StepText,
} from './next-step-text.ts'
import {
  useAcceptedInDraft,
  type AcceptedInDraft,
} from '../decisions/DecisionsView.tsx'
import type { ReportSource } from '../reports.ts'
import {
  draftOf,
  firstStep,
  NextStepsSection,
  useRepositorySteps,
  type StepsState,
} from './NextStepsSection.tsx'
import { Card } from '../ui/index.ts'
import { formatDate } from '../drift/signals.ts'
import { useServedView } from '../served-views.ts'
import './overview.css'
import { shortCommit } from '../format.ts'
import type {
  PortalOverview,
  PortalSource,
  QueueRow,
  RepositoryOverview,
} from '../portal.ts'

type Loadable<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

const numbers = new Intl.NumberFormat('en-US')

/** The draft that holds the first record of a repository without records. */
function firstInDraftOf(
  repositories: readonly RepositoryOverview[],
  drafts: readonly AcceptedInDraft[]
): FirstRecordInDraft[] {
  return drafts.flatMap(draft => {
    if (draft.records.size === 0) return []
    const repository = repositories.find(
      r => r.reportId === draft.baseReportId && r.decisions.total === 0
    )
    if (repository === undefined) return []
    return [
      {
        draft: draft.name,
        repository: repository.name,
        record: Math.min(...draft.records),
      },
    ]
  })
}

/**
 * The drafts of the repositories without records, other than the draft on
 * screen, that already hold records: the first record of the repository
 * waits in them.
 */
function useFirstRecordDrafts(
  overview: PortalOverview,
  current: string | undefined,
  read: ((reportId: string) => Promise<DraftState | null>) | undefined,
  reports: Pick<ReportSource, 'get'> | undefined
): AcceptedInDraft[] {
  const [found, setFound] = useState<{
    overview: PortalOverview
    drafts: AcceptedInDraft[]
  }>()
  // The context gives a new function on each render: the reading follows
  // the overview, not the function.
  const reader = useRef(read)
  useEffect(() => {
    reader.current = read
  })
  const reads = read !== undefined
  useEffect(() => {
    const read = reader.current
    if (!reads || read === undefined || reports === undefined) return
    let active = true
    const empty = overview.repositories.filter(
      r => r.decisions.total === 0 && r.reportId !== current
    )
    Promise.all(
      empty.map(async (r): Promise<AcceptedInDraft[]> => {
        const state = await read(r.reportId).catch(() => null)
        if (state === null) return []
        // Each draft of the repository, by its own name: the first record
        // may wait in any of them.
        const named =
          state.drafts.length > 0
            ? state.drafts
            : state.reportId === null
              ? []
              : [
                  {
                    name: state.name,
                    reportId: state.reportId,
                    commits: state.commits.length,
                  },
                ]
        for (const draft of named) {
          if (draft.commits === 0) continue
          const tip = await reports.get(draft.reportId).catch(() => null)
          if (tip === null || tip.decisions.length === 0) continue
          return [
            {
              name: draft.name,
              baseReportId: r.reportId,
              decisions: new Set(
                tip.decisions
                  .filter(d => d.status === 'accepted')
                  .map(d => d.number)
              ),
              records: new Set(tip.decisions.map(d => d.number)),
            },
          ]
        }
        return []
      })
    ).then(
      all => active && setFound({ overview, drafts: all.flat() }),
      () => {}
    )
    return () => {
      active = false
    }
  }, [overview, current, reads, reports])
  return found?.overview === overview ? found.drafts : []
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export interface OverviewViewProps {
  overview: PortalOverview
  portal: PortalSource
  /** Opens the Drift view of a repository. */
  onOpenRepository: (reportId: string) => void
  /** Opens a decision of a repository in the Decisions view. */
  onOpenDecision: (reportId: string, decision: number) => void
  /**
   * Opens the view that a next step names. Without it, a step opens the
   * decision that it names, or else the Drift view of the repository.
   */
  onOpenStep?: (reportId: string, action: StepAction) => void
  /** Reads the steps of a report (default: the route of the console). */
  loadSteps?: (reportId: string) => Promise<NextStepList | null>
  /**
   * Reads the report of the current draft, whose accepted decisions the
   * steps on proposed decisions leave aside.
   */
  reports?: Pick<ReportSource, 'get'>
}

/**
 * The next steps of every repository, a card for each repository, then the
 * drift of all of them by decision.
 */
export function OverviewView({
  overview,
  portal,
  onOpenRepository,
  onOpenDecision,
  onOpenStep,
  loadSteps,
  reports,
}: OverviewViewProps) {
  const accepted = useAcceptedInDraft(reports)
  const drafts = useDraft()
  const firstDrafts = useFirstRecordDrafts(
    overview,
    accepted?.baseReportId,
    drafts.read,
    reports
  )
  const known =
    accepted === undefined ? firstDrafts : [accepted, ...firstDrafts]
  const served = useServedView()
  // The server accepts the action of a first record: the step offers it.
  const firstRecord = drafts.actions.has('init')
    ? {
        init: (reportId: string, start?: FirstRecordStart) =>
          drafts.init(
            reportId,
            start === undefined
              ? { kind: 'template' }
              : { kind: 'template', start }
          ),
      }
    : undefined
  const [queue, setQueue] = useState<Loadable<QueueRow[]>>({
    state: 'loading',
  })
  const steps = useRepositorySteps(overview, loadSteps)
  const openStep = (reportId: string, action: StepAction) => {
    if (onOpenStep) onOpenStep(reportId, action)
    else if (action.decision !== undefined) {
      onOpenDecision(reportId, action.decision)
    } else onOpenRepository(reportId)
  }

  // A new overview, after a change of the draft, loads the queue again.
  useEffect(() => {
    let active = true
    portal.queue().then(
      body => active && setQueue({ state: 'ready', value: body.rows }),
      (error: unknown) =>
        active && setQueue({ state: 'error', message: errorMessage(error) })
    )
    return () => {
      active = false
    }
  }, [portal, overview])

  // A repository without a record has no decision to drift: the numbers
  // that its code cites get their own card.
  const empty = withoutRecords(overview.repositories)
  const recorded = overview.repositories.filter(r => !empty.has(r.reportId))

  return (
    <div className="overview">
      <LicenseNote portal={portal} />
      <OverviewPurpose
        repositories={overview.repositories}
        drafts={drafts.actions.size > 0}
        firstInDraft={firstInDraftOf(overview.repositories, known)}
      />
      <UnservedNote repositories={overview.unserved ?? []} />
      <p className="content-note overview-meta">
        <span>
          {overview.repositories.length === 1
            ? '1 repository'
            : `${numbers.format(overview.repositories.length)} repositories`}
        </span>
        <span>
          {overview.refreshIntervalSeconds === 0
            ? 'The reports are computed when a page asks for them.'
            : `The portal checks each reference every ${refreshPeriod(overview.refreshIntervalSeconds)}, and computes a new report when its commit changed.`}
        </span>
      </p>

      <NextStepsSection
        overview={overview}
        steps={steps}
        firstRecord={firstRecord}
        drafts={known}
        cited={queue.state === 'ready' ? citedByReport(queue.value) : {}}
        onAction={openStep}
      />

      <div className="repository-cards">
        {overview.repositories.map(r => (
          <RepositoryCard
            key={r.reportId}
            repository={r}
            next={firstStep(
              steps[r.reportId],
              draftOf(known, r.reportId),
              served,
              firstRecord !== undefined
            )}
            inDraft={acceptedOnCard(
              steps[r.reportId],
              draftOf(known, r.reportId)
            )}
            onOpen={() => onOpenRepository(r.reportId)}
            onStep={action => openStep(r.reportId, action)}
          />
        ))}
      </div>

      {queue.state === 'loading' ? (
        <p className="empty">
          Loading the drift… The first computation of a repository can take a
          few minutes.
        </p>
      ) : queue.state === 'error' ? (
        <p className="empty" role="alert">
          The drift cannot be loaded: {queue.message}
        </p>
      ) : (
        <>
          <CitedWithoutRecord
            rows={queue.value}
            repositories={overview.repositories}
          />
          {recorded.length > 0 && (
            <DriftByDecision
              rows={queue.value.filter(row => !empty.has(row.reportId))}
              repositories={recorded}
              onOpenDecision={onOpenDecision}
            />
          )}
        </>
      )}
    </div>
  )
}

/** One part of the bar of a repository card. */
interface BarPart {
  key: string
  className: string
  value: number
}

/**
 * The decisions of a repository by state, when the server gives them, else
 * its signals by level. The text under the bar says what it counts.
 */
function repositoryBar(r: RepositoryOverview): {
  parts: BarPart[]
  text: string
} {
  const n = (value: number) => numbers.format(value)
  if (r.decisionStates) {
    const { broken, review, order, inSync } = r.decisionStates
    const parts = [
      { key: 'broken', className: 'link-bar-broken', value: broken },
      { key: 'review', className: 'link-bar-review', value: review },
      { key: 'order', className: 'link-bar-order', value: order },
      { key: 'inSync', className: 'link-bar-in-sync', value: inSync },
    ]
    return {
      parts,
      text:
        broken + review + order + inSync === 0
          ? 'No decision'
          : `Decisions: ${n(broken)} broken\u00a0· ${n(review)} to review\u00a0· ${n(order)} review order\u00a0· ${n(inSync)} in sync`,
    }
  }
  const { broken, review, order } = r.signals
  return {
    parts: (['broken', 'review', 'order'] as const).map(level => ({
      key: level,
      className: `link-bar-${level}`,
      value: r.signals[level],
    })),
    text:
      broken + review + order === 0
        ? 'No signal'
        : `Signals: ${n(broken)} broken\u00a0· ${n(review)} to review\u00a0· ${n(order)} review order`,
  }
}

function StateBar({ parts }: { parts: BarPart[] }) {
  return (
    <div className="link-bar repository-bar" aria-hidden="true">
      {parts.map(part =>
        part.value > 0 ? (
          <span
            key={part.key}
            className={part.className}
            style={{ flexGrow: part.value }}
          />
        ) : null
      )}
    </div>
  )
}

/**
 * The draft of a repository and how many of its proposed decisions the
 * draft accepts, or undefined when it accepts none.
 */
function acceptedOnCard(
  state: StepsState | undefined,
  draft: DraftAcceptance | undefined
): { name: string; count: number } | undefined {
  if (draft === undefined || state?.state !== 'ready' || state.list === null) {
    return undefined
  }
  const count = proposedInDraft(state.list, draft)
  return count === 0 ? undefined : { name: draft.name, count }
}

/**
 * The caption of the number of proposed decisions on a card, with how many
 * of them the draft accepts.
 */
export function proposedCaption(proposed: number, accepted: number): string {
  if (accepted === 0) return 'proposed'
  if (accepted >= proposed) return 'proposed · all accepted in the draft'
  return `proposed · ${numbers.format(accepted)} accepted in the draft`
}

function RepositoryCard({
  repository: r,
  next,
  inDraft,
  onOpen,
  onStep,
}: {
  repository: RepositoryOverview
  next: StepText | undefined
  /** The draft that accepts some of the proposed decisions, if any. */
  inDraft?: { name: string; count: number }
  onOpen: () => void
  onStep: (action: StepAction) => void
}) {
  const bar = repositoryBar(r)
  return (
    <Card
      title={
        <button type="button" className="signal-title" onClick={onOpen}>
          {r.name}
        </button>
      }
      description={
        <code>
          {r.ref} · {shortCommit(r.commit)}
        </code>
      }
    >
      {r.refreshError && (
        <p className="muted" role="alert">
          Last computation failed: {r.refreshError}
        </p>
      )}
      <StateBar parts={bar.parts} />
      <p className="repository-signals muted">{bar.text}</p>
      <div className="repository-numbers">
        <div>
          <b>{numbers.format(inForce(r))}</b>
          {inForce(r) === 1 ? 'decision in force' : 'decisions in force'}
        </div>
        <div>
          <b>{numbers.format(r.decisions.proposed)}</b>
          {proposedCaption(r.decisions.proposed, inDraft?.count ?? 0)}
        </div>
        <div>
          <b>
            {r.zones === null
              ? '–'
              : `${numbers.format(r.zones.covered)} of ${numbers.format(r.zones.total)}`}
          </b>
          zones covered
        </div>
      </div>
      {next?.action && (
        <p className="repository-next">
          <span>Next: {next.text}</span>
          <button
            type="button"
            className="repository-next-link"
            onClick={() => onStep(next.action!)}
          >
            {next.action.label}
          </button>
        </p>
      )}
      <p className="repository-checked muted">
        {r.refreshedAt
          ? `Checked ${formatMoment(r.refreshedAt)}\u00a0· report of ${formatDate(r.generatedAt)}`
          : `Report of ${formatMoment(r.generatedAt)}`}
      </p>
    </Card>
  )
}

/**
 * The decisions in force, as the glossary counts them: the accepted ones,
 * when the server gives their number. An older server gives only the
 * decisions that are neither superseded nor deprecated.
 */
function inForce(r: RepositoryOverview): number {
  return r.decisions.accepted ?? r.decisions.inForce
}

/** A date with its hour, in UTC, such as "Nov 2, 2026, 10:05 UTC". */
function formatMoment(timestamp: string): string {
  return `${new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(new Date(timestamp))} UTC`
}

function refreshPeriod(seconds: number): string {
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600
    return hours === 1 ? 'hour' : `${hours} hours`
  }
  if (seconds % 60 === 0) {
    const minutes = seconds / 60
    return minutes === 1 ? 'minute' : `${minutes} minutes`
  }
  return `${seconds} seconds`
}
