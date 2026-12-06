import { useEffect, useState } from 'react'
import { formatDate } from '../drift/signals.ts'
import type { CliConnection, Me, PortalSource } from '../portal.ts'

type Loadable<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null

const date = (value: unknown): string | null =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null

/** Whether a connection expired: its token no longer works, so nothing to revoke. */
export function isExpired(connection: CliConnection, now: number): boolean {
  return (
    connection.expiresAt !== null && Date.parse(connection.expiresAt) <= now
  )
}

/**
 * The connections that a portal gives, read with care: the console trusts
 * no shape. An entry without an identifier or a date of creation is left
 * out, and an answer without a list counts as no answer.
 */
export function readCliConnections(value: unknown): CliConnection[] | null {
  if (typeof value !== 'object' || value === null) return null
  const { connections } = value as Record<string, unknown>
  if (!Array.isArray(connections)) return null
  return (connections as unknown[]).flatMap(entry => {
    const row = (entry ?? {}) as Record<string, unknown>
    const id = text(row.id)
    const createdAt = date(row.createdAt)
    if (id === null || createdAt === null) return []
    return [
      {
        id,
        login: text(row.login),
        machine: text(row.machine),
        createdAt,
        lastUsedAt: date(row.lastUsedAt),
        expiresAt: date(row.expiresAt),
      },
    ]
  })
}

/**
 * The connections of the command line to the portal: the machine, the last
 * use and the expiry of each token that `compadr auth login` received. A
 * person revokes their own connections; an administrator sees and revokes
 * every connection of the portal. A portal that does not serve these
 * connections shows nothing.
 */
export function CliConnectionsPanel({
  portal,
  me,
}: {
  portal: PortalSource
  me: Me
}) {
  const [connections, setConnections] = useState<
    Loadable<CliConnection[] | null>
  >({ state: 'loading' })
  const [confirming, setConfirming] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [revoked, setRevoked] = useState<string>()
  // When the list was read: an expiry before it has nothing to revoke.
  const [readAt, setReadAt] = useState(0)

  useEffect(() => {
    let active = true
    portal.cliConnections().then(
      value => {
        if (!active) return
        setReadAt(Date.now())
        setConnections({
          state: 'ready',
          value: value === null ? null : readCliConnections(value),
        })
      },
      (error: unknown) =>
        active &&
        setConnections({ state: 'error', message: errorMessage(error) })
    )
    return () => {
      active = false
    }
  }, [portal])

  if (connections.state === 'loading') return null
  if (connections.state === 'error') {
    return (
      <section className="account-section" aria-label="Command line">
        <h2 className="account-section-title">Command line connections</h2>
        <p className="content-note" role="alert">
          The connections cannot be loaded: {connections.message}
        </p>
      </section>
    )
  }
  if (connections.value === null) return null
  const rows = connections.value
  const admin = me.role === 'admin'

  function revoke(connection: CliConnection) {
    setBusy(true)
    setFailure(undefined)
    setRevoked(undefined)
    portal
      .revokeCliConnection(connection.id)
      .then(
        updated => {
          setConnections({
            state: 'ready',
            value:
              readCliConnections(updated) ??
              rows.filter(row => row.id !== connection.id),
          })
          setConfirming(undefined)
          setRevoked(
            `The connection of ${connection.machine ?? 'the machine'} is revoked. The command line there must sign in again.`
          )
        },
        (error: unknown) => setFailure(errorMessage(error))
      )
      .finally(() => setBusy(false))
  }

  return (
    <section className="account-section" aria-label="Command line">
      <h2 className="account-section-title">Command line connections</h2>
      <p className="hint">
        {admin
          ? 'Every connection of the command line to this portal.'
          : 'The machines where you connected the command line with compadr auth login.'}{' '}
        Revoke a connection that you no longer use: the command line on that
        machine stops at its next request.
      </p>
      {revoked && (
        <p className="content-note" role="status">
          {revoked}
        </p>
      )}
      {failure && (
        <p className="notice" role="alert">
          {failure}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="muted">
          {admin
            ? 'Nobody connected the command line to this portal yet.'
            : 'You did not connect the command line to this portal yet.'}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="signals">
            <thead>
              <tr>
                {admin && <th scope="col">Person</th>}
                <th scope="col">Machine</th>
                <th scope="col">Last used</th>
                <th scope="col">Expires</th>
                <th scope="col">
                  <span className="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(connection => (
                <tr key={connection.id}>
                  {admin && (
                    <td>
                      {connection.login ? (
                        <code>{connection.login}</code>
                      ) : (
                        <span className="muted">–</span>
                      )}
                    </td>
                  )}
                  <td>
                    {connection.machine ?? (
                      <span className="muted">Unnamed machine</span>
                    )}
                    <p className="muted">
                      Connected {formatDate(connection.createdAt)}
                    </p>
                  </td>
                  <td className="muted">
                    {connection.lastUsedAt === null
                      ? 'Never'
                      : formatDate(connection.lastUsedAt)}
                  </td>
                  <td className="muted">
                    {connection.expiresAt === null
                      ? '–'
                      : formatDate(connection.expiresAt)}
                  </td>
                  <td>
                    {isExpired(connection, readAt) ? (
                      <span className="muted">Expired</span>
                    ) : confirming === connection.id ? (
                      <span className="row-actions">
                        <button
                          type="button"
                          className="close"
                          disabled={busy}
                          onClick={() => revoke(connection)}
                        >
                          Confirm the revocation
                        </button>{' '}
                        <button
                          type="button"
                          className="close"
                          disabled={busy}
                          onClick={() => setConfirming(undefined)}
                        >
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="close"
                        disabled={busy}
                        onClick={() => {
                          setFailure(undefined)
                          setConfirming(connection.id)
                        }}
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
