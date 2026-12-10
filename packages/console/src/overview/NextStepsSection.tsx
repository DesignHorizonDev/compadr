import { useEffect, useState } from 'react'
import { parseNextSteps, type NextStepList } from '@compadr/format'
import type { PortalOverview, RepositoryOverview } from '../portal.ts'
import { ActionBanner, Button, Card, StatusPill } from '../ui/index.ts'
import { FirstRecordStep, type CitedNumber } from './FirstRecordStep.tsx'
import type { FirstRecordAction } from './first-record.ts'
import { fetchNextSteps } from './next-steps.ts'
import { useServedView } from '../served-views.ts'
import type { ViewId } from '../views.ts'
import type { AcceptedInDraft } from '../decisions/DecisionsView.tsx'
import {
  foldFirstRecord,
  nextStepTexts,
  noStepText,
  type DraftAcceptance,
  type StepAction,
  type StepText,
} from './next-step-text.ts'

export type StepsState =
  | { state: 'loading' }
  | { state: 'ready'; list: NextStepList | null }
  | { state: 'error'; message: string }

/**
 * The steps that the overview carries for a repository, or undefined when it
 * carries none: the section then asks the route of the steps.
 */
export function stepsInOverview(r: RepositoryOverview): StepsState | undefined {
  if (r.steps === undefined) return undefined
  try {
    return {
      state: 'ready',
      list: parseNextSteps({
        schemaVersion: 1,
        // The overview does not name the folder of the records: the step of
        // a first record names it in its data.
        repository: {
          name: r.name,
          ref: r.ref,
          commit: r.commit,
          decisionsDir: '',
        },
        steps: r.steps,
      }),
    }
  } catch (error) {
    return { state: 'error', message: errorMessage(error) }
  }
}

/** The steps from the server of the console. Stable, as an effect needs. */
const readSteps = (reportId: string) => fetchNextSteps(reportId)

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export interface NextStepsSectionProps {
  overview: PortalOverview
  /** The steps of each repository, as `useRepositorySteps` reads them. */
  steps: RepositorySteps
  /** Opens a view of a repository, on a decision when the step names one. */
  onAction: (reportId: string, action: StepAction) => void
  /**
   * Writes the first record in a draft, or undefined when the server does
   * not accept it. The step of a first record then shows no button for it.
   */
  firstRecord?: FirstRecordAction
  /**
   * The decisions that the current draft accepts, for its repository, and
   * the drafts that hold the first record of a repository without records.
   */
  drafts?: readonly AcceptedInDraft[]
  /** The numbers that the code cites without a record, by report. */
  cited?: Record<string, readonly CitedNumber[]>
}

/** The acceptances of the draft, when it starts from this report. */
export function draftOf(
  drafts: readonly AcceptedInDraft[],
  reportId: string
): DraftAcceptance | undefined {
  return drafts.find(draft => draft.baseReportId === reportId)
}

/** One line of the list: a step and the repository that it belongs to. */
interface StepLine {
  key: string
  reportId: string
  repository: string
  step: StepText
  /** A failure to read the steps, read out at once. */
  alert?: true
}

/** The lines of one repository, from the state of its steps. */
function repositoryLines(
  reportId: string,
  repository: string,
  state: StepsState,
  draft: DraftAcceptance | undefined,
  served: (view: ViewId) => boolean,
  fold: boolean,
  /** The repository has no record: its steps wait for the inventory. */
  withoutRecords = false
): StepLine[] {
  const line = (step: StepText, i = 0, alert?: true): StepLine => ({
    key: `${reportId}:${i}`,
    reportId,
    repository,
    step,
    ...(alert ? { alert } : {}),
  })
  if (state.state === 'loading') {
    return [
      line({
        text: withoutRecords
          ? 'Compadr is listing the documents of this repository to find its decisions. On a large repository, this can take a minute.'
          : 'Compadr is reading the steps of this repository.',
        action: null,
        blocking: false,
        pill: { tone: 'info', label: 'Loading' },
        rank: 7,
      }),
    ]
  }
  if (state.state === 'error') {
    return [
      line(
        {
          text: `The steps cannot be loaded: ${state.message}`,
          action: null,
          blocking: false,
          pill: { tone: 'broken', symbol: '✗', label: 'Failed' },
          rank: 0,
        },
        0,
        true
      ),
    ]
  }
  if (state.list === null) {
    return [
      line({
        text: 'The server does not give the steps of this repository.',
        action: null,
        blocking: false,
        pill: { tone: 'info', label: 'No step' },
        rank: 7,
      }),
    ]
  }
  const listed = nextStepTexts(state.list, draft, served)
  const texts = fold ? foldFirstRecord(listed) : listed
  return (texts.length === 0 ? [noStepText()] : texts).map((step, i) =>
    line(step, i)
  )
}

/**
 * The next steps of every repository in one list, the most useful first,
 * then the repositories whose report cannot be read. The section shows the
 * steps that the server gives, and computes none of them.
 */
/** The state of the steps of each repository, by report. */
export type RepositorySteps = Record<string, StepsState>

