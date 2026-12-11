import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { AssistCapReachedError, AssistRetryLaterError } from '@compadr/assist'
import {
  ASSIST_API,
  ESTIMATE_API,
  type AssistEstimate,
} from '../../src/assist.ts'
import { DraftDecisionExistsError } from '../draft-decision.ts'
import { PlainExcludedError } from '../plain.ts'
import { assistRoute } from './assist.ts'
import type { ConsoleReports } from './route.ts'

const ESTIMATE: AssistEstimate = {
  kind: 'plain',
  credits: 2,
  replay: false,
  remaining: null,
}

const unused = () => Promise.reject(new Error('not in this test'))

function reports(
  plainEstimate?: (id: string, decision: number) => Promise<unknown>,
  draftEstimate?: (id: string) => Promise<unknown>
): ConsoleReports {
  return {
    list: () => ({ reports: [], problems: [] }),
    get: () => undefined,
    reviews: () => Promise.resolve({ reviews: [], changes: [], problems: [] }),
    plain: {
      cached: unused,
      read: unused,
      ...(plainEstimate && {
        estimate: plainEstimate as () => Promise<AssistEstimate>,
      }),
    },
    draftDecision: {
      cached: unused,
      draft: unused,
      ...(draftEstimate && {
        estimate: draftEstimate as () => Promise<AssistEstimate>,
      }),
    },
  }
}

/** Sends a request to the route and gives back its status and body. */
async function answer(
  folder: ConsoleReports,
  kind: string,
  body: unknown,
  options: { method?: string; origin?: string; path?: string } = {}
) {
  const request = Readable.from([
    Buffer.from(JSON.stringify(body)),
  ]) as unknown as IncomingMessage
  request.method = options.method ?? 'POST'
  request.headers = {
    host: 'localhost:4173',
    origin: options.origin ?? 'http://localhost:4173',
    'content-type': 'application/json',
  }
  let status = 0
  let text = ''
  const headers: Record<string, string> = {}
  const response = {
    set statusCode(value: number) {
      status = value
    },
    setHeader: (name: string, value: string) => {
      headers[name] = value
    },
    end: (value: string) => {
      text = value
    },
  } as unknown as ServerResponse
  const warned: string[] = []
  await assistRoute.handle({
    path: options.path ?? `${ESTIMATE_API}/${kind}`,
    search: '',
    request,
    response,
    reports: folder,
    drafts: null,
    warn: message => warned.push(message),
    actor: () => undefined,
  })
  return {
    status,
    body: JSON.parse(text) as Record<string, unknown>,
    warned,
    headers,
  }
}

describe('the estimate route', () => {
  it('gives the estimate of a plain version, for its report and decision', async () => {
    const asked: [string, number][] = []
    const folder = reports((id, decision) => {
      asked.push([id, decision])
      return Promise.resolve(ESTIMATE)
    })
    const { status, body } = await answer(folder, 'plain', {
      report: 'api',
      decision: 4,
    })
    expect(status).toBe(200)
    expect(body).toEqual(ESTIMATE)
    expect(asked).toEqual([['api', 4]])
  })

  it('gives the estimate of a draft, for its branch report', async () => {
    const folder = reports(undefined, id =>
      Promise.resolve({ ...ESTIMATE, kind: 'draft', credits: id.length })
    )
    const { status, body } = await answer(folder, 'draft', {
      report: 'api--feat',
    })
    expect(status).toBe(200)
    expect(body.credits).toBe(9)
  })

  it('answers 404 without an estimator, and for another kind', async () => {
    expect((await answer(reports(), 'plain', { report: 'api' })).status).toBe(
      404
    )
    const folder = reports(() => Promise.resolve(ESTIMATE))
    expect((await answer(folder, 'consolidate', {})).status).toBe(404)
  })

  it('answers 404 for an unknown report', async () => {
    const folder = reports(() => Promise.resolve(undefined))
    const { status } = await answer(folder, 'plain', {
      report: 'gone',
      decision: 1,
    })
    expect(status).toBe(404)
  })

  it('refuses a body without a report or a decision', async () => {
    const folder = reports(() => Promise.resolve(ESTIMATE))
    expect((await answer(folder, 'plain', { decision: 1 })).status).toBe(400)
    expect(
      (await answer(folder, 'plain', { report: 'api', decision: 0 })).status
    ).toBe(400)
  })

  it('refuses another method and another site', async () => {
    const folder = reports(() => Promise.resolve(ESTIMATE))
    const body = { report: 'api', decision: 1 }
    expect(
      (await answer(folder, 'plain', body, { method: 'GET' })).status
    ).toBe(405)
    expect(
      (await answer(folder, 'plain', body, { origin: 'https://other.test' }))
        .status
    ).toBe(403)
  })

  it('answers as the action would for a record that never leaves, or a draft in the way', async () => {
    const excluded = await answer(
      reports(() => Promise.reject(new PlainExcludedError('stays'))),
      'plain',
      { report: 'api', decision: 1 }
    )
    expect(excluded.status).toBe(403)
    expect(excluded.body.excluded).toBe(true)
    const exists = await answer(
      reports(undefined, () =>
        Promise.reject(new DraftDecisionExistsError('in the way'))
      ),
      'draft',
      { report: 'api--feat' }
    )
    expect(exists.status).toBe(409)
  })

  it('answers 503 with a stable text when the estimate cannot be read', async () => {
    const { status, body, warned } = await answer(
      reports(() => Promise.reject(new Error('the estimator at /x failed'))),
      'plain',
      { report: 'api', decision: 1 }
    )
    expect(status).toBe(503)
    expect(body.error).toBe('The estimate cannot be read')
    expect(warned).toEqual(['the estimator at /x failed'])
  })

  it('relays whether the credits cover the call, when the estimator tells', async () => {
    const told = await answer(
      reports(() => Promise.resolve({ ...ESTIMATE, sufficient: false })),
      'plain',
      { report: 'api', decision: 1 }
    )
    expect(told.body).toEqual({ ...ESTIMATE, sufficient: false })
    const silent = await answer(
      reports(() => Promise.resolve(ESTIMATE)),
      'plain',
      { report: 'api', decision: 1 }
    )
    expect(silent.body).not.toHaveProperty('sufficient')
  })
})

