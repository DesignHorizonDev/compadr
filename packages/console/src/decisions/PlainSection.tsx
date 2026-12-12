import { useEffect, useId, useState } from 'react'
import type { PlainSuggestion } from '@compadr/format'
import { AssistConfirm, type CreditsManager } from '../assist-confirm.tsx'
import { sentToAssist } from '../local-console.ts'
import type { PlainSource } from '../assist.ts'
import { formatDate } from '../drift/signals.ts'
import { AssistButton } from '../ui/index.ts'

/** A message of the server as a sentence of the page. */
const sentence = (text: string) =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`

type State =
  | { state: 'loading' }
  | { state: 'none' }
  | { state: 'excluded' }
  // The server said why a call cannot be made now. The button stays.
  | { state: 'blocked'; reason: string }
  | { state: 'asking' }
  | { state: 'ready'; value: PlainSuggestion }
  | { state: 'error'; message: string; kept: boolean }

/**
 * The record in plain language, written by the assist service. A version
 * already kept for the record shows at once. Otherwise a person asks for
 * one: the button opens a dialog that gives the cost of a new version, and
 * the call starts on the confirmation. The section asks for no cost before
 * that. The record stays the reference.
 */
export function PlainSection({
  source,
  id,
  decision,
  label,
  credits,
  local,
}: {
  source: PlainSource
  id: string
  decision: number
  /** The name of the decision in the title of the dialog, such as "ADR-0012". */
  label?: string
  /** Who manages the AI credits, for the dialog. */
  credits?: CreditsManager
  /** Whether the server says it is the console on a workstation. */
  local?: boolean
}) {
  const [shown, setShown] = useState<State>({ state: 'loading' })
  const [confirming, setConfirming] = useState(false)
  const headingId = useId()

  useEffect(() => {
    let active = true
    source.cached(id, decision).then(
      value =>
        active &&
        setShown(
          value === null
            ? { state: 'none' }
            : value === 'excluded'
              ? { state: 'excluded' }
              : { state: 'ready', value }
        ),
      (error: unknown) =>
        active &&
        setShown({
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
          kept: true,
        })
    )
    return () => {
      active = false
    }
  }, [source, id, decision])

  const ask = () => {
    // One call at a time: a second confirmation starts nothing.
    if (shown.state === 'asking') return
    setConfirming(false)
    setShown({ state: 'asking' })
    source.read(id, decision).then(
      value => setShown({ state: 'ready', value }),
      (error: unknown) =>
        setShown({
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
          kept: false,
        })
    )
  }

  if (shown.state === 'loading') return null
  return (
    <section className="findings plain-section" aria-labelledby={headingId}>
      <h3 id={headingId} className="rules-title">
        In plain language
      </h3>
      {shown.state === 'excluded' ? (
        <p className="hint">
          This record stays in the repository: assist.exclude of compadr.yml
          names it.
        </p>
      ) : shown.state === 'ready' ? (
        <>
          <p className="tab-hint">
            {shown.value.provenance.model} (
            {shown.value.provenance.promptVersion}) wrote this version on{' '}
            {formatDate(shown.value.provenance.createdAt)}. It may leave out or
            misread a point: the record stays the reference.
          </p>
          <div className="plain-summary">
            {shown.value.summary
              .split(/\n\s*\n/)
              .map(part => part.trim())
              .filter(part => part !== '')
              .map((part, index) => (
                <p key={index}>{part}</p>
              ))}
          </div>
        </>
      ) : (
        <>
          <p className="hint">
            The assist service can write this record in plain language.{' '}
            {sentToAssist('The text of the record', local === true)} The console
            keeps the version until the record changes.
          </p>
          {shown.state === 'error' && (
            <p className="hint plain-alert" role="alert">
              {shown.kept
                ? `The version kept cannot be read: ${shown.message}`
                : `No version: ${shown.message}`}
            </p>
          )}
          {shown.state === 'blocked' && (
            <p className="hint">{sentence(shown.reason)}</p>
          )}
          {shown.state === 'asking' ? (
            // The name of the button is its text: both say that a call runs.
            <AssistButton busy>Asking the assist service…</AssistButton>
          ) : (
            <AssistButton
              aria-haspopup="dialog"
              onClick={() => setConfirming(true)}
            >
              Read in plain language
            </AssistButton>
          )}
          <AssistConfirm
            open={confirming}
            onClose={() => setConfirming(false)}
            onConfirm={ask}
            onBlocked={answer =>
              setShown({ state: 'blocked', reason: answer.message })
            }
            title={`Read ${label ?? 'this record'} in plain language`}
            description={`The assist service writes this record in plain language. ${sentToAssist('The text of the record', local === true)} The record stays the reference.`}
            action="Read in plain language"
            subject="record"
            quote={
              source.quote === undefined
                ? undefined
                : () => source.quote!(id, decision)
            }
            credits={credits}
            local={local}
          />
        </>
      )}
    </section>
  )
}
