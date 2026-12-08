import { useEffect, useState } from 'react'
import type { NextStepList } from '@compadr/format'
import type { PortalOverview } from '../portal.ts'
import { fetchNextSteps } from './next-steps.ts'
import { nextStepTexts, noStepText, type StepAction } from './next-step-text.ts'
import { unservedReason } from './UnservedNote.tsx'

type StepsState =
  | { state: 'loading' }
  | { state: 'ready'; list: NextStepList | null }
  | { state: 'error'; message: string }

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
}

/**
 * The next steps of each repository of the portal, then the repositories
 * whose report cannot give a step.
 */
export function NextStepsSection({
  overview,
  loadSteps = readSteps,
  onAction,
}: NextStepsSectionProps) {
  // The steps read for one overview. A new overview, after a new report,
  // reads them again, and shows them as loading until then.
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

  const unserved = overview.unserved ?? []
  return (
    <section aria-labelledby="next-steps-title">
      <h2 className="section-title" id="next-steps-title">
        Next steps
      </h2>
      <ul className="next-steps">
        {overview.repositories.map(r => (
          <li key={r.reportId}>
            <RepositorySteps
              name={r.name}
              state={steps[r.reportId] ?? { state: 'loading' }}
              onAction={action => onAction(r.reportId, action)}
            />
          </li>
        ))}
        {overview.problems.map(p => (
          <li key={p.reportId}>
            The report of {p.reportId} cannot be read, so Compadr cannot give
            its steps: {p.message}
          </li>
        ))}
        {unserved.map(r => (
          <li key={r.github}>
            The service does not serve <code>{r.github}</code>, so Compadr
            cannot give its steps. {unservedReason(r)}
          </li>
        ))}
      </ul>
    </section>
  )
}

function RepositorySteps({
  name,
  state,
  onAction,
}: {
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
        <li key={i} role={step.blocking ? 'status' : undefined}>
          {step.text}
          {step.action && (
            <>
              {' '}
              <button
                type="button"
                className="signal-title"
                onClick={() => onAction(step.action!)}
              >
                {step.action.label}
              </button>
            </>
          )}
        </li>
      ))}
    </ol>
  )
}
