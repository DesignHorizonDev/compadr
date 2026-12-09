import { useEffect, useId, useMemo, useState } from 'react'
import { RETRY_DELAYS, withRetry } from '../retry.ts'
import type { PortalSource, UsageInfo } from '../portal.ts'
import { CreditsBar } from '../account/AccountSummary.tsx'
import { Button, Card, DataTable, type DataColumn } from '../ui/index.ts'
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
  // The failure of the last setting, shown in the card of that setting.
  const [failure, setFailure] = useState<{
    setting: 'cap' | 'outcomes'
    message: string
  }>()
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
        (error: unknown) =>
          setFailure({ setting: 'outcomes', message: errorMessage(error) })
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
        (error: unknown) =>
          setFailure({ setting: 'cap', message: errorMessage(error) })
      )
      .finally(() => setBusy(false))
  }

  const digits = cap.trim()
  const typed =
    /^\d+$/.test(digits) && Number.isSafeInteger(Number(digits))
      ? Number(digits)
      : null
  const capNote = !value.capSet
    ? packs === undefined
      ? 'No administrator set a cap. The cap equals the included volume of the month.'
      : 'No administrator set a cap. The cap equals the included volume of the month and the credits of the packs.'
    : value.cap <= value.included
      ? 'An administrator set this cap, within the included volume of the month.'
      : packs === undefined
        ? 'An administrator set this cap, above the included volume of the month.'
        : 'An administrator set this cap. Beyond the included volume of the month, the calls take their credits from the prepaid packs, up to this cap.'
  const breakdowns: {
    title: string
    heading: string
    rows: [string, number][]
  }[] = [
    {
      title: 'By kind',
      heading: 'Kind',
      rows: rows(value.byKind).map(([kind, credits]) => [
        KINDS[kind] ?? kind,
        credits,
      ]),
    },
    {
      title: 'By repository',
      heading: 'Repository',
      rows: rows(value.byRepository),
    },
    ...(byLogin === null
      ? []
      : [
          {
            title: 'By person',
            heading: 'GitHub account',
            rows: byLogin.map(
              ({ login, credits }) =>
                [login ?? NO_PERSON, credits] as [string, number]
            ),
          },
        ]),
  ]
  return (
    <div className="ui-cards usage">
      <Card
        title="This month"
        description={`The credits that the assist service used in ${monthName(value.month)}`}
      >
        <div className="account-credits large">
          <p>
            <span>AI credits this month</span>
            <span>
              {numbers.format(value.used)} of {credits(value.cap)}
            </span>
          </p>
          <CreditsBar usage={value} />
        </div>
        <p className="content-note">
          The license includes {credits(value.included)} each month. At the cap,
          Compadr no longer asks the assist service, and the pages and the
          checks show a notice.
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
      </Card>
      <Card
        title="Monthly cap"
        description={`${capNote} Nothing is billed after the use of the credits.`}
      >
        <form
          className="ui-form-row"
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
          <Button
            type="submit"
            variant="primary"
            disabled={busy || typed === null || typed === value.cap}
          >
            Set the cap
          </Button>
          {value.capSet && (
            <Button disabled={busy} onClick={() => save(null)}>
              Remove the cap
            </Button>
          )}
        </form>
        {failure?.setting === 'cap' && (
          <p className="notice" role="alert">
            {failure.message}
          </p>
        )}
      </Card>
      {typeof value.outcomes === 'boolean' && (
        <OutcomeSignal
          on={value.outcomes}
          busy={busy}
          onChange={saveOutcomes}
          failure={
            failure?.setting === 'outcomes' ? failure.message : undefined
          }
        />
      )}
      <div className="ui-cards-pair">
        {breakdowns
          .filter(breakdown => breakdown.rows.length > 0)
          .map(breakdown => (
            <UsageTable key={breakdown.title} {...breakdown} />
          ))}
      </div>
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
  failure,
}: {
  on: boolean
  busy: boolean
  onChange: (on: boolean) => void
  /** Why the last change of the signal failed. */
  failure?: string
}) {
  const id = useId()
  return (
    <Card
      title="Outcome signal"
      description="What became of each suggestion, without its content"
    >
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
      {failure && (
        <p className="notice" role="alert">
          {failure}
        </p>
      )}
      <p className="hint">
        Compadr tells the assist service whether a person saw a suggestion.
        Where the server publishes the drafts itself, Compadr also tells whether
        a person published a drafted record or discarded it. The outcome names
        the suggestion by the hash of its request, and holds no code and no text
        of a record. The service uses these outcomes to measure the quality of
        each version. When an administrator turns the signal off, the service
        deletes the outcomes that it recorded for this account.
      </p>
    </Card>
  )
}

const USAGE_COLUMNS = (heading: string): DataColumn<[string, number]>[] => [
  { id: 'name', header: heading, value: ([name]) => name, hideable: false },
  {
    id: 'credits',
    header: 'Credits',
    value: ([, credits]) => credits,
    cell: ([, credits]) => numbers.format(credits),
    align: 'end',
    hideable: false,
    width: 100,
  },
]

function UsageTable({
  title,
  heading,
  rows,
}: {
  title: string
  heading: string
  rows: [string, number][]
}) {
  const columns = useMemo(() => USAGE_COLUMNS(heading), [heading])
  return (
    <Card title={title} flush>
      <DataTable
        label={title}
        rows={rows}
        columns={columns}
        rowId={([name]) => name}
      />
    </Card>
  )
}