/**
 * Reads the steps of each repository of an overview that does not carry
 * them. A new overview, after a new report, reads them again, and shows them
 * as loading until then.
 */
export function useRepositorySteps(
  overview: PortalOverview,
  loadSteps: (reportId: string) => Promise<NextStepList | null> = readSteps
): RepositorySteps {
  const [loaded, setLoaded] = useState<{
    overview: PortalOverview
    steps: Record<string, StepsState>
  }>({ overview, steps: {} })
  const steps = loaded.overview === overview ? loaded.steps : {}

  useEffect(() => {
    let active = true
    const keep = (reportId: string, state: StepsState) =>
      active &&
      setLoaded(previous => ({
        overview,
        steps: {
          ...(previous.overview === overview ? previous.steps : {}),
          [reportId]: state,
        },
      }))
    for (const r of overview.repositories) {
      if (stepsInOverview(r) !== undefined) continue
      loadSteps(r.reportId).then(
        list => keep(r.reportId, { state: 'ready', list }),
        (error: unknown) =>
          keep(r.reportId, { state: 'error', message: errorMessage(error) })
      )
    }
    return () => {
      active = false
    }
  }, [overview, loadSteps])

  return Object.fromEntries(
    overview.repositories.map(r => [
      r.reportId,
      stepsInOverview(r) ?? steps[r.reportId] ?? { state: 'loading' },
    ])
  )
}

/** The first step of a repository that opens a view, if any. */
export function firstStep(
  state: StepsState | undefined,
  draft?: DraftAcceptance,
  served?: (view: ViewId) => boolean,
  /** True when the page writes first records: as the list, it folds the documents into that step. */
  fold = false
): StepText | undefined {
  if (state?.state !== 'ready' || state.list === null) return undefined
  const texts = nextStepTexts(state.list, draft, served)
  return (fold ? foldFirstRecord(texts) : texts)
    .filter(step => step.action !== null)
    .sort((a, b) => a.rank - b.rank)[0]
}

export function NextStepsSection({
  overview,
  steps,
  onAction,
  firstRecord,
  drafts = [],
  cited = {},
}: NextStepsSectionProps) {
  const served = useServedView()
  const lines = [
    ...overview.repositories.flatMap(r =>
      repositoryLines(
        r.reportId,
        r.name,
        steps[r.reportId] ?? { state: 'loading' },
        draftOf(drafts, r.reportId),
        served,
        firstRecord !== undefined,
        r.decisions.total === 0
      )
    ),
    ...overview.problems.map((p): StepLine => ({
      key: `${p.reportId}:problem`,
      reportId: p.reportId,
      repository: p.reportId,
      step: {
        text: `The report cannot be read, so Compadr cannot give its steps: ${p.message}`,
        action: null,
        blocking: true,
        pill: { tone: 'broken', symbol: '✗', label: 'Failed' },
        rank: 0,
      },
    })),
  ]
    // The sort keeps the order of the server within one rank.
    .sort((a, b) => a.step.rank - b.step.rank)
  const severalRepositories =
    overview.repositories.length + overview.problems.length > 1
  const acts = (line: StepLine) =>
    line.step.action !== null || (line.step.firstRecord && firstRecord)
  // The most useful step that the page can act on gets the only primary
  // button of the page. A step that blocks the others stays in sight.
  const primary = lines.find(acts)
  const pinned = lines.filter(
    line =>
      line !== primary && !acts(line) && (line.alert || line.step.blocking)
  )
  // The first record of every other repository without records keeps the
  // whole step, with its choice of a start, in sight.
  const firstRecords =
    firstRecord === undefined
      ? []
      : lines.filter(line => line !== primary && line.step.firstRecord)
  const others = lines.filter(
    line =>
      line !== primary && !pinned.includes(line) && !firstRecords.includes(line)
  )
  const firstRecordStep = (line: StepLine, primaryButton: boolean) => (
    <FirstRecordStep
      key={line.key}
      reportId={line.reportId}
      repository={line.repository}
      step={line.step}
      cited={cited[line.reportId] ?? []}
      // The kicker of the banner names the next step of the page; the
      // others name their repository only.
      kicker={
        !primaryButton
          ? line.repository
          : severalRepositories
            ? `Next step\u00a0· ${line.repository}`
            : 'Next step'
      }
      action={firstRecord!}
      primary={primaryButton}
      named={severalRepositories}
      onAction={action => onAction(line.reportId, action)}
    />
  )

  const item = (line: StepLine, named: boolean) => (
    <li key={line.key} className="next-step">
      {line.step.blocking || line.alert ? (
        // The live region sits inside the item, so that the list keeps only
        // list items.
        <div role={line.alert ? 'alert' : 'status'}>
          <StepBody line={line} named={named} />
        </div>
      ) : (
        <StepBody line={line} named={named} />
      )}
      <StepActions
        line={line}
        primary={false}
        severalRepositories={severalRepositories}
        onAction={onAction}
      />
    </li>
  )

  if (primary === undefined) {
    return (
      <Card title="Next steps" flush>
        <ol className="next-steps-list">
          {lines.map(line => item(line, severalRepositories))}
        </ol>
      </Card>
    )
  }

  const kicker = severalRepositories
    ? `Next step\u00a0· ${primary.repository}`
    : 'Next step'
  const banner =
    primary.step.firstRecord && firstRecord ? (
      firstRecordStep(primary, true)
    ) : (
      <ActionBanner
        tone={primary.step.pill.tone}
        kicker={kicker}
        title={
          <>
            {/* The edge of the banner shows the state of the step: its
              label gives it to a screen reader. */}
            <span className="visually-hidden">{primary.step.pill.label}:</span>{' '}
            {primary.step.text}
          </>
        }
        actions={
          <StepActions
            line={primary}
            primary
            severalRepositories={severalRepositories}
            onAction={onAction}
          />
        }
      >
        {primary.step.context && <p>{primary.step.context}</p>}
        {primary.step.detail && <p>{primary.step.detail}</p>}
      </ActionBanner>
    )

  return (
    <section className="next-steps" aria-label="Next steps">
      {/* A blocking step and a failure have no action: they never take the
          banner, and stay in the list with their live region. */}
      {banner}
      {firstRecords.map(line => firstRecordStep(line, false))}
      {pinned.length > 0 && (
        <ol className="next-steps-list next-steps-pinned">
          {pinned.map(line => item(line, severalRepositories))}
        </ol>
      )}
      {others.length > 0 && (
        <details className="next-steps-more">
          <summary>
            {others.length === 1
              ? '1 other step'
              : `${others.length} other steps`}
          </summary>
          {severalRepositories ? (
            byRepository(others).map(group => (
              <section key={group.reportId} className="next-steps-group">
                <h3>{group.repository}</h3>
                <ol className="next-steps-list">
                  {group.lines.map(line => item(line, false))}
                </ol>
              </section>
            ))
          ) : (
            <ol className="next-steps-list">
              {others.map(line => item(line, false))}
            </ol>
          )}
        </details>
      )}
    </section>
  )
}

