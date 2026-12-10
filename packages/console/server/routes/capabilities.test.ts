import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { COMMAND_KINDS } from '../../src/capabilities.ts'
import type { ConsoleDrafts } from '../drafts.ts'
import { capabilitiesRoute, localCapabilities } from './capabilities.ts'
import type { ConsoleReports } from './route.ts'

const reports = (extra: Partial<ConsoleReports> = {}): ConsoleReports => ({
  list: () => ({ reports: [], problems: [] }),
  get: () => undefined,
  reviews: () => Promise.resolve({ reviews: [], changes: [], problems: [] }),
  ...extra,
})

const drafts = {} as ConsoleDrafts

/** Calls the route and gives back its status, headers and body. */
async function answer(method: string, folder: ConsoleReports) {
  const headers = new Map<string, string>()
  let status = 0
  let body = ''
  const response = {
    set statusCode(value: number) {
      status = value
    },
    setHeader: (name: string, value: string) => headers.set(name, value),
    end: (text: string) => {
      body = text
    },
  } as unknown as ServerResponse
  await capabilitiesRoute.handle({
    path: '/api/capabilities',
    search: '',
    request: { method } as IncomingMessage,
    response,
    reports: folder,
    drafts: null,
    warn: () => {},
    actor: () => undefined,
  })
  return { status, headers, body: JSON.parse(body) as unknown }
}

describe('localCapabilities', () => {
  it('offers nothing but the commands without drafts nor assist', () => {
    expect(localCapabilities(reports(), null)).toEqual({
      version: 1,
      mode: 'local',
      role: null,
      actions: [],
      commands: [...COMMAND_KINDS],
      maxCost: {},
    })
  })

  it('offers the corrections of a draft, but never its publication', () => {
    const { actions } = localCapabilities(reports(), drafts)
    expect(actions).toEqual([
      'draft:checks',
      'draft:anchors',
      'draft:accepts',
      'draft:rules',
      'draft:init',
      'draft:features',
    ])
  })

  it('offers the assist actions that ask the service, not the files of recommendations', () => {
    const folder = reports({
      plain: {
        cached: () => Promise.resolve(undefined),
        read: () => Promise.resolve(undefined),
      },
      draftDecision: {
        cached: () => Promise.resolve(undefined),
        draft: () => Promise.resolve(undefined),
      },
      recommendation: () => undefined,
    })
    expect(localCapabilities(folder, null).actions).toEqual([
      'assist:plain',
      'assist:draft',
    ])
  })
})

describe('the mentions of the hosted portal', () => {
  it('says false when COMPADR_NO_HINTS hides them, and nothing otherwise', () => {
    expect(localCapabilities(reports({ hints: false }), null).hints).toBe(false)
    expect(localCapabilities(reports(), null)).not.toHaveProperty('hints')
  })
})

describe('capabilitiesRoute', () => {
  it('answers GET with the capabilities, without a cache', async () => {
    const { status, headers, body } = await answer('GET', reports())
    expect(status).toBe(200)
    expect(headers.get('cache-control')).toBe('no-store')
    expect(body).toMatchObject({ version: 1, mode: 'local' })
  })

  it('refuses another method', async () => {
    const { status, headers } = await answer('POST', reports())
    expect(status).toBe(405)
    expect(headers.get('allow')).toBe('GET, HEAD')
  })
})
