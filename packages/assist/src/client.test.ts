import { ASSIST_SCHEMA_VERSION, type PlainRequest } from '@compadr/format'
import { describe, expect, it } from 'vitest'
import { keepAccepted } from './assist.ts'
import {
  AssistCapReachedError,
  AssistRetryLaterError,
  AssistServiceError,
  httpAssistClient,
  httpAssistOutcomes,
  httpAssistUsage,
  MAX_ANSWER_BYTES,
  oneLine,
  retryAfterOf,
} from './client.ts'
import { fakeAssistClient } from './fake.ts'

const request: PlainRequest = {
  kind: 'plain',
  schemaVersion: ASSIST_SCHEMA_VERSION,
  repository: { name: 'app', commit: 'a'.repeat(40), adrDir: 'docs/adr' },
  record: {
    number: 1,
    file: 'docs/adr/0001-billing.md',
    text: '# 1. Billing\n\nCharges go through one service.\n',
  },
}

function fetchAnswering(
  status: number,
  body: string,
  seen: Request[] = [],
  headers: Record<string, string> = {}
) {
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    seen.push(new Request(input, init))
    return Promise.resolve(new Response(body, { status, headers }))
  }) as typeof globalThis.fetch
}

describe('httpAssistClient', () => {
  it('posts the request with the token and reads the suggestion', async () => {
    const suggestion = await fakeAssistClient().suggest(request)
    const seen: Request[] = []
    const client = httpAssistClient({
      url: 'https://assist.test/',
      token: 'secret',
      fetch: fetchAnswering(200, JSON.stringify(suggestion), seen),
    })
    expect(await client.suggest(request)).toEqual(suggestion)
    expect(seen[0]!.url).toBe('https://assist.test/v1/assist/plain')
    expect(seen[0]!.method).toBe('POST')
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer secret')
    expect(await seen[0]!.json()).toEqual(request)
  })

  it('reads each 429 of the service: requests of a minute, failures of a day, saturated provider', async () => {
    const answer = async (body: string, headers: Record<string, string> = {}) =>
      (await httpAssistClient({
        url: 'https://assist.test',
        token: 't',
        fetch: fetchAnswering(429, body, [], headers),
      })
        .suggest(request)
        .catch((error: unknown) => error)) as AssistRetryLaterError
    const minute = await answer(
      JSON.stringify({
        error:
          'too many requests: 60 a minute at most, ask again in 12 seconds',
        retryAfter: 12,
      }),
      { 'retry-after': '12' }
    )
    expect(minute).toBeInstanceOf(AssistRetryLaterError)
    expect(minute).toMatchObject({
      status: 429,
      limit: 'requests',
      retryAfter: 12,
    })
    expect(minute.message).toBe(
      'the assist service takes fewer requests a minute. Nothing was sent to the model: ask again in 12 seconds'
    )
    const day = await answer(
      JSON.stringify({
        error: 'the model gave no usable answer to 20 requests today',
        failures: 20,
        limit: 20,
        retryAt: '2026-12-06T00:00:00.000Z',
      }),
      { 'retry-after': '5400' }
    )
    expect(day).toMatchObject({ limit: 'failures', retryAfter: 5400 })
    expect(day.message).toBe(
      'the model gave no usable answer to 20 requests today, the most that the assist service allows in a day. Nothing was sent to the model: ask again in 90 minutes'
    )
    // Without the header, the wait comes from retryAt.
    const dayWithoutHeader = (await httpAssistClient({
      url: 'https://assist.test',
      token: 't',
      fetch: fetchAnswering(
        429,
        JSON.stringify({
          error: 'the model gave no usable answer to 20 requests today',
          failures: 20,
          limit: 20,
          retryAt: '2026-12-06T00:00:00.000Z',
        })
      ),
      now: () => new Date('2026-12-05T21:00:00Z'),
    })
      .suggest(request)
      .catch((error: unknown) => error)) as AssistRetryLaterError
    expect(dayWithoutHeader).toMatchObject({
      limit: 'failures',
      retryAfter: 10_800,
    })
    expect(dayWithoutHeader.message).toContain('ask again in 3 hours')
    // A 429 without the fields of the service: the provider, or a proxy.
    const provider = await answer(
      JSON.stringify({ error: 'rate limited by the provider' })
    )
    expect(provider).toMatchObject({ limit: 'provider', retryAfter: null })
    expect(provider.message).toBe(
      'the provider of the model is saturated: ask again later (rate limited by the provider)'
    )
    const proxy = await answer('slow\u001b[31m down', { 'retry-after': '7' })
    expect(proxy).toMatchObject({ limit: 'provider', retryAfter: 7 })
    expect(proxy.message).toBe(
      'the provider of the model is saturated: ask again in 7 seconds (slow [31m down)'
    )
  })

  it('reads the seconds of Retry-After, as a number or an HTTP date', () => {
    const now = new Date('2026-12-05T12:00:00Z')
    expect(retryAfterOf(null, now)).toBeNull()
    expect(retryAfterOf(' 30 ', now)).toBe(30)
    expect(retryAfterOf('Sat, 05 Dec 2026 12:02:00 GMT', now)).toBe(120)
    expect(retryAfterOf('Sat, 05 Dec 2026 11:00:00 GMT', now)).toBe(0)
    expect(retryAfterOf('soon', now)).toBeNull()
  })

  it('reports a refusal, a body that is not JSON, and an answer outside the contract', async () => {
    const answer = async (status: number, body: string) =>
      httpAssistClient({
        url: 'https://assist.test',
        token: 't',
        fetch: fetchAnswering(status, body),
      })
        .suggest(request)
        .catch((error: unknown) => error)
    const refused = await answer(402, 'no credit left')
    expect(refused).toBeInstanceOf(AssistServiceError)
    // A 402 that does not name the cap is not read as the cap.
    expect(refused).not.toBeInstanceOf(AssistCapReachedError)
    expect(
      await answer(402, JSON.stringify({ error: 'pay the gateway' }))
    ).not.toBeInstanceOf(AssistCapReachedError)
    expect(refused).toMatchObject({ status: 402 })
    expect((refused as Error).message).toContain('no credit left')
    // The 402 of the service at the cap names the month and the cap.
    const capped = await answer(
      402,
      JSON.stringify({
        // A final period of the service is not doubled.
        error: 'the AI credits of 2026-11 are used: 4 of a cap of 4.',
        used: 4,
        cap: 4,
      })
    )
    expect(capped).toBeInstanceOf(AssistCapReachedError)
    expect((capped as Error).message).toBe(
      'the AI credits of 2026-11 are used: 4 of a cap of 4. Nothing was sent to the model: an administrator may raise the cap'
    )
    expect(((await answer(200, '<html>')) as Error).message).toContain(
      'other than JSON'
    )
    expect(
      ((await answer(200, '{"kind":"plain"}')) as Error).message
    ).toContain('does not follow the contract')
    const check = {
      ...(await fakeAssistClient().suggest(request)),
      kind: 'check',
      findings: [],
    }
    expect(
      ((await answer(200, JSON.stringify(check))) as Error).message
    ).toContain('a check suggestion to a plain request')
  })

  it('reports a service that does not answer, and refuses an address without a scheme', async () => {
    const client = httpAssistClient({
      url: 'https://assist.test',
      token: 't',
      fetch: () => Promise.reject(new Error('connection refused')),
    })
    await expect(client.suggest(request)).rejects.toThrow('did not answer')
    for (const url of [
      'assist.test',
      'http://assist.test',
      'http://127.0.0.1.example.com',
    ]) {
      expect(() => httpAssistClient({ url, token: 't' }), url).toThrow(
        AssistServiceError
      )
    }
    for (const url of [
      'https://assist.test',
      'http://localhost:5199',
      'http://127.0.0.1',
      'http://[::1]:80/',
    ]) {
      expect(() => httpAssistClient({ url, token: 't' }), url).not.toThrow()
    }
  })

  it('reports a body that stops before its end', async () => {
    const broken = new ReadableStream({
      start(controller) {
        controller.error(new Error('connection reset'))
      },
    })
    const client = httpAssistClient({
      url: 'https://assist.test',
      token: 't',
      fetch: () => Promise.resolve(new Response(broken, { status: 200 })),
    })
    const error = await client.suggest(request).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AssistServiceError)
    expect((error as Error).message).toContain('could not be read')
  })
})

