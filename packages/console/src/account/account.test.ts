import { describe, expect, it } from 'vitest'
import type { LicenseInfo, UsageInfo } from '../portal.ts'
import { creditsLevel, isPortalPath, planDate, planOf } from './account.ts'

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

describe('creditsLevel', () => {
  it('measures the credits against the included volume and the cap', () => {
    expect(creditsLevel(usage(12, 100))).toEqual({ percent: 12, level: 'ok' })
    expect(creditsLevel(usage(85, 100, 150))).toEqual({
      percent: 85,
      level: 'high',
    })
    expect(creditsLevel(usage(100, 100))).toEqual({
      percent: 100,
      level: 'capped',
    })
    expect(creditsLevel(usage(120, 100, 150))).toEqual({
      percent: 100,
      level: 'high',
    })
    expect(creditsLevel(usage(0, 0))).toEqual({
      percent: 100,
      level: 'capped',
    })
  })
})
