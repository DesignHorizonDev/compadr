import { useEffect, useState } from 'react'
import { formatDate } from '../drift/signals.ts'
import { count } from '../format.ts'
import type {
  PortalSource,
  PublicationRules,
  RepositoryRule,
} from '../portal.ts'

type Loadable<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Where the number of a repository comes from, as the page says it. */
function sourceLabel(rule: RepositoryRule): string {
  switch (rule.source) {
    case 'setting': {
      const by = rule.setBy === null ? '' : ` by ${rule.setBy}`
      const at = rule.setAt === null ? '' : ` on ${formatDate(rule.setAt)}`
      return `Set${by}${at}`
    }
    case 'configuration':
      return 'Configuration of the portal'
    case 'default':
      return 'Default'
  }
}

/**
 * The approvals that each repository requires before a person publishes a
 * draft, as the portal serves them. Every person reads them; an
 * administrator changes them. A portal without the rules shows nothing.
 */
export function PublicationRulesPanel({
  portal,
  admin,
}: {
  portal: PortalSource
  admin: boolean
}) {
  const [rules, setRules] = useState<Loadable<PublicationRules | null>>({
    state: 'loading',
  })
  const [failure, setFailure] = useState<string>()
  const [busy, setBusy] = useState<string>()

  useEffect(() => {
    let active = true
    portal.publicationRules().then(
      value => active && setRules({ state: 'ready', value }),
      (error: unknown) =>
        active && setRules({ state: 'error', message: errorMessage(error) })
    )
    return () => {
      active = false
    }
  }, [portal])

  if (rules.state === 'loading') return null
  if (rules.state === 'error') {
    return (
      <section className="publication-rules" aria-label="Publication rules">
        <h2 className="section-title">Publication rules</h2>
        <p className="content-note" role="alert">
          The rules of publication cannot be loaded: {rules.message}
        </p>
      </section>
    )
  }
  if (rules.value === null) return null
  const value = rules.value

  function change(repository: string, call: () => Promise<PublicationRules>) {
    setBusy(repository)
    setFailure(undefined)
    call()
      .then(
        updated => setRules({ state: 'ready', value: updated }),
        (error: unknown) => setFailure(errorMessage(error))
      )
      .finally(() => setBusy(undefined))
  }

  return (
    <section className="publication-rules" aria-label="Publication rules">
      <h2 className="section-title">Publication rules</h2>
      <p className="content-note">
        A draft is published once it has the approvals that its repository
        requires. Your organization has {count(value.editors, 'editor')}.
        Without another rule, a repository requires{' '}
        {count(value.defaultApprovals, 'approval')}.
        {admin ? '' : ' An administrator changes the rules.'}
      </p>
      {failure && (
        <p className="notice" role="alert">
          {failure}
        </p>
      )}
      <div className="table-wrap">
        <table className="signals" aria-label="Approvals by repository">
          <thead>
            <tr>
              <th scope="col">Repository</th>
              <th scope="col">Approvals</th>
              <th scope="col">Rule</th>
              {admin && <th scope="col">Change</th>}
            </tr>
          </thead>
          <tbody>
            {value.repositories.map(rule => (
              <tr key={rule.repository}>
                <td>
                  <code>{rule.repository}</code>
                </td>
                <td>{rule.approvals}</td>
                <td className="muted">{sourceLabel(rule)}</td>
                {admin && (
                  <td>
                    <RuleForm
                      // A new key starts the field from the rule served now.
                      key={`${rule.source}:${rule.approvals}`}
                      rule={rule}
                      disabled={busy !== undefined}
                      onSet={approvals =>
                        change(rule.repository, () =>
                          portal.setPublicationRule(rule.repository, approvals)
                        )
                      }
                      onRemove={() =>
                        change(rule.repository, () =>
                          portal.removePublicationRule(rule.repository)
                        )
                      }
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function RuleForm({
  rule,
  disabled,
  onSet,
  onRemove,
}: {
  rule: RepositoryRule
  disabled: boolean
  onSet: (approvals: number) => void
  onRemove: () => void
}) {
  const [approvals, setApprovals] = useState(String(rule.approvals))
  const number = Number(approvals)
  const valid =
    approvals.trim() !== '' && Number.isInteger(number) && number >= 0
  return (
    <form
      className="queue-filters"
      onSubmit={event => {
        event.preventDefault()
        if (valid && !disabled) onSet(number)
      }}
    >
      <label className="visually-hidden" htmlFor={`rule-${rule.repository}`}>
        Approvals of {rule.repository}
      </label>
      <input
        id={`rule-${rule.repository}`}
        className="search"
        type="number"
        min={0}
        step={1}
        value={approvals}
        onChange={event => setApprovals(event.target.value)}
      />
      <button
        type="submit"
        className="close"
        disabled={disabled || !valid || number === rule.approvals}
      >
        Set
      </button>
      {rule.source === 'setting' && (
        <button
          type="button"
          className="close"
          disabled={disabled}
          onClick={onRemove}
        >
          Remove the setting
        </button>
      )}
    </form>
  )
}
