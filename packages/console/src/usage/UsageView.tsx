import { useEffect, useId, useState } from 'react'
import { RETRY_DELAYS, withRetry } from '../retry.ts'
import type { PortalSource, UsageInfo } from '../portal.ts'
import { NO_PERSON, readByLogin } from './logins.ts'

type Loadable<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

const numbers = new Intl.NumberFormat('en-US')

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const KINDS: Record<string, string> = {
  check: 'Semantic check',
  consolidate: 'Rules in force',
  plain: 'Plain language',
  draft: 'Drafted decisions',
  accept: 'Acceptance',
}

/** The name of a month, from YYYY-MM. */
function monthName(month: string): string {
  const [year, index] = month.split('-').map(Number)
  return new Date(Date.UTC(year!, index! - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** Rows of a count by key, the largest first. */
function rows(counts: Record<string, number>): [string, number][] {
  return Object.entries(counts).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  )
}

/** A count of credits, such as "1 credit" or "180 credits". */
function credits(count: number): string {
  return `${numbers.format(count)} ${count === 1 ? 'credit' : 'credits'}`
}

/**
 * The AI credits of the month, for the administrators: the volume that the
 * license includes, the credits that the prepaid packs hold when the service
 * gives them, the cap, the credits used by kind, by repository and, when
 * the service counts them, by person.
 * An administrator sets the cap; the assist service stops at it.
 */
export function UsageView({
  portal,
  onChange,
  delays = RETRY_DELAYS,
}: {
  portal: PortalSource
  /** Called once the service holds a new cap or a new setting. */
  onChange?: () => void
  /** Waits before each new attempt of a failed read. */
  delays?: readonly number[]
}) {
  const [usage, setUsage] = useState<Loadable<UsageInfo | null>>({
    state: 'loading',
  })
  const [cap, setCap] = useState('')
  const [failure, setFailure] = useState<string>()
  const [busy, setBusy] = useState(false)
  const capId = useId()

  useEffect(() => {
    let active = true
    withRetry(
      () => portal.usage(),
      () => active,
      delays
    ).then(
      value => {
        if (!active) return
        setUsage({ state: 'ready', value })
        if (value !== null) setCap(String(value.cap))
      },
      (error: unknown) =>
        active && setUsage({ state: 'error', message: errorMessage(error) })
    )
    return () => {
      active = false
    }
  }, [portal, delays])

  if (usage.state === 'loading') {
    return <p className="content-note">Loading the AI credits…</p>
  }
  if (usage.state === 'error') {
    return (
      <p className="content-note" role="alert">
        The AI credits cannot be loaded: {usage.message}
      </p>
    )
  }
  if (usage.value === null) {
    return (
      <p className="content-note">
        This portal does not ask the assist service. Set COMPADR_ASSIST_URL and
        COMPADR_ASSIST_TOKEN to offer the plain language of a record and the
        drafting of a decision.
      </p>
    )
  }
  const value = usage.value
  const packs = value.packBalance
  const byLogin = readByLogin(value.byLogin)

  function saveOutcomes(on: boolean) {
    setBusy(true)
    setFailure(undefined)
    portal
      .setUsageOutcomes(on)
      .then(
        updated => {
          setUsage({ state: 'ready', value: updated })
          onChange?.()
        },
        (error: unknown) => setFailure(errorMessage(error))
      )
      .finally(() => setBusy(false))
  }

  function save(next: number | null) {
    setBusy(true)
    setFailure(undefined)
    portal
      .setUsageCap(next)
      .then(
        updated => {
          setUsage({ state: 'ready', value: updated })
          setCap(String(updated.cap))
          onChange?.()
        },
        (error: unknown) => setFailure(errorMessage(error))
      )
      .finally(() => setBusy(false))
  }

  const digits = cap.trim()
  const typed =
    /^\d+$/.test(digits) && Number.isSafeInteger(Number(digits))
      ? Number(digits)
      : null
  return (
    <div className="usage">
      <p className="content-note">
        {monthName(value.month)}: {numbers.format(value.used)} of{' '}
        {credits(value.cap)} used. The license includes{' '}
        {credits(value.included)} each month. At the cap, Compadr no longer asks
        the assist service, and the pages and the checks show a notice.
      </p>
      {packs !== undefined && (
        <p className="content-note">
          {packs === 0
            ? 'The organization holds no pack of credits.'
            : `The packs of credits hold ${credits(packs)}.`}{' '}
          Each call takes its credits from the included volume of the month
          first, then from the packs.
        </p>
      )}
      <form
        className="queue-filters"
        onSubmit={event => {
          event.preventDefault()
          if (typed !== null) save(typed)
        }}
      >
        <label htmlFor={capId}>Cap of the month</label>
        <input
          id={capId}
          className="select"
          type="number"
          min={0}
          step={1}
          inputMode="numeric"
          value={cap}
          onChange={event => setCap(event.target.value)}
        />
        <button
          type="submit"
          className="close"
          disabled={busy || typed === null || typed === value.cap}
        >
          Set the cap
        </button>
        {value.capSet && (
          <button
            type="button"
            className="close"
            disabled={busy}
            onClick={() => save(null)}
          >
            Remove the cap
          </button>
        )}
      </form>
      <p className="hint">
        {!value.capSet
          ? packs === undefined
            ? 'No administrator set a cap. The cap equals the included volume of the month.'
            : 'No administrator set a cap. The cap equals the included volume of the month and the credits of the packs.'
          : value.cap <= value.included
            ? 'An administrator set this cap, within the included volume of the month.'
            : packs === undefined
              ? 'An administrator set this cap, above the included volume of the month.'
              : 'An administrator set this cap. Beyond the included volume of the month, the calls take their credits from the prepaid packs, up to this cap.'}{' '}
        Nothing is billed after the use of the credits.
      </p>
      {typeof value.outcomes === 'boolean' && (
        <OutcomeSignal
          on={value.outcomes}
          busy={busy}
          onChange={saveOutcomes}
        />
      )}
      {failure && (
        <p className="notice" role="alert">
          {failure}
        </p>
      )}
      <UsageTable
        caption="By kind"
        heading="Kind"
        rows={rows(value.byKind).map(([kind, credits]) => [
          KINDS[kind] ?? kind,
          credits,
        ])}
      />
      <UsageTable
        caption="By repository"
        heading="Repository"
        rows={rows(value.byRepository)}
      />
      {byLogin !== null && (
        <UsageTable
          caption="By person"
          heading="GitHub account"
          rows={byLogin.map(({ login, credits }) => [
            login ?? NO_PERSON,
            credits,
          ])}
        />
      )}
    </div>
  )
}

/**
 * The setting of the outcome signal: whether Compadr tells the assist
 * service what became of each suggestion, without its content.
 */
function OutcomeSignal({
  on,
  busy,
  onChange,
}: {
  on: boolean
  busy: boolean
  onChange: (on: boolean) => void
}) {
  const id = useId()
  return (
    <div className="usage-outcomes">
      <label htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          checked={on}
          disabled={busy}
          onChange={event => onChange(event.target.checked)}
        />{' '}
        Send the outcome of each suggestion
      </label>
      <p className="hint">
        Compadr tells the assist service whether a person saw a suggestion.
        Where the server publishes the drafts itself, Compadr also tells whether
        a person published a drafted record or discarded it. The outcome names
        the suggestion by the hash of its request, and holds no code and no text
        of a record. The service uses these outcomes to measure the quality of
        each version. When an administrator turns the signal off, the service
        deletes the outcomes that it recorded for this account.
      </p>
    </div>
  )
}

function UsageTable({
  caption,
  heading,
  rows,
}: {
  caption: string
  heading: string
  rows: [string, number][]
}) {
  if (rows.length === 0) return null
  return (
    <div className="table-wrap">
      <table className="signals">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{heading}</th>
            <th scope="col">Credits</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, credits]) => (
            <tr key={name}>
              <td>{name}</td>
              <td>{numbers.format(credits)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
