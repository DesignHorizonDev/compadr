import { describe, expect, it } from 'vitest'
import { AnswerError, httpPortalSource } from './portal.ts'

const answer = (status: number, type: string, body: string) =>
  (() =>
    Promise.resolve(
      new Response(body, { status, headers: { 'content-type': type } })
    )) as unknown as typeof fetch

describe('httpPortalSource', () => {
  it('reads the overview of a portal', async () => {
    const source = httpPortalSource(
      answer(200, 'application/json; charset=utf-8', '{"repositories":[]}')
    )
    expect(await source.overview()).toEqual({ repositories: [] })
  })

  it('answers null when the server is the console alone', async () => {
    expect(
      await httpPortalSource(
        answer(200, 'text/html', '<!doctype html>')
      ).overview()
    ).toBeNull()
    expect(
      await httpPortalSource(answer(404, 'application/json', '{}')).overview()
    ).toBeNull()
  })

  it('fails on an error of the portal', async () => {
    await expect(
      httpPortalSource(answer(500, 'application/json', '{}')).queue()
    ).rejects.toThrow('/api/portal/queue answered 500')
  })

  it('fails when a proxy answers a failure of the route with a page', async () => {
    const page = answer(502, 'text/html', '<html>Bad gateway</html>')
    await expect(httpPortalSource(page).overview()).rejects.toThrow(
      '/api/portal/overview answered 502'
    )
    await expect(httpPortalSource(page).account()).rejects.toThrow(
      '/api/portal/account answered 502'
    )
    await expect(httpPortalSource(page).usage()).rejects.toThrow(
      '/api/portal/usage answered 502'
    )
  })

  it('gives the status of a failed answer to the caller', async () => {
    const refused = answer(403, 'application/json', '{"error":"forbidden"}')
    const failure = await httpPortalSource(refused)
      .usage()
      .catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(AnswerError)
    expect((failure as AnswerError).status).toBe(403)
    expect((failure as AnswerError).message).toBe('forbidden')
  })

  it('reads the plan of the account, or null without a hosted service', async () => {
    const plan =
      '{"plan":"Pro","endsAt":null,"renewsAt":"2027-01-04T00:00:00Z","links":[]}'
    expect(
      await httpPortalSource(answer(200, 'application/json', plan)).account()
    ).toEqual({
      plan: 'Pro',
      endsAt: null,
      renewsAt: '2027-01-04T00:00:00Z',
      links: [],
    })
    expect(
      await httpPortalSource(answer(404, 'application/json', '{}')).account()
    ).toBeNull()
  })

  it('reads the connections and the CI tokens, or null when the portal does not serve them', async () => {
    const connections = '{"connections":[]}'
    expect(
      await httpPortalSource(
        answer(200, 'application/json', connections)
      ).cliConnections()
    ).toEqual({ connections: [] })
    expect(
      await httpPortalSource(
        answer(404, 'application/json', '{}')
      ).cliConnections()
    ).toBeNull()
    expect(
      await httpPortalSource(
        answer(200, 'text/html', '<!doctype html>')
      ).ciTokens()
    ).toBeNull()
    await expect(
      httpPortalSource(
        answer(403, 'application/json', '{"error":"Administrators only."}')
      ).ciTokens()
    ).rejects.toThrow('Administrators only.')
  })

  it('repeats the token of the session on each write of the connections and the CI tokens', async () => {
    document.cookie = 'compadr_csrf=session-token'
    const requests: {
      url: string
      method: string
      headers: Headers
      body: unknown
    }[] = []
    const fetch = ((url: string, init: RequestInit = {}) => {
      requests.push({
        url,
        method: init.method ?? 'GET',
        headers: new Headers(init.headers),
        body: init.body,
      })
      return Promise.resolve(
        new Response('{"connections":[],"tokens":[],"repositories":[]}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    }) as unknown as typeof globalThis.fetch
    try {
      const source = httpPortalSource(fetch)
      await source.revokeCliConnection('a/b')
      await source.createCiToken({
        name: 'main',
        repositories: ['acme/api'],
        expiresInDays: 90,
      })
      await source.revokeCiToken('t1')
      await source.ciTokens()
    } finally {
      document.cookie = 'compadr_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
    }
    expect(requests.map(r => `${r.method} ${r.url}`)).toEqual([
      'DELETE /api/portal/cli-connections/a%2Fb',
      'POST /api/portal/ci-tokens',
      'DELETE /api/portal/ci-tokens/t1',
      'GET /api/portal/ci-tokens',
    ])
    expect(requests.map(r => r.headers.get('x-compadr-csrf'))).toEqual([
      'session-token',
      'session-token',
      'session-token',
      null,
    ])
    expect(JSON.parse(requests[1]?.body as string)).toEqual({
      name: 'main',
      repositories: ['acme/api'],
      expiresInDays: 90,
    })
  })

  it('reads the rules of publication, and repeats the token of the session on each change', async () => {
    document.cookie = 'compadr_csrf=session-token'
    const requests: {
      url: string
      method: string
      headers: Headers
      body: unknown
    }[] = []
    const fetch = ((url: string, init: RequestInit = {}) => {
      requests.push({
        url,
        method: init.method ?? 'GET',
        headers: new Headers(init.headers),
        body: init.body,
      })
      return Promise.resolve(
        new Response('{"editors":2,"defaultApprovals":1,"repositories":[]}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    }) as unknown as typeof globalThis.fetch
    try {
      const source = httpPortalSource(fetch)
      expect(await source.publicationRules()).toEqual({
        editors: 2,
        defaultApprovals: 1,
        repositories: [],
      })
      await source.setPublicationRule('acme/api', 2)
      await source.removePublicationRule('acme/api')
    } finally {
      document.cookie = 'compadr_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
    }
    expect(requests.map(r => `${r.method} ${r.url}`)).toEqual([
      'GET /api/portal/publication-rules',
      'PUT /api/portal/publication-rules/acme%2Fapi',
      'DELETE /api/portal/publication-rules/acme%2Fapi',
    ])
    expect(requests.map(r => r.headers.get('x-compadr-csrf'))).toEqual([
      null,
      'session-token',
      'session-token',
    ])
    expect(JSON.parse(requests[1]?.body as string)).toEqual({ approvals: 2 })
    // A portal without the rules answers 404: the page shows nothing.
    expect(
      await httpPortalSource(() =>
        Promise.resolve(new Response('{}', { status: 404 }))
      ).publicationRules()
    ).toBeNull()
  })
})