describe('httpAssistClient, before a request leaves', () => {
  it('refuses a token on two lines without quoting it, and sends nothing', async () => {
    const seen: Request[] = []
    for (const token of [
      'tok-AAAA\ntok-BBBB',
      'tok-CCCC tok-DDDD',
      'tok-é-EEEE',
    ]) {
      const error = await httpAssistClient({
        url: 'https://assist.test',
        token,
        fetch: fetchAnswering(200, '{}', seen),
      })
        .suggest(request)
        .then(
          () => new Error('no error'),
          (caught: unknown) => caught as Error
        )
      expect(error).toBeInstanceOf(AssistServiceError)
      expect(error.message).toContain(
        'set COMPADR_ASSIST_TOKEN again, on one line'
      )
      expect(error.message).not.toContain('tok-')
    }
    await expect(
      httpAssistUsage({
        url: 'https://assist.test',
        token: 'tok-AAAA\ntok-BBBB',
        fetch: fetchAnswering(200, '{}', seen),
      }).usage()
    ).rejects.toBeInstanceOf(AssistServiceError)
    expect(seen).toHaveLength(0)
  })

  it('names an empty token as empty', async () => {
    for (const token of ['', '  \n']) {
      await expect(
        httpAssistClient({
          url: 'https://assist.test',
          token,
          fetch: fetchAnswering(200, '{}'),
        }).suggest(request)
      ).rejects.toThrow(
        'the token of the assist service is empty: set COMPADR_ASSIST_TOKEN'
      )
    }
  })

  it('keeps a token with a final line break, as an environment gives it', async () => {
    const suggestion = await fakeAssistClient().suggest(request)
    const seen: Request[] = []
    await httpAssistClient({
      url: 'https://assist.test',
      token: 'secret\n',
      fetch: fetchAnswering(200, JSON.stringify(suggestion), seen),
    }).suggest(request)
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer secret')
  })

  it('refuses to follow a redirect', async () => {
    const seen: RequestInit[] = []
    const fetch = ((_: unknown, init?: RequestInit) => {
      seen.push(init!)
      return Promise.reject(new TypeError('fetch failed'))
    }) as typeof globalThis.fetch
    await expect(
      httpAssistClient({
        url: 'https://assist.test',
        token: 't',
        fetch,
      }).suggest(request)
    ).rejects.toBeInstanceOf(AssistServiceError)
    await expect(
      httpAssistUsage({ url: 'https://assist.test', token: 't', fetch }).usage()
    ).rejects.toBeInstanceOf(AssistServiceError)
    expect(seen.map(init => init.redirect)).toEqual(['error', 'error'])
  })
})

