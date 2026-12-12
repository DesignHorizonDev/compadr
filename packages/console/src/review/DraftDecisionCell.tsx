import { useEffect, useMemo, useState } from 'react'
import {
  keptOutcome,
  type DraftDecisionOutcome,
  type DraftDecisionSource,
  type KeptDraft,
  type KeptOutcome,
} from '../assist.ts'
import { decisionLabel, formatDate } from '../drift/signals.ts'
import { AssistConfirm, type CreditsManager } from '../assist-confirm.tsx'
import { draftNoun, sentToAssist } from '../local-console.ts'
import { AssistButton } from '../ui/index.ts'

// The file name of a record without its folder and `.md`: the label reads
// the date of a record named by its date.
const recordName = (path: string) =>
  path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '')

type State =
  | { state: 'loading' }
  | { state: 'none' }
  | { state: 'excluded' }
  | { state: 'waiting'; reason: string }
  // The server said why a call cannot be made now. The button stays: the
  // reason may be gone at the next request.
  | { state: 'blocked'; reason: string }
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

/** A message of the server as a sentence of the page. */
const sentence = (text: string) =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`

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
 * a person asks for one, and confirms it in a dialog that gives its cost:
 * each suggested record costs. The cell asks for no cost before that. A
 * person reviews the record in the draft before publishing it.
 *
 * With `kept`, the page read what the server keeps for every branch at once,
 * and the cell asks nothing. Without it, the cell asks for its branch. The
 * cell follows what the server keeps until a person asks for a draft.
 */
export function DraftDecisionCell({
  source,
  reportId,
  branch,
  kept,
  prepare,
  credits,
  local,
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
  /** Who manages the AI credits, for the dialog of the call. */
  credits?: CreditsManager
  /** Whether the server says it is the console on a workstation. */
  local?: boolean
}) {
  // What the server keeps: from the list of the page, or read by the cell.
  const listed = useMemo(
    () => (kept === undefined ? undefined : initialOf(kept)),
    [kept]
  )
  const [read, setRead] = useState<State>({ state: 'loading' })
  // What the person asked on this row. It wins over what the server keeps.
  const [own, setOwn] = useState<State>()
  const [confirming, setConfirming] = useState(false)
  const shown = own ?? listed ?? read

  useEffect(() => {
    if (kept !== undefined) return
    let active = true
    source.cached(reportId).then(
      value => active && setRead(shownOf(value)),
      (error: unknown) =>
        active &&
        setRead({ state: 'error', message: message(error), kept: true })
    )
    return () => {
      active = false
    }
  }, [source, reportId, kept])

  const ask = () => {
    setConfirming(false)
    const draft = () => {
      setOwn({ state: 'asking', step: 'service' })
      source.draft(reportId).then(
        value => setOwn({ state: 'ready', value }),
        (error: unknown) =>
          // A refusal of the service and a failure both leave the button:
          // the message of the server tells them apart.
          setOwn({ state: 'error', message: message(error), kept: false })
      )
    }
    if (prepare === undefined) return draft()
    setOwn({ state: 'asking', step: 'report' })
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
  if (shown.state === 'ready') {
    return <Outcome value={shown.value} local={local === true} />
  }
  return (
    <>
      {shown.state === 'error' && (
        <p className="hint draft-alert" role="alert">
          {shown.kept
            ? `The outcome kept cannot be read: ${shown.message}`
            : `No suggested record: ${shown.message}`}
        </p>
      )}
      {shown.state === 'blocked' && (
        <p className="hint draft-step">{sentence(shown.reason)}</p>
      )}
      {shown.state === 'asking' && prepare !== undefined && (
        <p className="hint draft-step" role="status">
          {STEP_LABELS[shown.step]}
        </p>
      )}
      {shown.state === 'asking' ? (
        // The name of the button is its text: both say that a call runs.
        <AssistButton size="small" busy>
          Asking the assist service…
        </AssistButton>
      ) : (
        <AssistButton
          size="small"
          aria-haspopup="dialog"
          aria-label={`Suggest a record from the change of ${branch}`}
          onClick={() => setConfirming(true)}
        >
          <span className="draft-ask-long">
            Suggest a record from this change
          </span>
          <span className="draft-ask-short">Suggest a record</span>
        </AssistButton>
      )}
      <AssistConfirm
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={ask}
        onBlocked={answer =>
          setOwn({ state: 'blocked', reason: answer.message })
        }
        title={`Suggest a record from the change of ${branch}`}
        description={`The assist service reads the change of the branch and suggests a decision record. ${sentToAssist('The change', local === true)} The suggested record goes into a new ${draftNoun(local === true)}.`}
        action="Suggest the record"
        step="Reading the change of the branch…"
        quote={
          source.quote === undefined ? undefined : () => source.quote!(reportId)
        }
        credits={credits}
        local={local}
      />
    </>
  )
}

function Outcome({
  value,
  local,
}: {
  value: DraftDecisionOutcome
  local: boolean
}) {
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
        {result.title} is proposed in the {draftNoun(local)}{' '}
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
