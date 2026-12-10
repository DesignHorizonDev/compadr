import { useEffect, useState } from 'react'
import {
  keptOutcome,
  type DraftDecisionOutcome,
  type DraftDecisionSource,
  type KeptDraft,
  type KeptOutcome,
} from '../assist.ts'
import { decisionLabel, formatDate } from '../drift/signals.ts'
import {
  EstimateCost,
  EstimateRemaining,
  estimateCostOf,
  useEstimate,
} from '../estimate.tsx'

// The file name of a record without its folder and `.md`: the label reads
// the date of a record named by its date.
const recordName = (path: string) =>
  path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '')

type State =
  | { state: 'loading' }
  | { state: 'none' }
  | { state: 'excluded' }
  | { state: 'waiting'; reason: string }
  | { state: 'asking'; step: AskingStep }
  | { state: 'ready'; value: DraftDecisionOutcome }
  | { state: 'error'; message: string; kept: boolean }

/**
 * The steps of a request for a draft that the page drives: the report of
 * the branch, then the assist service. The server reuses the report of the
 * first step in the second.
 */
type AskingStep = 'report' | 'service'

const STEP_LABELS: Record<AskingStep, string> = {
  report: 'Step 1 of 2: loading the report of the branch.',
  service: 'Step 2 of 2: the assist service suggests a record.',
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/** The state that the page shows for what the server keeps. */
function shownOf(value: KeptOutcome): State {
  return value === null
    ? { state: 'none' }
    : value === 'excluded'
      ? { state: 'excluded' }
      : 'waiting' in value
        ? { state: 'waiting', reason: value.waiting }
        : { state: 'ready', value }
}

/** The state of a branch from the list of the page, before any request. */
function initialOf(kept: KeptDraft | undefined): State {
  if (kept === undefined) return { state: 'loading' }
  try {
    return shownOf(keptOutcome(kept))
  } catch (error) {
    return { state: 'error', message: message(error), kept: true }
  }
}

/**
 * The record that the assist service drafts from the change of a branch. An
 * outcome already kept for the commit of the branch shows at once. Otherwise
 * a person asks for one: each suggested record costs. A person reviews the record in the
 * local draft before publishing it.
 *
 * With `kept`, the page read what the server keeps for every branch at once,
 * and the cell asks nothing. Without it, the cell asks for its branch.
 */
export function DraftDecisionCell({
  source,
  reportId,
  branch,
  kept,
  prepare,
}: {
  source: DraftDecisionSource
  reportId: string
  branch: string
  kept?: KeptDraft
  /**
   * Reads the report of the branch before the request, so that the page
   * can say which step runs. Without it, the request is one step.
   */
  prepare?: () => Promise<unknown>
}) {
  const [shown, setShown] = useState<State>(() => initialOf(kept))
  // A cost only matters while a person can still ask for a draft.
  const asks = shown.state === 'none' || shown.state === 'error'
  const estimate = useEstimate(
    reportId,
    asks && source.estimate ? () => source.estimate!(reportId) : undefined
  )

  useEffect(() => {
    if (kept !== undefined) return
    let active = true
    source.cached(reportId).then(
      value => active && setShown(shownOf(value)),
      (error: unknown) =>
        active &&
        setShown({ state: 'error', message: message(error), kept: true })
    )
    return () => {
      active = false
    }
  }, [source, reportId, kept])

  const ask = () => {
    const draft = () => {
      setShown({ state: 'asking', step: 'service' })
      source.draft(reportId).then(
        value => setShown({ state: 'ready', value }),
        (error: unknown) =>
          setShown({ state: 'error', message: message(error), kept: false })
      )
    }
    if (prepare === undefined) return draft()
    setShown({ state: 'asking', step: 'report' })
    // A report that fails to load fails the draft too, which says why.
    prepare().then(draft, draft)
  }

  if (shown.state === 'loading') return null
  if (shown.state === 'excluded') {
    return (
      <p className="hint">
        Every file of the change stays in the repository: assist.exclude of
        compadr.yml names it.
      </p>
    )
  }
  if (shown.state === 'waiting') {
    // The service is not asked until a person handles that draft.
    return (
      <p className="hint">
        {shown.reason.charAt(0).toUpperCase()}
        {shown.reason.slice(1)}.
      </p>
    )
  }
  if (shown.state === 'ready') return <Outcome value={shown.value} />
  return (
    <>
      {shown.state === 'error' && (
        <p className="hint" role="alert">
          {shown.kept
            ? `The outcome kept cannot be read: ${shown.message}`
            : `No suggested record: ${shown.message}`}
        </p>
      )}
      {shown.state === 'asking' && prepare !== undefined && (
        <p className="hint" role="status">
          {STEP_LABELS[shown.step]}
        </p>
      )}
      <button
        type="button"
        className="close"
        disabled={shown.state === 'asking'}
        onClick={ask}
        aria-label={`Suggest a record from the change of ${branch}${estimateCostOf(estimate) === null ? '' : `, ${estimateCostOf(estimate)}`}`}
      >
        {shown.state === 'asking' ? (
          'Asking the assist service…'
        ) : (
          <>
            Suggest a record from this change
            <EstimateCost estimate={estimate} />
          </>
        )}
      </button>
      <EstimateRemaining estimate={estimate} />
    </>
  )
}

function Outcome({ value }: { value: DraftDecisionOutcome }) {
  const { result } = value
  const written = `${value.model} (${value.promptVersion}) answered on ${formatDate(value.createdAt)}.`
  if (result.kind === 'not-needed') {
    return (
      <>
        <p>The change needs no new record: {result.reason}</p>
        <p className="signal-target muted">{written}</p>
      </>
    )
  }
  const points = [
    ...value.problems.map(p => p.message),
    ...(value.excluded.length > 0
      ? [
          `Left out of the request, as assist.exclude asks: ${value.excluded.join(', ')}.`,
        ]
      : []),
    ...result.notes,
  ]
  return (
    <>
      <p>
        <code>
          {decisionLabel({
            number: result.number,
            name: recordName(result.path),
          })}
        </code>{' '}
        {result.title} is proposed in the local draft{' '}
        <code>{result.draft}</code>. Review it on the Draft changes page, then
        publish it: its pull request goes into the branch.
      </p>
      <p className="signal-target muted">{written}</p>
      {points.length > 0 && (
        <details>
          <summary>Points to check ({points.length})</summary>
          <ul>
            {points.map((point, index) => (
              <li key={index}>{point}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}
