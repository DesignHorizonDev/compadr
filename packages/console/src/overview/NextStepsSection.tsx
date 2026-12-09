import { useEffect, useState } from 'react'
import { parseNextSteps, type NextStepList } from '@compadr/format'
import type { PortalOverview, RepositoryOverview } from '../portal.ts'
import { Button, Card, StatusPill } from '../ui/index.ts'
import {
  FirstRecordButton,
  type FirstRecordAction,
} from './FirstRecordButton.tsx'
import { fetchNextSteps } from './next-steps.ts'
import { useServedView } from '../served-views.ts'
import type { ViewId } from '../views.ts'
import type { AcceptedInDraft } from '../decisions/DecisionsView.tsx'
import {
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
  /** The decisions that the current draft accepts, for its repository. */
  draft?: AcceptedInDraft
}

/** The acceptances of the draft, when it starts from this report. */
export function draftOf(
  draft: AcceptedInDraft | undefined,
  reportId: string
): DraftAcceptance | undefined {
  return draft?.baseReportId === reportId ? draft : undefined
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
  served: (view: ViewId) => boolean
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
        text: 'Compadr is reading the steps of this repository.',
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
  const texts = nextStepTexts(state.list, draft, served)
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
  served?: (view: ViewId) => boolean
): StepText | undefined {
  if (state?.state !== 'ready' || state.list === null) return undefined
  return nextStepTexts(state.list, draft, served)
    .filter(step => step.action !== null)
    .sort((a, b) => a.rank - b.rank)[0]
}

export function NextStepsSection({
  overview,
  steps,
  onAction,
  firstRecord,
  draft,
}: NextStepsSectionProps) {
  const served = useServedView()
  const lines = [
    ...overview.repositories.flatMap(r =>
      repositoryLines(
        r.reportId,
        r.name,
        steps[r.reportId] ?? { state: 'loading' },
        draftOf(draft, r.reportId),
        served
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
  const firstAction = lines.find(line => line.step.action !== null)

  return (
    <Card
      title={
        <>
          Next steps <span className="tab-count">{lines.length}</span>
        </>
      }
      description="The most useful action first"
      flush
    >
      <ol className="next-steps-list">
        {lines.map(line => (
          <li key={line.key} className="next-step">
            {line.step.blocking || line.alert ? (
              // The live region sits inside the item, so that the list keeps
              // only list items.
              <div role={line.alert ? 'alert' : 'status'}>
                <StepBody line={line} />
              </div>
            ) : (
              <StepBody line={line} />
            )}
            {(line.step.action || (line.step.firstRecord && firstRecord)) && (
              <div className="next-step-actions">
                {line.step.method && (
                  <span className="ui-tag">
                    {line.step.method === 'ai' ? 'AI' : 'Automatic'}
                  </span>
                )}
                {line.step.firstRecord && firstRecord && (
                  <FirstRecordButton
                    reportId={line.reportId}
                    action={firstRecord}
                    onWritten={() =>
                      onAction(line.reportId, {
                        view: 'draft',
                        label: 'Open the draft',
                      })
                    }
                  />
                )}
                {line.step.action && (
                  <Button
                    size="small"
                    variant={line === firstAction ? 'primary' : 'secondary'}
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
              </div>
            )}
          </li>
        ))}
      </ol>
    </Card>
  )
}

/** The pill and the sentence of a step, then its repository and context. */
function StepBody({ line }: { line: StepLine }) {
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
      <p className="next-step-context muted">
        {line.repository}
        {step.context && `\u00a0· ${step.context}`}
      </p>
      {step.detail && <p className="muted">{step.detail}</p>}
    </div>
  )
}
