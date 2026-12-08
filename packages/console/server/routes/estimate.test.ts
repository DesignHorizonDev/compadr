import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { ESTIMATE_API, type AssistEstimate } from '../../src/assist.ts'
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
  options: { method?: string; origin?: string } = {}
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
  const response = {
    set statusCode(value: number) {
      status = value
    },
    setHeader: () => {},
    end: (value: string) => {
      text = value
    },
  } as unknown as ServerResponse
  const warned: string[] = []
  await assistRoute.handle({
    path: `${ESTIMATE_API}/${kind}`,
    search: '',
    request,
    response,
    reports: folder,
    drafts: null,
    warn: message => warned.push(message),
    actor: () => undefined,
  })
  return { status, body: JSON.parse(text) as Record<string, unknown>, warned }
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
})
