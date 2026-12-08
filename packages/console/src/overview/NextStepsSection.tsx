import { useEffect, useId, useState } from 'react'
import { parseNextSteps, type NextStepList } from '@compadr/format'
import type { PortalOverview, RepositoryOverview } from '../portal.ts'
import { Button, Card, StatusPill } from '../ui/index.ts'
import {
  FirstRecordButton,
  type FirstRecordAction,
} from './FirstRecordButton.tsx'
import { fetchNextSteps } from './next-steps.ts'
import {
  nextStepTexts,
  noStepText,
  type StepAction,
  type StepText,
} from './next-step-text.ts'

type StepsState =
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
  /** Reads the steps of a report, or null when the server gives none. */
  loadSteps?: (reportId: string) => Promise<NextStepList | null>
  /** Opens a view of a repository, on a decision when the step names one. */
  onAction: (reportId: string, action: StepAction) => void
  /**
   * Writes the first record in a draft, or undefined when the server does
   * not accept it. The step of a first record then shows no button for it.
   */
  firstRecord?: FirstRecordAction
}

/**
 * The next steps of each repository, then the repositories whose report
 * cannot be read. The section shows the steps that the server gives, and
 * computes none of them.
 */
export function NextStepsSection({
  overview,
  loadSteps = readSteps,
  onAction,
  firstRecord,
}: NextStepsSectionProps) {
  // The steps read for one overview. A new overview, after a new report,
  // reads them again, and shows them as loading until then.
  const [loaded, setLoaded] = useState<{
    overview: PortalOverview
    steps: Record<string, StepsState>
  }>({ overview, steps: {} })
  const steps = loaded.overview === overview ? loaded.steps : {}
  const titleId = useId()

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

  return (
    <section aria-labelledby={titleId}>
      <h2 className="section-title" id={titleId}>
        Next steps
      </h2>
      {/* One card per repository: each one has its own first step. */}
      {overview.repositories.map(r => (
        <Card key={r.reportId} title={r.name}>
          <RepositorySteps
            reportId={r.reportId}
            firstRecord={firstRecord}
            name={r.name}
            state={
              stepsInOverview(r) ?? steps[r.reportId] ?? { state: 'loading' }
            }
            onAction={action => onAction(r.reportId, action)}
          />
        </Card>
      ))}
      {overview.problems.map(p => (
        <Card key={p.reportId} title={p.reportId}>
          <p>
            The report of {p.reportId} cannot be read, so Compadr cannot give
            its steps: {p.message}
          </p>
        </Card>
      ))}
    </section>
  )
}

function RepositorySteps({
  reportId,
  firstRecord,
  name,
  state,
  onAction,
}: {
  reportId: string
  firstRecord: FirstRecordAction | undefined
  name: string
  state: StepsState
  onAction: (action: StepAction) => void
}) {
  if (state.state === 'loading') {
    return <p className="muted">Loading the steps of {name}…</p>
  }
  if (state.state === 'error') {
    return (
      <p role="alert">
        The steps of {name} cannot be loaded: {state.message}
      </p>
    )
  }
  if (state.list === null) {
    return (
      <p className="muted">The server does not give the steps of {name}.</p>
    )
  }
  const texts = nextStepTexts(state.list)
  if (texts.length === 0) return <p>{noStepText(name)}</p>
  return (
    <ol className="next-steps-list">
      {texts.map((step, i) => (
        <li key={i}>
          {step.blocking ? (
            // The live region sits inside the item, so that the list keeps
            // only list items.
            <div role="status">
              <StepBody step={step} onAction={onAction} />
            </div>
          ) : (
            <StepBody step={step} onAction={onAction} />
          )}
          {step.firstRecord && firstRecord && (
            <>
              {' '}
              <FirstRecordButton
                reportId={reportId}
                action={firstRecord}
                onWritten={() =>
                  onAction({ view: 'draft', label: 'Open the draft' })
                }
              />
            </>
          )}
        </li>
      ))}
    </ol>
  )
}

/** The pill, the text, the sentence of the server and the button of a step. */
function StepBody({
  step,
  onAction,
}: {
  step: StepText
  onAction: (action: StepAction) => void
}) {
  return (
    <>
      {step.pill && (
        <>
          <StatusPill tone={step.pill.tone}>{step.pill.label}</StatusPill>{' '}
        </>
      )}
      {step.text}
      {step.detail && <p className="muted">{step.detail}</p>}
      {step.action && (
        <>
          {' '}
          <Button size="small" onClick={() => onAction(step.action!)}>
            {step.action.label}
          </Button>
        </>
      )}
    </>
  )
}
