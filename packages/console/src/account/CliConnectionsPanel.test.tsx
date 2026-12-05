import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { CliConnection, CliConnectionsInfo, Me } from '../portal.ts'
import { fakePortal } from '../testing/portal.ts'
import {
  CliConnectionsPanel,
  readCliConnections,
} from './CliConnectionsPanel.tsx'

afterEach(cleanup)

const ADMIN: Me = { login: 'boss', name: 'Boss', role: 'admin', signsIn: true }
const READER: Me = { login: 'ann', name: 'Ann', role: 'reader', signsIn: true }

const LAPTOP: CliConnection = {
  id: 'c1',
  login: 'ann',
  machine: 'ann-laptop',
  createdAt: '2026-11-02T09:00:00Z',
  lastUsedAt: '2026-11-20T09:00:00Z',
  expiresAt: '2027-02-02T09:00:00Z',
}

const CONNECTIONS: CliConnectionsInfo = {
  connections: [
    LAPTOP,
    {
      id: 'c2',
      login: 'bob',
      machine: null,
      createdAt: '2026-11-03T09:00:00Z',
      lastUsedAt: null,
      expiresAt: '2027-02-03T09:00:00Z',
    },
  ],
}

const settle = () => new Promise(done => setTimeout(done, 0))

describe('CliConnectionsPanel', () => {
  it('shows nothing when the portal does not serve the connections', async () => {
    const { container } = render(
      <CliConnectionsPanel portal={fakePortal()} me={READER} />
    )
    await settle()
    expect(container.textContent).toBe('')
  })

  it('says when the person has no connection', async () => {
    render(
      <CliConnectionsPanel
        portal={fakePortal({
          cliConnections: () => Promise.resolve({ connections: [] }),
        })}
        me={READER}
      />
    )
    expect(
      await screen.findByText(
        'You did not connect the command line to this portal yet.'
      )
    ).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('lists the connections of a person, without the login', async () => {
    render(
      <CliConnectionsPanel
        portal={fakePortal({
          cliConnections: () => Promise.resolve({ connections: [LAPTOP] }),
        })}
        me={READER}
      />
    )
    expect(await screen.findByText('ann-laptop')).toBeTruthy()
    expect(screen.getByText('Connected Nov 2, 2026')).toBeTruthy()
    expect(screen.getByText('Nov 20, 2026')).toBeTruthy()
    expect(screen.getByText('Feb 2, 2027')).toBeTruthy()
    expect(screen.queryByRole('columnheader', { name: 'Person' })).toBeNull()
  })

  it('shows the login of each connection to an administrator', async () => {
    render(
      <CliConnectionsPanel
        portal={fakePortal({
          cliConnections: () => Promise.resolve(CONNECTIONS),
        })}
        me={ADMIN}
      />
    )
    expect(
      await screen.findByRole('columnheader', { name: 'Person' })
    ).toBeTruthy()
    expect(screen.getByText('bob')).toBeTruthy()
    expect(screen.getByText('Unnamed machine')).toBeTruthy()
    expect(screen.getByText('Never')).toBeTruthy()
  })

  it('revokes a connection only after a confirmation', async () => {
    let current = CONNECTIONS
    const revoked: string[] = []
    const portal = fakePortal({
      cliConnections: () => Promise.resolve(current),
      revokeCliConnection: id => {
        revoked.push(id)
        current = {
          connections: current.connections.filter(row => row.id !== id),
        }
        return Promise.resolve(current)
      },
    })
    const user = userEvent.setup()
    render(<CliConnectionsPanel portal={portal} me={ADMIN} />)
    const row = (await screen.findByText('ann-laptop')).closest('tr')!

    await user.click(within(row).getByRole('button', { name: 'Revoke' }))
    await user.click(within(row).getByRole('button', { name: 'Cancel' }))
    expect(revoked).toEqual([])

    await user.click(within(row).getByRole('button', { name: 'Revoke' }))
    await user.click(
      within(row).getByRole('button', { name: 'Confirm the revocation' })
    )
    expect(
      await screen.findByText(
        'The connection of ann-laptop is revoked. The command line there must sign in again.'
      )
    ).toBeTruthy()
    expect(revoked).toEqual(['c1'])
    expect(screen.queryByText('ann-laptop')).toBeNull()
    expect(screen.getByText('bob')).toBeTruthy()
  })

  it('keeps the connection and explains a refused revocation', async () => {
    const portal = fakePortal({
      cliConnections: () => Promise.resolve(CONNECTIONS),
      revokeCliConnection: () =>
        Promise.reject(new Error('You cannot revoke this connection.')),
    })
    const user = userEvent.setup()
    render(<CliConnectionsPanel portal={portal} me={ADMIN} />)
    const row = (await screen.findByText('ann-laptop')).closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Revoke' }))
    await user.click(
      within(row).getByRole('button', { name: 'Confirm the revocation' })
    )
    expect((await screen.findByRole('alert')).textContent).toBe(
      'You cannot revoke this connection.'
    )
    expect(screen.getByText('ann-laptop')).toBeTruthy()
  })

  it('explains a failure to load the connections', async () => {
    render(
      <CliConnectionsPanel
        portal={fakePortal({
          cliConnections: () => Promise.reject(new Error('down')),
        })}
        me={READER}
      />
    )
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The connections cannot be loaded: down'
    )
  })

  it('trusts no shape from the portal', () => {
    expect(readCliConnections({})).toBeNull()
    expect(readCliConnections(null)).toBeNull()
    expect(
      readCliConnections({
        connections: [
          { id: 'x', createdAt: 'not a date' },
          { createdAt: '2026-11-02T09:00:00Z' },
          {
            id: 'ok',
            createdAt: '2026-11-02T09:00:00Z',
            machine: 3,
            token: 'secret',
          },
        ],
      })
    ).toEqual([
      {
        id: 'ok',
        login: null,
        machine: null,
        createdAt: '2026-11-02T09:00:00Z',
        lastUsedAt: null,
        expiresAt: null,
      },
    ])
  })
})
