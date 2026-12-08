import { describe, expect, it } from 'vitest'
import type { LicenseInfo, UsageInfo } from '../portal.ts'
import {
  capNote,
  creditsLevel,
  creditsLine,
  isPortalPath,
  planDate,
  planOf,
  readAccount,
} from './account.ts'

const LICENSE: LicenseInfo = {
  mode: 'licensed',
  reason: null,
  limits: { repositories: 10, editors: 10 },
  license: {
    id: 'trial-1',
    licensee: 'acme',
    plan: 'team',
    expiresAt: '2026-12-31T00:00:00Z',
    trial: true,
  },
  unlicensedRepositories: [],
}

const usage = (used: number, included: number, cap = included): UsageInfo => ({
  month: '2026-12',
  included,
  cap,
  capSet: cap !== included,
  used,
  byKind: {},
  byRepository: {},
})

describe('planOf', () => {
  it('takes the plan that the hosted service names', () => {
    expect(
      planOf(
        {
          plan: 'Pro',
          endsAt: null,
          renewsAt: '2027-01-04T00:00:00Z',
          links: [
            { label: 'Billing', href: '/billing' },
            { label: 'Elsewhere', href: 'https://example.com/' },
            { label: 'Script', href: 'javascript:alert(1)' },
            { label: 'Other host', href: '//example.com/' },
          ],
        },
        LICENSE
      )
    ).toEqual({
      plan: 'Pro',
      endsAt: null,
      renewsAt: '2027-01-04T00:00:00Z',
      links: [{ label: 'Billing', href: '/billing' }],
    })
  })

  it('reads the plan of the license without a hosted service', () => {
    expect(planOf(null, LICENSE)).toEqual({
      plan: 'Team trial',
      endsAt: '2026-12-31T00:00:00Z',
      renewsAt: null,
      links: [],
    })
    expect(planOf(null, { ...LICENSE, mode: 'free', license: null })).toEqual({
      plan: 'Free',
      endsAt: null,
      renewsAt: null,
      links: [],
    })
    expect(planOf(null, null)).toBeNull()
  })
})

describe('planDate', () => {
  it('gives the renewal first, then the end', () => {
    const plan = { plan: 'Pro', links: [] }
    expect(
      planDate({ ...plan, endsAt: null, renewsAt: '2027-01-04T00:00:00Z' })
    ).toBe('Renews Jan 4, 2027')
    expect(
      planDate({ ...plan, endsAt: '2026-12-31T00:00:00Z', renewsAt: null })
    ).toBe('Until Dec 31, 2026')
    expect(planDate({ ...plan, endsAt: null, renewsAt: null })).toBeNull()
  })
})

describe('isPortalPath', () => {
  it('accepts the paths of the portal only', () => {
    expect(isPortalPath('/billing')).toBe(true)
    expect(isPortalPath('/billing?paid=1')).toBe(true)
    expect(isPortalPath('//example.com')).toBe(false)
    expect(isPortalPath('/\\example.com')).toBe(false)
    expect(isPortalPath('https://example.com')).toBe(false)
    expect(isPortalPath('billing')).toBe(false)
  })
})

describe('creditsLine', () => {
  it('counts the credits against the cap in force, packs included', () => {
    expect(creditsLine(usage(12, 100))).toBe('12 of 100')
    // 50 credits included and a pack of 100: the cap of the service is 150.
    expect(
      creditsLine({ ...usage(0, 50, 150), capSet: false, packBalance: 100 })
    ).toBe('0 of 150')
    expect(creditsLine(usage(1200, 1000, 2500))).toBe('1,200 of 2,500')
  })
})

describe('capNote', () => {
  it('names where the cap comes from', () => {
    expect(capNote(usage(0, 100))).toBe(
      'The license includes 100 credits each month. The cap equals this included volume.'
    )
    // A pack of 100 credits, intact, used in part, then used up: the cap of
    // the service stays at 150, and so does the share of the packs.
    for (const packBalance of [100, 90, 0]) {
      expect(
        capNote({ ...usage(60, 50, 150), capSet: false, packBalance })
      ).toBe(
        'The cap equals the 50 credits included each month plus 100 credits from the prepaid packs.'
      )
    }
    expect(capNote({ ...usage(0, 50, 51), capSet: false })).toBe(
      'The cap equals the 50 credits included each month plus 1 credit from the prepaid packs.'
    )
    expect(capNote({ ...usage(0, 50, 40), capSet: false })).toBe(
      'The license includes 50 credits each month. The cap in force is 40 credits.'
    )
    expect(capNote({ ...usage(0, 100), packBalance: 0 })).toBe(
      'The license includes 100 credits each month. The cap equals this included volume.'
    )
    expect(capNote({ ...usage(0, 100, 1), packBalance: 40 })).toBe(
      'The license includes 100 credits each month. An administrator set the cap at 1 credit.'
    )
  })
})

describe('creditsLevel', () => {
  it('measures the credits against the cap', () => {
    expect(creditsLevel(usage(12, 100))).toEqual({ percent: 12, level: 'ok' })
    expect(creditsLevel(usage(85, 100, 150))).toEqual({
      percent: 57,
      level: 'ok',
    })
    expect(creditsLevel(usage(125, 100, 150))).toEqual({
      percent: 83,
      level: 'high',
    })
    expect(creditsLevel(usage(100, 100))).toEqual({
      percent: 100,
      level: 'capped',
    })
    expect(creditsLevel(usage(160, 100, 150))).toEqual({
      percent: 100,
      level: 'capped',
    })
    expect(creditsLevel(usage(0, 0))).toEqual({
      percent: 100,
      level: 'capped',
    })
  })
})

describe('readAccount', () => {
  it('reads an answer without links, or with broken parts', () => {
    expect(readAccount({ plan: 'Pro' })).toEqual({
      plan: 'Pro',
      endsAt: null,
      renewsAt: null,
      links: [],
    })
    expect(
      readAccount({
        plan: 'Pro',
        endsAt: 'soon',
        renewsAt: '2027-01-04T00:00:00Z',
        links: [
          null,
          'x',
          { label: 3, href: '/a' },
          { label: 'B', href: '/b' },
        ],
      })
    ).toEqual({
      plan: 'Pro',
      endsAt: null,
      renewsAt: '2027-01-04T00:00:00Z',
      links: [{ label: 'B', href: '/b' }],
    })
    expect(readAccount({ plan: 'Pro', links: 'none' })?.links).toEqual([])
  })

  it('takes an answer without a plan for no answer', () => {
    expect(readAccount(null)).toBeNull()
    expect(readAccount('Pro')).toBeNull()
    expect(readAccount({ plan: '' })).toBeNull()
    expect(readAccount({ links: [] })).toBeNull()
  })

  it('falls back to the license when the answer does not read', () => {
    expect(planOf({ links: [] } as never, LICENSE)?.plan).toBe('Team trial')
  })
})