describe('httpAssistClient, on a hostile answer', () => {
  const client = (fetch: typeof globalThis.fetch) =>
    httpAssistClient({ url: 'https://assist.test', token: 't', fetch })

  it('refuses an answer larger than the limit, announced or not', async () => {
    const big = 'x'.repeat(MAX_ANSWER_BYTES + 1)
    const announced = (() =>
      Promise.resolve(
        new Response('{}', {
          status: 200,
          headers: { 'content-length': String(MAX_ANSWER_BYTES + 1) },
        })
      )) as typeof globalThis.fetch
    for (const fetch of [fetchAnswering(200, big), announced]) {
      await expect(client(fetch).suggest(request)).rejects.toThrow(
        `the answer is larger than ${MAX_ANSWER_BYTES} bytes`
      )
    }
  })

  it('keeps the control characters of an answer out of its texts', async () => {
    const suggestion = await fakeAssistClient().suggest(request)
    const hostile = JSON.parse(JSON.stringify(suggestion)) as {
      provenance: { model: string }
    }
    hostile.provenance.model = 'model\u001b]0;title\u0007\u001b[2J\u009b31m'
    const read = await client(
      fetchAnswering(200, JSON.stringify(hostile))
    ).suggest(request)
    expect(read.provenance.model).toBe(
      'model\ufffd]0;title\ufffd\ufffd[2J\ufffd31m'
    )
  })

  it('refuses a deeply nested answer as an answer outside the contract', async () => {
    for (const body of [
      '['.repeat(1_000_000) + ']'.repeat(1_000_000),
      '{"a":'.repeat(300_000) + '1' + '}'.repeat(300_000),
    ]) {
      await expect(
        client(fetchAnswering(200, body)).suggest(request)
      ).rejects.toBeInstanceOf(AssistServiceError)
    }
  })

  it('quotes an error body on one line', async () => {
    await expect(
      client(fetchAnswering(500, 'boom\n::error::forged\u001b[31m')).suggest(
        request
      )
    ).rejects.toThrow(
      'the assist service answered 500: boom ::error::forged [31m'
    )
  })

  it('writes a text on one line', () => {
    expect(oneLine('a\r\n::add-mask::b\tc')).toBe('a ::add-mask::b c')
  })
})

describe('keepAccepted', () => {
  it('keeps nothing when the guard rejects the whole suggestion', async () => {
    const suggestion = await fakeAssistClient().suggest(request)
    expect(
      keepAccepted(suggestion, {
        ok: false,
        problems: [
          {
            level: 'error',
            code: 'input-hash-mismatch',
            item: '',
            message: '',
          },
        ],
      })
    ).toEqual({ suggestion: null, rejected: 0 })
  })
})

