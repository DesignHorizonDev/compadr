import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { LicenseInfo } from '../portal.ts'
import { fakePortal } from '../testing/portal.ts'
import { LicenseNote, licenseLine } from './LicenseNote.tsx'

afterEach(cleanup)

const FREE: LicenseInfo = {
  mode: 'free',
  reason: 'the license of Acme ended on 2026-11-12',
  limits: { repositories: 1, editors: 1 },
  license: null,
  unlicensedRepositories: ['web'],
}

describe('licenseLine', () => {
  it('says that a license is a trial', () => {
    expect(
      licenseLine({
        mode: 'licensed',
        reason: null,
        limits: { repositories: 10, editors: 10 },
        license: {
          id: 't',
          licensee: 'acme',
          plan: 'team',
          expiresAt: '2026-12-19T00:00:00Z',
          trial: true,
        },
        unlicensedRepositories: [],
      })
    ).toBe(
      'Team trial license of acme, until Dec 19, 2026: 10 editors, 10 repositories.'
    )
  })

  it('names the plan and the limits of a license', () => {
    expect(
      licenseLine({
        mode: 'licensed',
        reason: null,
        limits: { repositories: null, editors: 12 },
        license: {
          id: 'l',
          licensee: 'Acme',
          plan: 'team',
          expiresAt: '2027-11-01T00:00:00Z',
        },
        unlicensedRepositories: [],
      })
    ).toBe(
      'Team license of Acme, until Nov 1, 2027: 12 editors, no limit of repositories.'
    )
  })

  it('gives the limits alone where the page names the plan', () => {
    expect(
      licenseLine(
        {
          mode: 'licensed',
          reason: null,
          limits: { repositories: 10, editors: 3 },
          license: {
            id: 'l',
            licensee: 'Acme',
            plan: 'team',
            expiresAt: '2027-11-01T00:00:00Z',
          },
          unlicensedRepositories: [],
        },
        false
      )
    ).toBe('The portal allows 3 editors and 10 repositories.')
    expect(licenseLine(FREE, false)).toBe(
      'The portal allows 1 editor and 1 repository. The license is not in force: the license of Acme ended on 2026-11-12.'
    )
  })

  it('takes the name of the plan that a hosting server gives', () => {
    const hosted = {
      plan: 'Pro trial',
      endsAt: '2026-12-31T00:00:00Z',
      renewsAt: null,
      links: [],
    }
    expect(
      licenseLine(
        {
          mode: 'licensed',
          reason: null,
          limits: { repositories: 10, editors: 10 },
          license: {
            id: 't',
            licensee: 'acme',
            plan: 'team',
            expiresAt: '2026-12-31T00:00:00Z',
            trial: true,
          },
          unlicensedRepositories: [],
        },
        true,
        hosted
      )
    ).toBe('Pro trial (until Dec 31, 2026): 10 editors, 10 repositories.')
    expect(
      licenseLine(FREE, true, { ...hosted, plan: 'Free', endsAt: null })
    ).toBe(
      'Free: 1 editor, 1 repository. The license is not in force: the license of Acme ended on 2026-11-12.'
    )
  })

  it('says why the portal runs in the free mode', () => {
    expect(licenseLine(FREE)).toBe(
      'Free mode: 1 editor, 1 repository. The license is not in force: the license of Acme ended on 2026-11-12.'
    )
  })
})

describe('LicenseNote', () => {
  it('names the repositories that wait for a license', async () => {
    render(
      <LicenseNote portal={fakePortal({ license: () => Promise.resolve(FREE) })} />
    )
    expect(
      await screen.findByText(
        'The portal does not serve web: the free mode allows 1 repository.'
      )
    ).toBeTruthy()
  })

  it('follows the plan of a hosting server, and the license without it', async () => {
    render(
      <LicenseNote
        portal={fakePortal({
          license: () => Promise.resolve(FREE),
          account: () =>
            Promise.resolve({
              plan: 'Pro',
              endsAt: null,
              renewsAt: '2027-01-04T00:00:00Z',
              links: [],
            }),
        })}
      />
    )
    expect(
      await screen.findByText(/^Pro \(renews Jan 4, 2027\): 1 editor/)
    ).toBeTruthy()
    cleanup()
    render(
      <LicenseNote
        portal={fakePortal({
          license: () => Promise.resolve(FREE),
          account: () => Promise.reject(new Error('down')),
        })}
      />
    )
    expect(await screen.findByText(/^Free mode: 1 editor/)).toBeTruthy()
  })

  it('shows nothing outside a portal', () => {
    const { container } = render(<LicenseNote portal={fakePortal()} />)
    expect(container.textContent).toBe('')
  })
})
