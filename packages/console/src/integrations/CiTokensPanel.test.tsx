import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { CiToken, CiTokenRequest, CiTokensInfo } from '../portal.ts'
import { fakePortal } from '../testing/portal.ts'
import { CiTokensPanel, readCiTokens } from './CiTokensPanel.tsx'

afterEach(cleanup)

const NOW = new Date('2026-12-05T12:00:00Z')

const NIGHTLY: CiToken = {
  id: 't1',
  name: 'nightly',
  repositories: ['acme/api'],
  createdBy: 'boss',
  createdAt: '2026-11-01T09:00:00Z',
  expiresAt: '2027-11-01T09:00:00Z',
  lastUsedAt: '2026-12-04T09:00:00Z',
  revokedAt: null,
}

const TOKENS: CiTokensInfo = {
  repositories: ['acme/api', 'acme/web'],
  tokens: [
    NIGHTLY,
    {
      id: 't2',
      name: 'old pipeline',
      repositories: ['acme/web'],
      createdBy: null,
      createdAt: '2026-10-01T09:00:00Z',
      expiresAt: '2027-10-01T09:00:00Z',
      lastUsedAt: null,
      revokedAt: '2026-11-15T09:00:00Z',
    },
  ],
}

const settle = () => new Promise(done => setTimeout(done, 0))