/** The lines by repository, in the order of the first line of each. */
function byRepository(lines: readonly StepLine[]) {
  const groups: { reportId: string; repository: string; lines: StepLine[] }[] =
    []
  for (const line of lines) {
    let group = groups.find(g => g.reportId === line.reportId)
    if (group === undefined) {
      group = {
        reportId: line.reportId,
        repository: line.repository,
        lines: [],
      }
      groups.push(group)
    }
    group.lines.push(line)
  }
  return groups
}

/** The method of a step and its buttons. */
/** The link to the documents folded into the step of a first record. */
function seeDocuments(count: number): string {
  return count === 1 ? 'See the document' : `See the ${count} documents`
}

function StepActions({
  line,
  primary,
  severalRepositories,
  onAction,
}: {
  line: StepLine
  /** The step of the banner, whose first button is primary. */
  primary: boolean
  severalRepositories: boolean
  onAction: (reportId: string, action: StepAction) => void
}) {
  // Only the step of a first record folds the documents in, and links to them.
  const documents = line.step.firstRecord
    ? line.step.candidates?.documents
    : undefined
  if (!line.step.action) return null
  return (
    <div className="next-step-actions">
      {line.step.method && (
        <span className="ui-tag">
          {line.step.method === 'ai' ? 'AI' : 'Automatic'}
        </span>
      )}
      {line.step.action && (
        <Button
          size="small"
          variant={primary ? 'primary' : 'secondary'}
          aria-label={
            severalRepositories
              ? `${line.step.action.label} of ${line.repository}`
              : undefined
          }
          onClick={() => onAction(line.reportId, line.step.action!)}
        >
          {line.step.action.label}
        </Button>
      )}
      {documents !== undefined && documents > 0 && (
        // The documents folded into the step of a first record, which only
        // the banner lists as its starts.
        <Button
          size="small"
          variant="secondary"
          aria-label={
            severalRepositories
              ? `${seeDocuments(documents)} of ${line.repository}`
              : undefined
          }
          onClick={() =>
            onAction(line.reportId, {
              view: 'documents',
              label: 'Open Documents',
            })
          }
        >
          {seeDocuments(documents)}
        </Button>
      )}
    </div>
  )
}

/**
 * The pill and the sentence of a step, then its context, after the name of
 * its repository when the list mixes several.
 */
function StepBody({ line, named }: { line: StepLine; named: boolean }) {
  const { step } = line
  return (
    <div className="next-step-text">
      <p className="next-step-title">
        <StatusPill tone={step.pill.tone}>
          {step.pill.symbol && (
            <span aria-hidden="true">{step.pill.symbol} </span>
          )}
          {step.pill.label}
        </StatusPill>{' '}
        {step.text}
      </p>
      {(named || step.context) && (
        <p className="next-step-context muted">
          {[named ? line.repository : undefined, step.context]
            .filter(Boolean)
            .join('\u00a0· ')}
        </p>
      )}
      {step.detail && <p className="muted">{step.detail}</p>}
    </div>
  )
}