describe('what the server offers', () => {
  const offered = (folder: ConsoleReports) =>
    answer(folder, '', {}, { method: 'GET', path: ASSIST_API })

  it('says whether it gives the cost of a call', async () => {
    expect((await offered(reports())).body).toEqual({
      plain: true,
      draft: true,
      estimates: false,
    })
    const plainOnly = await offered(reports(() => Promise.resolve(ESTIMATE)))
    expect(plainOnly.body.estimates).toBe(true)
    const draftOnly = await offered(
      reports(undefined, () => Promise.resolve(ESTIMATE))
    )
    expect(draftOnly.body.estimates).toBe(true)
  })
})

describe('a call that the service refuses', () => {
  /** A server whose calls fail with `error`, as its own code throws it. */
  const failing = (error: Error): ConsoleReports => ({
    ...reports(),
    plain: { cached: unused, read: () => Promise.reject(error) },
    draftDecision: { cached: unused, draft: () => Promise.reject(error) },
  })
  const calls = [
    ['a plain version', `${ASSIST_API}/api/plain/1`],
    ['a draft', `${ASSIST_API}/api--feat/draft`],
  ] as const

  it.each(calls)('answers 402 for %s past the cap', async (_, path) => {
    const { status, body, warned, headers } = await answer(
      failing(new AssistCapReachedError('the credits are used', 402)),
      '',
      {},
      { path }
    )
    expect(status).toBe(402)
    expect(body).toEqual({ error: 'the credits are used', refusal: 'cap' })
    expect(headers).not.toHaveProperty('retry-after')
    expect(warned).toEqual([])
  })

  it.each(calls)('answers 429 for %s, with the wait', async (_, path) => {
    const limited = await answer(
      failing(new AssistRetryLaterError('ask again later', 'requests', 12)),
      '',
      {},
      { path }
    )
    expect(limited.status).toBe(429)
    expect(limited.body).toEqual({
      error: 'ask again later',
      refusal: 'rate',
      retryAfter: 12,
    })
    expect(limited.headers['retry-after']).toBe('12')
    const saturated = await answer(
      failing(new AssistRetryLaterError('saturated', 'provider', null)),
      '',
      {},
      { path }
    )
    expect(saturated.status).toBe(429)
    expect(saturated.body).toEqual({ error: 'saturated', refusal: 'provider' })
  })

  it.each(calls)(
    'reads the refusal in the cause of the error of %s',
    async (_, path) => {
      const { status, body } = await answer(
        failing(
          new Error('the credits are used', {
            cause: new AssistCapReachedError('402', 402),
          })
        ),
        '',
        {},
        { path }
      )
      expect(status).toBe(402)
      expect(body).toEqual({ error: 'the credits are used', refusal: 'cap' })
    }
  )

  it.each(calls)('keeps 502 for a failure of %s', async (_, path) => {
    const { status, body, warned } = await answer(
      failing(new Error('the service answered 503')),
      '',
      {},
      { path }
    )
    expect(status).toBe(502)
    expect(body).toEqual({ error: 'the service answered 503' })
    expect(warned).toEqual(['the service answered 503'])
  })
})
