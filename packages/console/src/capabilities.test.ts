import { describe, expect, it } from 'vitest'
import {
  CAPABILITIES_API,
  capabilitiesOf,
  draftActionsOf,
  type Action,
  httpCapabilitySource,
} from './capabilities.ts'

const BODY = {
  version: 1,
  mode: 'portal',
  role: 'editor',
  actions: ['draft:checks', 'assist:plain'],
  commands: ['anchor', 'pull-request'],
  maxCost: {},
}

function answering(response: Response): typeof fetch {
  return url => {
    expect(url).toBe(CAPABILITIES_API)
    return Promise.resolve(response)
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

describe('capabilitiesOf', () => {
  it('reads a body of version 1', () => {
    expect(capabilitiesOf(BODY)).toEqual(BODY)
  })

  it('ignores the names and the fields that it does not know', () => {
    expect(
      capabilitiesOf({
        ...BODY,
        actions: ['draft:checks', 'draft:later'],
        commands: ['later', 'drift'],
        maxCost: { plain: 2, later: 4, draft: -1 },
        extra: true,
      })
    ).toEqual({
      ...BODY,
      actions: ['draft:checks'],
      commands: ['drift'],
      maxCost: { plain: 2 },
    })
  })

  it('refuses another version, mode or shape', () => {
    expect(capabilitiesOf({ ...BODY, version: 2 })).toBeNull()
    expect(capabilitiesOf({ ...BODY, mode: 'cloud' })).toBeNull()
    expect(capabilitiesOf({ ...BODY, commands: 'anchor' })).toBeNull()
    expect(capabilitiesOf(null)).toBeNull()
  })

  it('reads an unknown role as none', () => {
    expect(capabilitiesOf({ ...BODY, role: 'owner' })?.role).toBeNull()
  })
})

describe('httpCapabilitySource', () => {
  it('reads the capabilities of the server', async () => {
    const source = httpCapabilitySource(answering(json(BODY)))
    expect(await source.read()).toEqual(BODY)
  })

  it('gives null for a server without the route', async () => {
    const missing = httpCapabilitySource(
      answering(json({ error: 'Not found' }, 404))
    )
    expect(await missing.read()).toBeNull()
    const page = httpCapabilitySource(
      answering(
        new Response('<!doctype html>', {
          headers: { 'content-type': 'text/html' },
        })
      )
    )
    expect(await page.read()).toBeNull()
  })
})

describe('draftActionsOf', () => {
  it('names the actions of correction by their route, without the publication', () => {
    expect([
      ...draftActionsOf({
        actions: [
          'draft:checks',
          'draft:init',
          'draft:publish',
          'assist:plain',
        ],
      }),
    ]).toEqual(['checks', 'init'])
  })

  it('ignores a name that is no action of correction', () => {
    // A server may send names that this console does not know yet.
    const actions = ['draft:unknown', 'draft:toString'] as unknown as Action[]
    expect([...draftActionsOf({ actions })]).toEqual([])
  })
})

describe('the optional views of the capabilities', () => {
  it('leaves the field out when the server does not send it', () => {
    expect(capabilitiesOf(BODY)).not.toHaveProperty('optionalViews')
  })

  it('keeps the names that the server sends, and drops what is not a name', () => {
    expect(
      capabilitiesOf({ ...BODY, optionalViews: ['documents', 3, null] })
        ?.optionalViews
    ).toEqual(['documents'])
    expect(
      capabilitiesOf({ ...BODY, optionalViews: [] })?.optionalViews
    ).toEqual([])
  })
})

describe('the mentions of the capabilities', () => {
  it('keeps hints only when the server hides the mentions', () => {
    expect(capabilitiesOf({ ...BODY, hints: false })?.hints).toBe(false)
    expect(capabilitiesOf({ ...BODY, hints: true })).not.toHaveProperty('hints')
    expect(capabilitiesOf(BODY)).not.toHaveProperty('hints')
  })
})
