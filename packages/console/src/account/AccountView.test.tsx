import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../portal.ts'
import { fakePortal } from '../testing/portal.ts'
import type { AccountState } from './account.ts'
import { AccountView } from './AccountView.tsx'

afterEach(cleanup)

const ADMIN: Me = { login: 'boss', name: 'Boss', role: 'admin', signsIn: true }
const READER: Me = { login: 'ann', name: 'Ann', role: 'reader', signsIn: true }

const ACCOUNT: AccountState = {
  plan: {
    plan: 'Pro trial',
    endsAt: '2026-12-31T00:00:00Z',
    renewsAt: null,
    links: [{ label: 'Billing', href: '/billing' }],
  },
  usage: {
    month: '2026-12',
    included: 100,
    cap: 150,
    capSet: true,
    used: 12,
    byKind: {},
    byRepository: {},
  },
}

function view(me: Me, account: AccountState, parts = {}) {
  const handlers = {
    onOpenUsage: vi.fn(),
    onOpenPeople: vi.fn(),
    onSignOut: vi.fn(),
  }
  render(
    <AccountView
      portal={fakePortal(parts)}
      me={me}
      account={account}
      signOutFailure={undefined}
      {...handlers}
    />
  )
  return handlers
}

describe('AccountView', () => {
  it('gathers the profile, the plan and the credits of an administrator', async () => {
    const user = userEvent.setup()
    const handlers = view(ADMIN, ACCOUNT)
    expect(screen.getByText('boss')).toBeTruthy()
    expect(screen.getByText('Administrator')).toBeTruthy()
    expect(screen.getByText('Pro trial')).toBeTruthy()
    expect(screen.getByText('Until Dec 31, 2026')).toBeTruthy()
    expect(screen.getByText('12 of 150')).toBeTruthy()
    expect(
      screen.getByText(
        'The license includes 100 credits each month. An administrator set the cap at 150 credits.'
      )
    ).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Billing' }).getAttribute('href')
    ).toBe('/billing')
    await user.click(
      screen.getByRole('button', { name: 'Manage the AI credits' })
    )
    expect(handlers.onOpenUsage).toHaveBeenCalled()
    await user.click(
      screen.getByRole('button', { name: 'Manage the editor seats' })
    )
    expect(handlers.onOpenPeople).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(handlers.onSignOut).toHaveBeenCalled()
  })

  it('shows the invitations to an administrator only', async () => {
    const invitations = () =>
      Promise.resolve({
        allowance: 3,
        remaining: 3,
        invitesFrom: '2026-01-01T00:00:00Z',
        signUpUrl: 'https://example.com/',
        invitations: [],
      })
    view(ADMIN, ACCOUNT, { invitations })
    expect(
      await screen.findByRole('heading', { name: 'Invitations' })
    ).toBeTruthy()
    cleanup()
    view(READER, { plan: ACCOUNT.plan, usage: null }, { invitations })
    expect(screen.getByText('Pro trial')).toBeTruthy()
    expect(
      screen.getByText(
        'An administrator of the portal manages the plan and the AI credits.'
      )
    ).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Invitations' })).toBeNull()
    expect(screen.getByRole('button', { name: 'See the people' })).toBeTruthy()
  })

  it('explains a portal without sign-in', () => {
    view(
      { login: 'operator', name: 'Operator', role: 'admin', signsIn: false },
      { plan: null, usage: null }
    )
    expect(
      screen.getByText(
        'This portal runs without sign-in. Every visitor acts as the operator.'
      )
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  })

  it('shows the connections of the command line when the portal serves them', async () => {
    view(
      READER,
      { plan: ACCOUNT.plan, usage: null },
      { cliConnections: () => Promise.resolve({ connections: [] }) }
    )
    expect(
      await screen.findByRole('heading', { name: 'Command line connections' })
    ).toBeTruthy()
    cleanup()
    view(READER, { plan: ACCOUNT.plan, usage: null })
    await new Promise(done => setTimeout(done, 0))
    expect(
      screen.queryByRole('heading', { name: 'Command line connections' })
    ).toBeNull()
  })
})
