import { useEffect, useId, useState } from 'react'
import { formatDate } from '../drift/signals.ts'
import type { CiToken, CiTokensInfo, PortalSource } from '../portal.ts'
import './integrations.css'
import { Button, Card } from '../ui/index.ts'

type Loadable<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The lifetimes that an administrator can give to a token, in days. */
export const LIFETIMES = [30, 90, 180, 365] as const

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null

const date = (value: unknown): string | null =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null

const names = (value: unknown): string[] =>
  Array.isArray(value)
    ? (value as unknown[]).filter(
        (name): name is string => typeof name === 'string' && name !== ''
      )
    : []

/**
 * The CI tokens that a portal gives, read with care: the console trusts no
 * shape. A token without an identifier, a name or its dates is left out,
 * and an answer without a list counts as no answer.
 */
export function readCiTokens(value: unknown): CiTokensInfo | null {
  if (typeof value !== 'object' || value === null) return null
  const answer = value as Record<string, unknown>
  if (!Array.isArray(answer.tokens)) return null
  return {
    tokens: (answer.tokens as unknown[]).flatMap(entry => {
      const row = (entry ?? {}) as Record<string, unknown>
      const id = text(row.id)
      const name = text(row.name)
      const createdAt = date(row.createdAt)
      const expiresAt = date(row.expiresAt)
      if (
        id === null ||
        name === null ||
        createdAt === null ||
        expiresAt === null
      ) {
        return []
      }
      return [
        {
          id,
          name,
          repositories: names(row.repositories),
          createdBy: text(row.createdBy),
          createdAt,
          expiresAt,
          lastUsedAt: date(row.lastUsedAt),
          revokedAt: date(row.revokedAt),
        },
      ]
    }),
    repositories: names(answer.repositories),
  }
}

function stateOf(token: CiToken, now: Date): string {
  if (token.revokedAt !== null) return `Revoked ${formatDate(token.revokedAt)}`
  if (new Date(token.expiresAt).getTime() <= now.getTime()) return 'Expired'
  return `Expires ${formatDate(token.expiresAt)}`
}

/**
 * The CI tokens of the portal, for an administrator: a token lets a CI job
 * call the portal on the repositories that it names, without the account
 * of a person. The portal shows a new token once, at its creation. A
 * portal that does not serve CI tokens shows nothing.
 */