describe('httpAssistUsage', () => {
  const usage = {
    month: '2026-11',
    included: 100,
    cap: 120,
    capSet: true,
    used: 12,
    byKind: { check: 12 },
    byRepository: { app: 12 },
  }

  it('reads the use of the month and sets the cap with the token', async () => {
    const seen: Request[] = []
    const client = httpAssistUsage({
      url: 'https://assist.test/',
      token: 'secret',
      fetch: fetchAnswering(200, JSON.stringify(usage), seen),
    })
    expect(await client.usage()).toEqual(usage)
    expect(await client.setCap(null)).toEqual(usage)
    expect(seen.map(r => [r.method, r.url])).toEqual([
      ['GET', 'https://assist.test/v1/usage'],
      ['PUT', 'https://assist.test/v1/usage/cap'],
    ])
    expect(seen[1]!.headers.get('authorization')).toBe('Bearer secret')
    expect(await seen[1]!.json()).toEqual({ cap: null })
  })

  it('reads the setting of the outcome signal, and sets it', async () => {
    const seen: Request[] = []
    const client = httpAssistUsage({
      url: 'https://assist.test',
      token: 'secret',
      fetch: fetchAnswering(
        200,
        JSON.stringify({ ...usage, outcomes: false }),
        seen
      ),
    })
    expect((await client.usage()).outcomes).toBe(false)
    expect(await client.setOutcomes!(false)).toEqual({
      ...usage,
      outcomes: false,
    })
    expect([seen[1]!.method, seen[1]!.url]).toEqual([
      'PUT',
      'https://assist.test/v1/usage/outcomes',
    ])
    expect(await seen[1]!.json()).toEqual({ outcomes: false })
    // A service that records no outcome gives no setting.
    const without = httpAssistUsage({
      url: 'https://assist.test',
      token: 'secret',
      fetch: fetchAnswering(200, JSON.stringify(usage)),
    })
    expect(await without.usage()).not.toHaveProperty('outcomes')
  })

  it('keeps the credits of the packs when the service gives them', async () => {
    const withPacks = httpAssistUsage({
      url: 'https://assist.test',
      token: 'secret',
      fetch: fetchAnswering(
        200,
        JSON.stringify({ ...usage, packBalance: 180, packsUsed: 20 })
      ),
    })
    expect(await withPacks.usage()).toEqual({ ...usage, packBalance: 180 })
    const without = httpAssistUsage({
      url: 'https://assist.test',
      token: 'secret',
      fetch: fetchAnswering(200, JSON.stringify(usage)),
    })
    expect(await without.usage()).not.toHaveProperty('packBalance')
    const invalid = httpAssistUsage({
      url: 'https://assist.test',
      token: 'secret',
      fetch: fetchAnswering(200, JSON.stringify({ ...usage, packBalance: -1 })),
    })
    expect(await invalid.usage()).not.toHaveProperty('packBalance')
  })

  it('reports an error of the service and an answer outside the contract', async () => {
    const failing = (status: number, body: string) =>
      httpAssistUsage({
        url: 'https://assist.test',
        token: 't',
        fetch: fetchAnswering(status, body),
      })
        .usage()
        .then(
          () => new AssistServiceError('no error'),
          (error: unknown) => error as AssistServiceError
        )
    const refused = await failing(
      400,
      JSON.stringify({ error: 'the cap must be a whole number' })
    )
    expect(refused).toBeInstanceOf(AssistServiceError)
    expect(refused.message).toBe(
      'the assist service answered 400: the cap must be a whole number'
    )
    expect(
      (await failing(200, JSON.stringify({ ...usage, used: -1 }))).message
    ).toContain('does not follow the contract')
    expect(() =>
      httpAssistUsage({ url: 'http://assist.example.com', token: 't' })
    ).toThrow('must start with https://')
  })
})

describe('httpAssistOutcomes', () => {
  const outcome = {
    inputHash: 'a'.repeat(64),
    kind: 'draft' as const,
    outcome: 'followed' as const,
  }

  it('posts an outcome with the token, and no text of the suggestion', async () => {
    const seen: Request[] = []
    await httpAssistOutcomes({
      url: 'https://assist.test/',
      token: 'secret',
      // A 204 carries no body.
      fetch: (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        seen.push(new Request(input, init))
        return Promise.resolve(new Response(null, { status: 204 }))
      },
    }).report(outcome)
    expect([seen[0]!.method, seen[0]!.url]).toEqual([
      'POST',
      'https://assist.test/v1/outcome',
    ])
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer secret')
    expect(await seen[0]!.json()).toEqual({ item: '', ...outcome })
  })

  it('takes a signal turned off and a service without outcomes as nothing to do', async () => {
    for (const status of [202, 404]) {
      await expect(
        httpAssistOutcomes({
          url: 'https://assist.test',
          token: 't',
          fetch: fetchAnswering(status, '{}'),
        }).report(outcome)
      ).resolves.toBeUndefined()
    }
  })

  it('reports a failure of the service, and refuses an address without TLS', async () => {
    await expect(
      httpAssistOutcomes({
        url: 'https://assist.test',
        token: 't',
        fetch: fetchAnswering(500, '{}'),
      }).report(outcome)
    ).rejects.toBeInstanceOf(AssistServiceError)
    expect(() =>
      httpAssistOutcomes({ url: 'http://assist.test', token: 't' })
    ).toThrow(AssistServiceError)
  })
})
