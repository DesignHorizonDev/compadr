import { describe, expect, it } from 'vitest'
import {
  AssistRefusedError,
  ESTIMATE_API,
  assistAvailability,
  fetchEstimateAnswer,
  httpDraftDecisionSource,
  httpPlainSource,
  type AssistEstimate,
} from './assist.ts'

const estimate = (values: Partial<AssistEstimate> = {}): AssistEstimate => ({
  kind: 'plain',
  credits: 2,
  replay: false,
  remaining: 7,
  ...values,
})

function answering(status: number, body: unknown) {
  const asked: { url: string; init?: RequestInit }[] = []
  const fetch = (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: url as string, init })
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    )
  }
  return { asked, fetch }
}

describe('what the server offers', () => {
  it('says whether the server gives the cost of a call, when it tells', async () => {
    expect(
      await assistAvailability(
        answering(200, { plain: true, draft: true, estimates: false }).fetch
      )
    ).toEqual({ plain: true, draft: true, estimates: false })
    // An older server does not tell.
    expect(
      await assistAvailability(
        answering(200, { plain: true, draft: true }).fetch
      )
    ).toEqual({ plain: true, draft: true })
  })
})

describe('a call that the service refuses', () => {
  it('tells the refusal of a draft from a failure, with the wait', async () => {
    const refused = await httpDraftDecisionSource(
      answering(429, {
        error: 'ask again later',
        refusal: 'rate',
        retryAfter: 12,
      }).fetch
    )
      .draft('shop--feat')
      .catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(AssistRefusedError)
    expect(refused).toMatchObject({
      message: 'ask again later',
      refusal: 'rate',
      retryAfter: 12,
    })
    const failed = await httpDraftDecisionSource(
      answering(502, { error: 'the service answered 503' }).fetch
    )
      .draft('shop--feat')
      .catch((error: unknown) => error)
    expect(failed).not.toBeInstanceOf(AssistRefusedError)
    expect((failed as Error).message).toBe('the service answered 503')
  })

  it('tells the refusal of a plain version, and ignores an unknown kind', async () => {
    const refused = await httpPlainSource(
      answering(402, { error: 'the credits are used', refusal: 'cap' }).fetch
    )
      .read('shop', 1)
      .catch((error: unknown) => error)
    expect(refused).toMatchObject({ refusal: 'cap', retryAfter: null })
    const unknown = await httpPlainSource(
      answering(402, { error: 'no', refusal: 'other' }).fetch
    )
      .read('shop', 1)
      .catch((error: unknown) => error)
    expect(unknown).not.toBeInstanceOf(AssistRefusedError)
  })
})

describe('the cost that a person reads before a call', () => {
  /** A server that answers `GET /api/assist`, then the estimate route. */
  function server(offer: unknown, status: number, body: unknown) {
    const asked: string[] = []
    const bodies: unknown[] = []
    const fetch = (url: string | URL | Request, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${url as string}`)
      if (init?.method === 'POST') bodies.push(JSON.parse(init.body as string))
      const [code, value] =
        init?.method === 'POST' ? [status, body] : [200, offer]
      return Promise.resolve(
        new Response(JSON.stringify(value), {
          status: code,
          headers: { 'content-type': 'application/json' },
        })
      )
    }
    return { asked, bodies, fetch }
  }
  const offers = { plain: true, draft: true }
  const answer = (offer: unknown, status: number, body: unknown) =>
    fetchEstimateAnswer(
      'draft',
      { report: 'shop--feat' },
      server(offer, status, body).fetch
    )

  it('gives the cost that the server tells', async () => {
    const told = estimate({ kind: 'draft', sufficient: true })
    expect(await answer({ ...offers, estimates: true }, 200, told)).toEqual({
      state: 'known',
      estimate: told,
    })
  })

  it('posts the report and the decision of a version in plain language', async () => {
    const told = estimate()
    const plain = server({ ...offers, estimates: true }, 200, told)
    expect(await httpPlainSource(plain.fetch).quote!('shop', 4)).toEqual({
      state: 'known',
      estimate: told,
    })
    expect(plain.asked).toEqual([
      'GET /api/assist',
      `POST ${ESTIMATE_API}/plain`,
    ])
    expect(plain.bodies).toEqual([{ report: 'shop', decision: 4 }])
  })

  it('reads whether the credits cover the call, when the server tells', async () => {
    const telling = { ...offers, estimates: true }
    expect(
      await answer(telling, 200, estimate({ sufficient: false }))
    ).toMatchObject({ estimate: { sufficient: false } })
    expect(
      (await answer(telling, 200, estimate())) as { estimate: object }
    ).not.toHaveProperty('estimate.sufficient')
    expect(
      await answer(telling, 200, { ...estimate(), sufficient: 'no' })
    ).toEqual({ state: 'unavailable' })
  })

  it('asks no cost from a server that says it gives none', async () => {
    const local = server({ ...offers, estimates: false }, 404, {})
    expect(
      await fetchEstimateAnswer('draft', { report: 'shop--feat' }, local.fetch)
    ).toEqual({ state: 'none' })
    expect(local.asked).toEqual(['GET /api/assist'])
  })

  it('reads the 404 of an older server as no cost', async () => {
    expect(await answer(offers, 404, {})).toEqual({ state: 'none' })
  })

  it('reads the 404 of a server that gives the cost of another kind as no cost', async () => {
    // `estimates` is true as soon as one kind of call has a cost.
    expect(
      await answer({ ...offers, estimates: true }, 404, { error: 'no' })
    ).toEqual({ state: 'none' })
  })

  it('says that the cost cannot be read now', async () => {
    const unavailable = { state: 'unavailable' }
    const telling = { ...offers, estimates: true }
    expect(await answer(telling, 503, { error: 'no' })).toEqual(unavailable)
    expect(await answer(telling, 200, { credits: 'two' })).toEqual(unavailable)
    // The server refuses the request itself.
    expect(await answer(telling, 403, { error: 'no' })).toEqual(unavailable)
    const offline = (url: string | URL | Request, init?: RequestInit) =>
      init?.method === 'POST'
        ? Promise.reject(new Error('offline'))
        : server(telling, 200, {}).fetch(url, init)
    expect(
      await fetchEstimateAnswer('draft', { report: 'shop--feat' }, offline)
    ).toEqual(unavailable)
  })

  it('says why the call cannot be made', async () => {
    expect(
      await answer(offers, 403, { error: 'every file stays', excluded: true })
    ).toEqual({ state: 'excluded', message: 'every file stays' })
    expect(await answer(offers, 409, { error: 'a draft waits' })).toEqual({
      state: 'waiting',
      message: 'a draft waits',
    })
  })
})