describe('CiTokensPanel', () => {
  it('shows nothing when the portal does not serve CI tokens', async () => {
    const { container } = render(
      <CiTokensPanel portal={fakePortal()} now={() => NOW} />
    )
    await settle()
    expect(container.textContent).toBe('')
  })

  it('says when there is no token, and needs a repository to create one', async () => {
    render(
      <CiTokensPanel
        portal={fakePortal({
          ciTokens: () => Promise.resolve({ tokens: [], repositories: [] }),
        })}
        now={() => NOW}
      />
    )
    expect(await screen.findByText('No CI token yet.')).toBeTruthy()
    expect(
      screen.getByText(
        'The portal serves no repository yet. A CI token needs at least one.'
      )
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Create the token' })
    ).toBeNull()
  })

  it('lists the tokens, and offers to revoke only the live ones', async () => {
    render(
      <CiTokensPanel
        portal={fakePortal({ ciTokens: () => Promise.resolve(TOKENS) })}
        now={() => NOW}
      />
    )
    const live = (await screen.findByText('nightly')).closest('tr')!
    expect(within(live).getByText('Created Nov 1, 2026 by boss')).toBeTruthy()
    expect(within(live).getByText('Dec 4, 2026')).toBeTruthy()
    expect(within(live).getByText('Expires Nov 1, 2027')).toBeTruthy()
    expect(within(live).getByRole('button', { name: 'Revoke' })).toBeTruthy()
    const revoked = screen.getByText('old pipeline').closest('tr')!
    expect(within(revoked).getByText('Revoked Nov 15, 2026')).toBeTruthy()
    expect(within(revoked).getByText('Never')).toBeTruthy()
    expect(within(revoked).queryByRole('button')).toBeNull()
  })

  it('creates a token and shows it once', async () => {
    let current = TOKENS
    const requests: CiTokenRequest[] = []
    const portal = fakePortal({
      ciTokens: () => Promise.resolve(current),
      createCiToken: request => {
        requests.push(request)
        current = {
          ...current,
          tokens: [
            {
              id: 't3',
              name: request.name,
              repositories: request.repositories,
              createdBy: 'boss',
              createdAt: NOW.toISOString(),
              expiresAt: '2027-12-05T12:00:00Z',
              lastUsedAt: null,
              revokedAt: null,
            },
            ...current.tokens,
          ],
        }
        return Promise.resolve({ ...current, token: 'ci-secret-value' })
      },
    })
    const user = userEvent.setup()
    render(<CiTokensPanel portal={portal} now={() => NOW} />)
    const create = await screen.findByRole('button', {
      name: 'Create the token',
    })
    expect((create as HTMLButtonElement).disabled).toBe(true)

    await user.type(screen.getByLabelText('Name'), '  release  ')
    await user.click(screen.getByRole('checkbox', { name: 'acme/web' }))
    await user.selectOptions(screen.getByLabelText('Expires after'), '365')
    await user.click(create)

    expect(requests).toEqual([
      { name: 'release', repositories: ['acme/web'], expiresInDays: 365 },
    ])
    expect(
      await screen.findByText('COMPADR_TOKEN=ci-secret-value')
    ).toBeTruthy()
    expect(within(screen.getByRole('table')).getByText('release')).toBeTruthy()
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('')
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: 'acme/web' })
        .checked
    ).toBe(false)

    await user.click(screen.getByRole('button', { name: 'I saved the token' }))
    expect(screen.queryByText(/ci-secret-value/)).toBeNull()
  })

  it('explains a refused creation and shows no token', async () => {
    const portal = fakePortal({
      ciTokens: () => Promise.resolve(TOKENS),
      createCiToken: () =>
        Promise.reject(new Error('The portal does not serve acme/web.')),
    })
    const user = userEvent.setup()
    render(<CiTokensPanel portal={portal} now={() => NOW} />)
    await user.type(await screen.findByLabelText('Name'), 'release')
    await user.click(screen.getByRole('checkbox', { name: 'acme/web' }))
    await user.click(screen.getByRole('button', { name: 'Create the token' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The portal does not serve acme/web.'
    )
    expect(screen.queryByText(/COMPADR_TOKEN=/)).toBeNull()
  })

  it('keeps a token on screen when the next creation fails', async () => {
    let calls = 0
    const portal = fakePortal({
      ciTokens: () => Promise.resolve(TOKENS),
      createCiToken: () => {
        calls += 1
        return calls === 1
          ? Promise.resolve({ ...TOKENS, token: 'first-secret' })
          : Promise.reject(new Error('The portal refused the token.'))
      },
    })
    const user = userEvent.setup()
    render(<CiTokensPanel portal={portal} now={() => NOW} />)
    await user.type(await screen.findByLabelText('Name'), 'first')
    await user.click(screen.getByRole('checkbox', { name: 'acme/api' }))
    await user.click(screen.getByRole('button', { name: 'Create the token' }))
    expect(await screen.findByText('COMPADR_TOKEN=first-secret')).toBeTruthy()

    await user.type(screen.getByLabelText('Name'), 'second')
    await user.click(screen.getByRole('checkbox', { name: 'acme/web' }))
    await user.click(screen.getByRole('button', { name: 'Create the token' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The portal refused the token.'
    )
    expect(screen.getByText('COMPADR_TOKEN=first-secret')).toBeTruthy()
  })

  it('revokes a token only after a confirmation', async () => {
    let current = TOKENS
    const revoked: string[] = []
    const portal = fakePortal({
      ciTokens: () => Promise.resolve(current),
      revokeCiToken: id => {
        revoked.push(id)
        current = {
          ...current,
          tokens: current.tokens.map(token =>
            token.id === id
              ? { ...token, revokedAt: '2026-12-05T12:00:00Z' }
              : token
          ),
        }
        return Promise.resolve(current)
      },
    })
    const user = userEvent.setup()
    render(<CiTokensPanel portal={portal} now={() => NOW} />)
    const row = (await screen.findByText('nightly')).closest('tr')!

    await user.click(within(row).getByRole('button', { name: 'Revoke' }))
    await user.click(within(row).getByRole('button', { name: 'Cancel' }))
    expect(revoked).toEqual([])

    await user.click(within(row).getByRole('button', { name: 'Revoke' }))
    await user.click(
      within(row).getByRole('button', { name: 'Confirm the revocation' })
    )
    expect(await within(row).findByText('Revoked Dec 5, 2026')).toBeTruthy()
    expect(revoked).toEqual(['t1'])
    expect(within(row).queryByRole('button')).toBeNull()
  })

  it('marks an expired token and offers no revocation', async () => {
    render(
      <CiTokensPanel
        portal={fakePortal({
          ciTokens: () =>
            Promise.resolve({
              repositories: ['acme/api'],
              tokens: [
                {
                  ...NIGHTLY,
                  expiresAt: '2026-12-01T00:00:00Z',
                },
              ],
            }),
        })}
        now={() => NOW}
      />
    )
    const row = (await screen.findByText('nightly')).closest('tr')!
    expect(within(row).getByText('Expired')).toBeTruthy()
    expect(within(row).queryByRole('button')).toBeNull()
  })

  it('trusts no shape from the portal', () => {
    expect(readCiTokens({ repositories: [] })).toBeNull()
    expect(
      readCiTokens({
        repositories: ['acme/api', 4],
        tokens: [
          { id: 'x', name: 'no dates' },
          {
            id: 'ok',
            name: 'main',
            repositories: ['acme/api', null],
            createdAt: '2026-11-01T09:00:00Z',
            expiresAt: '2027-11-01T09:00:00Z',
            hash: 'never shown',
          },
        ],
      })
    ).toEqual({
      repositories: ['acme/api'],
      tokens: [
        {
          id: 'ok',
          name: 'main',
          repositories: ['acme/api'],
          createdBy: null,
          createdAt: '2026-11-01T09:00:00Z',
          expiresAt: '2027-11-01T09:00:00Z',
          lastUsedAt: null,
          revokedAt: null,
        },
      ],
    })
  })
})