export function CiTokensPanel({
  portal,
  now = () => new Date(),
}: {
  portal: PortalSource
  /** The clock; the tests give their own. */
  now?: () => Date
}) {
  const [tokens, setTokens] = useState<Loadable<CiTokensInfo | null>>({
    state: 'loading',
  })
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [days, setDays] = useState<number>(90)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [created, setCreated] = useState<{ name: string; token: string }>()
  const [confirming, setConfirming] = useState<string>()
  const nameId = useId()
  const daysId = useId()

  useEffect(() => {
    let active = true
    portal.ciTokens().then(
      value =>
        active &&
        setTokens({
          state: 'ready',
          value: value === null ? null : readCiTokens(value),
        }),
      (error: unknown) =>
        active && setTokens({ state: 'error', message: errorMessage(error) })
    )
    return () => {
      active = false
    }
  }, [portal])

  if (tokens.state === 'loading') return null
  if (tokens.state === 'error') {
    return (
      <Card title="CI tokens">
        <p className="content-note" role="alert">
          The CI tokens cannot be loaded: {tokens.message}
        </p>
      </Card>
    )
  }
  if (tokens.value === null) return null
  const value = tokens.value
  const served = value.repositories
  const canCreate = name.trim() !== '' && chosen.length > 0 && !busy

  function create() {
    const label = name.trim()
    setBusy(true)
    setFailure(undefined)
    // A token on screen stays there until a new one replaces it: a refused
    // creation must not hide a secret that the portal never shows again.
    portal
      .createCiToken({
        name: label,
        repositories: chosen,
        expiresInDays: days,
      })
      .then(
        answer => {
          const token = text(answer.token)
          setTokens({ state: 'ready', value: readCiTokens(answer) ?? value })
          if (token === null) {
            setFailure(
              'The portal created the token but did not return it. Revoke it and create another one.'
            )
            return
          }
          setCreated({ name: label, token })
          setName('')
          setChosen([])
        },
        (error: unknown) => setFailure(errorMessage(error))
      )
      .finally(() => setBusy(false))
  }

  function revoke(token: CiToken) {
    setBusy(true)
    setFailure(undefined)
    portal
      .revokeCiToken(token.id)
      .then(
        answer => {
          setTokens({ state: 'ready', value: readCiTokens(answer) ?? value })
          setConfirming(undefined)
        },
        (error: unknown) => setFailure(errorMessage(error))
      )
      .finally(() => setBusy(false))
  }

  function toggle(repository: string, on: boolean) {
    setChosen(current =>
      on
        ? [...current.filter(name => name !== repository), repository]
        : current.filter(name => name !== repository)
    )
  }

  return (
    <Card title="CI tokens">
      <p className="content-note">
        A CI token lets a CI job run the command line against this portal,
        without the account of a person. It works only on the repositories that
        it names, and only while the portal serves them. It expires after one
        year at most. A CI job that uses a revoked token fails.
      </p>
      {created && (
        <div className="ci-token-created" role="status">
          <p>
            The token <strong>{created.name}</strong> is created. Copy it now:
            the portal does not show it again. Save it as a secret of the CI,
            under this name:
          </p>
          <pre className="code-block">COMPADR_TOKEN={created.token}</pre>
          <p className="account-buttons">
            <Button size="small" onClick={() => setCreated(undefined)}>
              I saved the token
            </Button>
          </p>
        </div>
      )}
      {failure && (
        <p className="notice" role="alert">
          {failure}
        </p>
      )}
      <h3 className="rules-title">New token</h3>
      {served.length === 0 ? (
        <p className="muted">
          The portal serves no repository yet. A CI token needs at least one.
        </p>
      ) : (
        <form
          onSubmit={event => {
            event.preventDefault()
            if (canCreate) create()
          }}
        >
          <div className="queue-filters">
            <label htmlFor={nameId}>Name</label>
            <input
              id={nameId}
              className="select"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="for example, main pipeline"
              maxLength={100}
              value={name}
              onChange={event => setName(event.target.value)}
            />
            <label htmlFor={daysId}>Expires after</label>
            <select
              id={daysId}
              className="select"
              value={days}
              onChange={event => setDays(Number(event.target.value))}
            >
              {LIFETIMES.map(lifetime => (
                <option key={lifetime} value={lifetime}>
                  {lifetime} days
                </option>
              ))}
            </select>
          </div>
          <fieldset className="ci-token-repositories">
            <legend>Repositories</legend>
            {served.map(repository => (
              <label key={repository}>
                <input
                  type="checkbox"
                  checked={chosen.includes(repository)}
                  onChange={event => toggle(repository, event.target.checked)}
                />{' '}
                <code>{repository}</code>
              </label>
            ))}
          </fieldset>
          <p className="account-buttons">
            <Button type="submit" variant="primary" disabled={!canCreate}>
              Create the token
            </Button>
          </p>
        </form>
      )}
      <h3 className="rules-title">Tokens</h3>
      {value.tokens.length === 0 ? (
        <p className="muted">No CI token yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="signals signals-stack" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">
                  Name
                </th>
                <th scope="col" role="columnheader">
                  Repositories
                </th>
                <th scope="col" role="columnheader">
                  Last used
                </th>
                <th scope="col" role="columnheader">
                  State
                </th>
                <th scope="col" role="columnheader">
                  <span className="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {value.tokens.map(token => {
                const live =
                  token.revokedAt === null &&
                  new Date(token.expiresAt).getTime() > now().getTime()
                return (
                  <tr role="row" key={token.id}>
                    <td role="cell">
                      {token.name}
                      <p className="muted">
                        Created {formatDate(token.createdAt)}
                        {token.createdBy !== null && ` by ${token.createdBy}`}
                      </p>
                    </td>
                    <td role="cell" data-label="Repositories">
                      {token.repositories.map(repository => (
                        <p key={repository}>
                          <code>{repository}</code>
                        </p>
                      ))}
                    </td>
                    <td role="cell" className="muted" data-label="Last used">
                      {token.lastUsedAt === null
                        ? 'Never'
                        : formatDate(token.lastUsedAt)}
                    </td>
                    <td role="cell" className="muted" data-label="State">
                      {stateOf(token, now())}
                    </td>
                    <td role="cell">
                      {!live ? null : confirming === token.id ? (
                        <span className="row-actions">
                          <Button
                            size="small"
                            disabled={busy}
                            onClick={() => revoke(token)}
                          >
                            Confirm the revocation
                          </Button>{' '}
                          <Button
                            size="small"
                            disabled={busy}
                            onClick={() => setConfirming(undefined)}
                          >
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <Button
                          size="small"
                          disabled={busy}
                          onClick={() => {
                            setFailure(undefined)
                            setConfirming(token.id)
                          }}
                        >
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
