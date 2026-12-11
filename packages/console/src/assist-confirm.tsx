import { useEffect, useId, useState, type ReactNode } from 'react'
import type { EstimateAnswer } from './assist.ts'
import { count } from './format.ts'
import { AssistButton, AssistSpark, Button, Dialog } from './ui/index.ts'
import './assist-confirm.css'

/**
 * Who manages the AI credits on this server, for a call that the credits
 * left do not cover: the person, with the address of their page and the
 * way to show it in place, or an administrator. Undefined on a console
 * without a portal.
 */
export type CreditsManager =
  { href: string; manage: () => void } | 'administrator'

type Shown = EstimateAnswer | { state: 'loading' }

/**
 * The dialog that a person confirms before a call to the assist service.
 * It reads the cost when it opens, never before, and shows the values of
 * the server as they are: it computes and compares no credits. The call
 * starts only on the confirmation.
 */
export function AssistConfirm({
  open,
  onClose,
  onConfirm,
  onBlocked,
  title,
  description,
  action,
  step,
  subject = 'change',
  quote,
  credits,
  local = false,
}: {
  open: boolean
  /** Cancel, Escape or a click outside: no call starts. */
  onClose: () => void
  /** The person confirmed: the caller closes the dialog and calls. */
  onConfirm: () => void
  /** The server says that the call cannot be made, and why. */
  onBlocked?: (
    answer: Extract<EstimateAnswer, { state: 'excluded' | 'waiting' }>
  ) => void
  title: ReactNode
  /** What the call does and what leaves the machine. */
  description: ReactNode
  /** The label of the confirmation, such as "Suggest the record". */
  action: string
  /** What the server does while it reads the cost. */
  step?: string
  /** What the call reads, in the sentence of an answer already kept. */
  subject?: 'change' | 'record'
  /** Reads the cost. Without it, the server gives none. */
  quote?: () => Promise<EstimateAnswer>
  credits?: CreditsManager
  /**
   * Whether the server says it is the console on a workstation: only then
   * does the dialog name the setting of that console.
   */
  local?: boolean
}) {
  const [read, setRead] = useState<Shown>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const whyId = useId()

  useEffect(() => {
    if (!open || quote === undefined) return
    // The answer of a dialog that closed, or of an earlier attempt, is
    // ignored, and the next opening starts without a cost.
    let active = true
    quote().then(
      answer => {
        if (active) setRead(answer)
      },
      () => {
        if (active) setRead({ state: 'unavailable' })
      }
    )
    return () => {
      active = false
      setRead({ state: 'loading' })
    }
    // The dialog reads the cost once per opening and per new attempt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, attempt])

  const shown: Shown = quote === undefined ? { state: 'none' } : read
  const blocked = shown.state === 'excluded' || shown.state === 'waiting'
  const close = () => {
    if (blocked) onBlocked?.(shown)
    onClose()
  }

  const estimate = shown.state === 'known' ? shown.estimate : undefined
  const short =
    estimate !== undefined && !estimate.replay && estimate.sufficient === false
  const waits = shown.state === 'loading'
  const cost =
    estimate === undefined
      ? null
      : estimate.replay
        ? 'no credit'
        : count(estimate.credits, 'credit')

  return (
    <Dialog
      open={open}
      onClose={close}
      kicker={
        <>
          <AssistSpark />
          Assist service
        </>
      }
      title={title}
      description={description}
      actions={
        blocked ? (
          <Button onClick={close}>Close</Button>
        ) : (
          <>
            <Button onClick={close}>Cancel</Button>
            {shown.state === 'unavailable' && (
              <Button onClick={() => setAttempt(value => value + 1)}>
                Try again
              </Button>
            )}
            <AssistButton
              emphasis="solid"
              aria-disabled={waits || short ? true : undefined}
              aria-describedby={waits || short ? whyId : undefined}
              onClick={onConfirm}
            >
              {action}
              {cost !== null && !short && (
                <>
                  {' '}
                  <span className="assist-confirm-cost">· {cost}</span>
                </>
              )}
            </AssistButton>
            {waits && (
              <span id={whyId} className="assist-confirm-why">
                The cost is loading.
              </span>
            )}
          </>
        )
      }
    >
      <div role="status" className="assist-confirm-status">
        {waits && (
          <>
            <dl className="assist-confirm-facts" aria-hidden="true">
              <dt>Estimated cost</dt>
              <dd>
                <span className="assist-confirm-skeleton" />
              </dd>
              <dt>Credits left this month</dt>
              <dd>
                <span className="assist-confirm-skeleton" />
              </dd>
            </dl>
            {step !== undefined && (
              <p className="assist-confirm-step">
                <span className="ui-assist-spinner" aria-hidden="true" />
                {step}
              </p>
            )}
          </>
        )}
        {estimate !== undefined && (
          <dl className="assist-confirm-facts">
            <dt>Estimated cost</dt>
            {estimate.replay ? (
              <>
                <dd className="assist-confirm-free">No credit</dd>
                <dd className="assist-confirm-wide">
                  The assist service keeps an answer for this {subject}. This
                  call uses no credit.
                </dd>
              </>
            ) : (
              <>
                <dd>{count(estimate.credits, 'credit')}</dd>
                {estimate.remaining !== null && (
                  <>
                    <dt>Credits left this month</dt>
                    <dd>{count(estimate.remaining, 'credit')}</dd>
                  </>
                )}
              </>
            )}
          </dl>
        )}
        {short && (
          <p id={whyId} className="assist-confirm-message assist-confirm-stop">
            The credits left do not cover this call.
            {credits === 'administrator' &&
              ' An administrator of the portal manages the AI credits.'}
            {typeof credits === 'object' && (
              <>
                {' '}
                <a
                  className="assist-confirm-link"
                  href={credits.href}
                  onClick={event => {
                    // A plain click shows the page in place. Another one,
                    // such as a click with a modifier key, is left to the
                    // browser, which opens the address in a new tab.
                    if (
                      event.button !== 0 ||
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey
                    ) {
                      return
                    }
                    event.preventDefault()
                    onClose()
                    credits.manage()
                  }}
                >
                  Manage the AI credits
                </a>
              </>
            )}
          </p>
        )}
        {shown.state === 'unavailable' && (
          <p className="assist-confirm-message assist-confirm-warn">
            The cost cannot be read now. The assist service refuses a call
            beyond the credits left.
          </p>
        )}
        {shown.state === 'none' && (
          <p className="assist-confirm-message assist-confirm-info">
            {local
              ? 'This console asks the assist service that COMPADR_ASSIST_URL names. It gives no cost here.'
              : 'This server gives no cost for this call.'}
          </p>
        )}
        {blocked && (
          <p className="assist-confirm-message assist-confirm-info">
            {shown.message.charAt(0).toUpperCase()}
            {shown.message.slice(1)}
            {/[.!?]$/.test(shown.message) ? '' : '.'}
          </p>
        )}
      </div>
    </Dialog>
  )
}
