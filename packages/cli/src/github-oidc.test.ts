// The exchange of an OIDC token of GitHub Actions, against a fake token
// endpoint of GitHub and a fake hosted service on this machine. Nothing
// leaves the machine.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeAssistClient } from '@compadr/assist'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import type { AssistRequest } from '@compadr/format'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resolveConnection } from './connection.ts'
import { OidcExchangeError, openConnection } from './github-oidc.ts'
import { main, type MainOptions } from './main.ts'

// The tokens are built at run time, so that no scanner reads a token in the
// sources. None of them is a real credential.
const REQUEST_TOKEN = 'actions-request-' + 'r3Q'.repeat(8)
const JWT = [
  'eyJhbGciOiJSUzI1NiIsImtpZCI6ImZha2UifQ',
  'eyJpc3MiOiJmYWtlIiwiYXVkIjoiZmFrZSJ9',
  'c2lnbmF0dXJlLW9mLWEtZmFrZS1pc3N1ZXI',
].join('.')
const SHORT = 'cmpd_oidc_' + 'S7t'.repeat(12)
const PERSON = 'cmpd_u_' + 'P5q'.repeat(12)
/** The expiry of the short token: one hour after the start of the run. */
const EXPIRES = new Date(Date.now() + 60 * 60 * 1000).toISOString()

interface Received {
  method: string
  path: string
  authorization: string | undefined
  repository: string | undefined
  body: unknown
}

interface Answer {
  status: number
  body: unknown
  headers?: Record<string, string>
}

/** A server on this machine that records each request and answers it. */
class FakeServer {
  received: Received[] = []
  respond: ((request: Received) => Answer | undefined) | undefined
  url = ''
  private server: Server | undefined

  private readonly answer: (request: Received) => Promise<Answer>

  constructor(answer: (request: Received) => Promise<Answer>) {
    this.answer = answer
  }

  async start(): Promise<void> {
    this.server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        const received: Received = {
          method: request.method ?? '',
          path: request.url ?? '',
          authorization: request.headers.authorization,
          repository: request.headers['compadr-repository'] as
            string | undefined,
          body: text === '' ? undefined : JSON.parse(text),
        }
        this.received.push(received)
        const given = this.respond?.(received)
        void (
          given === undefined ? this.answer(received) : Promise.resolve(given)
        ).then(answer => {
          response.writeHead(answer.status, {
            'content-type': 'application/json',
            ...answer.headers,
          })
          response.end(JSON.stringify(answer.body))
        })
      })
    })
    await new Promise<void>(done =>
      this.server!.listen(0, '127.0.0.1', () => done())
    )
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  stop(): Promise<void> {
    return new Promise(done => this.server!.close(() => done()))
  }
}

/** The token endpoint of GitHub Actions, for the request token above. */
const github = new FakeServer(request =>
  Promise.resolve(
    request.authorization === `bearer ${REQUEST_TOKEN}` &&
      request.path.startsWith('/_apis/oidc/token?')
      ? { status: 200, body: { value: JWT } }
      : { status: 401, body: { message: 'Bad credentials' } }
  )
)

/**
 * The hosted service: it exchanges the JWT for a short token of the
 * repository acme/billing, then serves that token as a principal of a CI.
 */
const service = new FakeServer(async request => {
  if (request.path === '/v1/cli/oidc' && request.method === 'POST') {
    const body = request.body as { token?: unknown; portal?: unknown }
    if (body.token !== JWT) {
      return {
        status: 401,
        body: { error: 'oidc-invalid', message: 'The OIDC token is invalid.' },
      }
    }
    return {
      status: 200,
      body: {
        token: SHORT,
        token_type: 'bearer',
        portal: body.portal,
        portal_url: `https://app.compadr.io/${String(body.portal)}`,
        repository: 'acme/billing',
        expires_at: EXPIRES,
      },
    }
  }
  if (request.authorization !== `Bearer ${SHORT}`) {
    return {
      status: 401,
      body: { error: 'token', message: 'The token is not valid.' },
    }
  }
  if (request.path === '/v1/cli/whoami') {
    return {
      status: 200,
      body: {
        portal: 'acme',
        portal_url: 'https://app.compadr.io/acme',
        role: 'ci',
        ci: {
          name: 'GitHub Actions',
          kind: 'oidc',
          repositories: ['acme/billing'],
        },
        plan: 'pro',
        expires_at: EXPIRES,
      },
    }
  }
  if (request.path.startsWith('/v1/assist/')) {
    if (request.repository !== 'acme/billing') {
      return {
        status: 403,
        body: { error: 'repository', message: 'Not this repository.' },
      }
    }
    return {
      status: 200,
      body: await fakeAssistClient({
        now: () => new Date('2026-12-06T10:00:00Z'),
      }).suggest(request.body as AssistRequest),
    }
  }
  if (request.path === '/v1/usage') {
    return {
      status: 403,
      body: {
        error: 'admin',
        message: 'Only an administrator of the portal reads the credits.',
      },
    }
  }
  return { status: 404, body: { error: 'not-found', message: 'Not found.' } }
})

const record = [
  '# 1. Billing',
  '',
  'Status: Accepted',
  '',
  '## Decision',
  '',
  'Charges go through `server/billing/charge.ts`, and never twice.',
  '',
].join('\n')

const diff = [
  'diff --git a/server/billing/charge.ts b/server/billing/charge.ts',
  '--- a/server/billing/charge.ts',
  '+++ b/server/billing/charge.ts',
  '@@ -1,2 +1,3 @@',
  ' // ADR-0001',
  ' export const charge = 1',
  '+export const again = charge',
  '',
].join('\n')

let fixture: FixtureRepo
let root: string
let files = 0

beforeAll(async () => {
  await github.start()
  await service.start()
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-billing.md': record,
        'server/billing/charge.ts': '// ADR-0001\nexport const charge = 1\n',
        'docs/adr/compadr.yml': 'assist:\n  semantic: true\n',
      },
    },
  ])
  execFileSync('git', [
    '-C',
    fixture.path,
    'remote',
    'add',
    'origin',
    'https://github.com/acme/billing.git',
  ])
  root = mkdtempSync(join(tmpdir(), 'compadr-oidc-'))
})

afterAll(async () => {
  await github.stop()
  await service.stop()
  fixture.remove()
  rmSync(root, { recursive: true, force: true })
})

beforeEach(() => {
  for (const fake of [github, service]) {
    fake.received = []
    fake.respond = undefined
  }
})

/** A path where no hosts.json exists, as on a runner. */
function noHostsFile(): string {
  files += 1
  return join(root, `config-${files}`, 'compadr', 'hosts.json')
}

/** The variables without some of them. */
function without(
  env: Record<string, string>,
  ...names: string[]
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !names.includes(name))
  )
}

/** The variables of a job with `permissions: id-token: write`. */
function actions(extra: Record<string, string> = {}): Record<string, string> {
  return {
    GITHUB_ACTIONS: 'true',
    CI: 'true',
    COMPADR_HOST: service.url,
    ACTIONS_ID_TOKEN_REQUEST_URL: `${github.url}/_apis/oidc/token?api-version=2.0`,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: REQUEST_TOKEN,
    ...extra,
  }
}

async function run(argv: string[], env: MainOptions['env']) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(
    argv,
    { out: line => out.push(line), err: line => err.push(line) },
    {
      readStdin: () => Promise.resolve(diff),
      env,
      hostsFile: noHostsFile(),
    }
  )
  const text = `${out.join('\n')}\n${err.join('\n')}`
  // No token ever reaches an output.
  for (const token of [JWT, SHORT, REQUEST_TOKEN]) {
    expect(text).not.toContain(token)
  }
  return { code, out: out.join('\n'), err: err.join('\n') }
}

const check = (...extra: string[]) => [
  'check',
  fixture.path,
  '--diff',
  '-',
  '--semantic',
  ...extra,
]

describe('the read order with GitHub Actions OIDC', () => {
  it('applies only when a portal is named and the job may ask for a token', () => {
    const file = noHostsFile()
    expect(
      resolveConnection({ env: actions({ COMPADR_PORTAL: 'acme' }), file })
    ).toMatchObject({ source: 'github-oidc', portal: 'acme', url: service.url })
    expect(
      resolveConnection({ env: actions(), file, portal: 'acme' })
    ).toMatchObject({ source: 'github-oidc', portal: 'acme' })
    expect(resolveConnection({ env: actions(), file })).toBeUndefined()
    const half = without(
      actions({ COMPADR_PORTAL: 'acme' }),
      'ACTIONS_ID_TOKEN_REQUEST_TOKEN'
    )
    expect(resolveConnection({ env: half, file })).toBeUndefined()
  })

  it('takes --portal before COMPADR_PORTAL', () => {
    expect(
      resolveConnection({
        env: actions({ COMPADR_PORTAL: 'acme' }),
        file: noHostsFile(),
        portal: 'beta',
      })
    ).toMatchObject({ portal: 'beta' })
  })

  it('comes after COMPADR_TOKEN and the assist variables', () => {
    expect(
      resolveConnection({
        env: actions({ COMPADR_PORTAL: 'acme', COMPADR_TOKEN: PERSON }),
        file: noHostsFile(),
      })
    ).toMatchObject({ source: 'token-variable' })
    expect(
      resolveConnection({
        env: actions({
          COMPADR_PORTAL: 'acme',
          COMPADR_ASSIST_URL: 'https://assist.example.com',
          COMPADR_ASSIST_TOKEN: 'secret',
        }),
        file: noHostsFile(),
        assist: true,
      })
    ).toMatchObject({ source: 'assist-variables' })
  })

  it('refuses a COMPADR_PORTAL that is not the name of a portal, when a step reads it', () => {
    expect(() =>
      resolveConnection({
        env: actions({ COMPADR_PORTAL: 'acme/../x' }),
        file: noHostsFile(),
      })
    ).toThrow('COMPADR_PORTAL=acme/../x is not the name of a portal')
    expect(() =>
      resolveConnection({
        env: { COMPADR_PORTAL: 'acme/../x' },
        file: noHostsFile(),
      })
    ).toThrow('COMPADR_PORTAL=acme/../x is not the name of a portal')
  })

  it('reads no COMPADR_PORTAL before COMPADR_TOKEN and the assist variables', () => {
    const env = actions({ COMPADR_PORTAL: 'acme/../x' })
    expect(
      resolveConnection({
        env: { ...env, COMPADR_TOKEN: PERSON },
        file: noHostsFile(),
      })
    ).toMatchObject({ source: 'token-variable' })
    expect(
      resolveConnection({
        env: {
          ...env,
          COMPADR_ASSIST_URL: 'https://assist.example.com',
          COMPADR_ASSIST_TOKEN: 'secret',
        },
        file: noHostsFile(),
        assist: true,
      })
    ).toMatchObject({ source: 'assist-variables' })
  })

  it('still refuses an invalid --portal before COMPADR_TOKEN', () => {
    expect(() =>
      resolveConnection({
        env: { COMPADR_TOKEN: PERSON },
        file: noHostsFile(),
        portal: '../acme',
      })
    ).toThrow('../acme is not the name of a portal')
  })

  it('asks GitHub for a token of the host, then exchanges it', async () => {
    const connection = await openConnection({
      env: actions({ COMPADR_PORTAL: 'acme' }),
      file: noHostsFile(),
    })
    expect(connection).toEqual({
      source: 'github-oidc',
      url: service.url,
      token: SHORT,
      portal: 'acme',
      repository: 'acme/billing',
      portalUrl: 'https://app.compadr.io/acme',
      expiresAt: EXPIRES,
    })
    expect(github.received).toHaveLength(1)
    const asked = new URL(github.received[0]!.path, github.url)
    expect(asked.searchParams.get('api-version')).toBe('2.0')
    expect(asked.searchParams.get('audience')).toBe(service.url)
    expect(service.received).toEqual([
      {
        method: 'POST',
        path: '/v1/cli/oidc',
        authorization: undefined,
        repository: undefined,
        body: { token: JWT, portal: 'acme' },
      },
    ])
  })

  it('asks for the token of a host without its final slash', async () => {
    await openConnection({
      env: actions({ COMPADR_PORTAL: 'acme', COMPADR_HOST: `${service.url}/` }),
      file: noHostsFile(),
    })
    const asked = new URL(github.received[0]!.path, github.url)
    expect(asked.searchParams.get('audience')).toBe(service.url)
  })
})

describe('compadr check --semantic with GitHub Actions OIDC', () => {
  it('sends the change with the short token and its repository', async () => {
    const { code, err } = await run(
      check(),
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(code, err).toBe(0)
    expect(github.received).toHaveLength(1)
    expect(service.received.map(r => r.path)).toEqual([
      '/v1/cli/oidc',
      '/v1/assist/check',
    ])
    expect(service.received[1]).toMatchObject({
      authorization: `Bearer ${SHORT}`,
      repository: 'acme/billing',
    })
    expect(err).not.toContain('Semantic check skipped')
  })

  it('sends nothing at all without a named portal', async () => {
    const { code, err } = await run(check(), actions())
    expect(code).toBe(0)
    expect(err).toContain('Semantic check skipped')
    expect(github.received).toHaveLength(0)
    expect(service.received).toHaveLength(0)
  })

  it('skips the AI, and names the permission, when the job has no OIDC token', async () => {
    const env = without(
      actions({ COMPADR_PORTAL: 'acme' }),
      'ACTIONS_ID_TOKEN_REQUEST_URL',
      'ACTIONS_ID_TOKEN_REQUEST_TOKEN'
    )
    const { code, err } = await run(check(), env)
    expect(code).toBe(0)
    expect(err).toContain('Semantic check skipped')
    expect(err).toContain(
      'the workflow gives no OIDC token for the portal acme'
    )
    expect(err).toContain('permissions: id-token: write')
    expect(github.received).toHaveLength(0)
    expect(service.received).toHaveLength(0)
  })

  it.each([
    [400, 'oidc-invalid', false],
    [401, 'oidc-invalid', false],
    [403, 'repository', false],
    [403, 'portal-unavailable', false],
    [403, 'plan', false],
    [429, 'rate', true],
    [503, 'oidc-unavailable', true],
    [503, 'repository', true],
  ])(
    'skips the AI on a %i %s of the exchange',
    async (status, reason, transient) => {
      service.respond = request =>
        request.path === '/v1/cli/oidc'
          ? {
              status,
              body: { error: reason, message: `Refused for ${reason}.` },
              ...(status === 429 ? { headers: { 'retry-after': '30' } } : {}),
            }
          : undefined
      const { code, err } = await run(
        check(),
        actions({ COMPADR_PORTAL: 'acme' })
      )
      expect(code).toBe(0)
      expect(err).toContain('Semantic check skipped')
      expect(err).toContain(`${reason}: Refused for ${reason}.`)
      if (transient) expect(err).toMatch(/try again (later|in 30 second)/)
      else expect(err).toContain('refused the OIDC token')
      expect(service.received.map(r => r.path)).toEqual(['/v1/cli/oidc'])
    }
  )

  it.each([
    [500, true],
    [403, false],
  ])(
    'skips the AI when GitHub answers %i for the OIDC token',
    async (status, transient) => {
      github.respond = () => ({ status, body: { message: 'No.' } })
      const { code, err } = await run(
        check(),
        actions({ COMPADR_PORTAL: 'acme' })
      )
      expect(code).toBe(0)
      expect(err).toContain(
        `GitHub Actions gave no OIDC token (it answered ${status})`
      )
      if (transient) expect(err).toContain('try again later')
      expect(service.received).toHaveLength(0)
    }
  )

  it('skips the AI when GitHub gives something else than a JWT', async () => {
    github.respond = () => ({ status: 200, body: { value: 'not a token' } })
    const { code, err } = await run(
      check(),
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(code).toBe(0)
    expect(err).toContain('an OIDC token in an unknown form')
    expect(service.received).toHaveLength(0)
  })

  it('refuses a short token in an unknown format', async () => {
    service.respond = request =>
      request.path === '/v1/cli/oidc'
        ? {
            status: 200,
            body: {
              token: PERSON,
              portal: 'acme',
              repository: 'acme/billing',
              expires_at: EXPIRES,
            },
          }
        : undefined
    const { code, err } = await run(
      check(),
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(code).toBe(0)
    expect(err).toContain('unknown format')
    expect(service.received.map(r => r.path)).toEqual(['/v1/cli/oidc'])
  })

  it('sends nothing to the AI for another repository than the token', async () => {
    const { code, err } = await run(
      check('--repository', 'acme/ledger'),
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(code).toBe(0)
    expect(err).toContain(
      'the OIDC token of the workflow serves acme/billing, not acme/ledger'
    )
    expect(service.received.map(r => r.path)).toEqual(['/v1/cli/oidc'])
  })

  it('uses COMPADR_TOKEN first, without asking GitHub', async () => {
    service.respond = request =>
      request.authorization === `Bearer ${PERSON}`
        ? { status: 403, body: { error: 'seat', message: 'No seat.' } }
        : undefined
    const { code } = await run(
      check(),
      actions({ COMPADR_PORTAL: 'acme', COMPADR_TOKEN: PERSON })
    )
    expect(code).toBe(0)
    expect(github.received).toHaveLength(0)
    expect(service.received.map(r => r.path)).toEqual(['/v1/assist/check'])
  })
})

describe('compadr auth status with GitHub Actions OIDC', () => {
  it('makes the exchange and shows the portal, the repository and the expiry', async () => {
    const { code, out } = await run(
      ['auth', 'status'],
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(code).toBe(0)
    expect(out).toContain('Source: GitHub Actions OIDC')
    expect(out).toContain('Portal: acme')
    expect(out).toContain('Role: ci')
    expect(out).toContain('Repository: acme/billing')
    expect(out).toContain(`Token expires: ${EXPIRES}`)
    expect(out).not.toContain('Login:')
    expect(service.received.map(r => r.path)).toEqual([
      '/v1/cli/oidc',
      '/v1/cli/whoami',
    ])
  })

  it('writes the result as JSON, without a token', async () => {
    const { code, out } = await run(
      ['auth', 'status', '--json'],
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(code).toBe(0)
    expect(JSON.parse(out)).toMatchObject({
      source: 'github-oidc',
      portal: 'acme',
      repository: 'acme/billing',
      expires_at: EXPIRES,
      accepted: true,
      identity: { role: 'ci' },
    })
  })

  it('says why the exchange failed, and exits with 1', async () => {
    service.respond = request =>
      request.path === '/v1/cli/oidc'
        ? {
            status: 403,
            body: { error: 'plan', message: 'The plan does not give it.' },
          }
        : undefined
    const text = await run(
      ['auth', 'status'],
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(text.code).toBe(1)
    expect(text.out).toContain('Source: GitHub Actions OIDC')
    expect(text.err).toContain('plan: The plan does not give it.')
    const json = await run(
      ['auth', 'status', '--json'],
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(json.code).toBe(1)
    expect(JSON.parse(json.out)).toMatchObject({
      source: 'github-oidc',
      checked: true,
      accepted: false,
      refusal: { status: 403, reason: 'plan' },
    })
  })

  it('names the permission when the job has no OIDC token', async () => {
    const { code, err } = await run(['auth', 'status'], {
      GITHUB_ACTIONS: 'true',
      COMPADR_HOST: service.url,
      COMPADR_PORTAL: 'acme',
    })
    expect(code).toBe(1)
    expect(err).toContain('permissions: id-token: write')
    expect(service.received).toHaveLength(0)
  })
})

describe('compadr credits with GitHub Actions OIDC', () => {
  it('prints the refusal of the service to a CI', async () => {
    const { code, err } = await run(
      ['credits'],
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(code).toBe(1)
    expect(err).toContain(
      'Only an administrator of the portal reads the credits.'
    )
    expect(service.received.map(r => r.path)).toEqual([
      '/v1/cli/oidc',
      '/v1/usage',
    ])
  })

  it('says why the exchange failed', async () => {
    github.respond = () => ({ status: 500, body: {} })
    const { code, err } = await run(
      ['credits'],
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(code).toBe(1)
    expect(err).toContain('compadr credits: GitHub Actions gave no OIDC token')
    expect(service.received).toHaveLength(0)
  })
})

describe('an invalid COMPADR_PORTAL with COMPADR_TOKEN', () => {
  const env = () => ({
    COMPADR_HOST: service.url,
    COMPADR_TOKEN: PERSON,
    COMPADR_PORTAL: 'acme/../x',
  })

  beforeEach(() => {
    service.respond = request => {
      if (request.authorization !== `Bearer ${PERSON}`) return undefined
      if (request.path === '/v1/usage') {
        return {
          status: 200,
          body: {
            month: '2026-12',
            included: 20,
            cap: 30,
            capSet: false,
            used: 1,
            byKind: {},
            byRepository: {},
          },
        }
      }
      if (request.path === '/v1/cli/whoami') {
        return { status: 200, body: { portal: 'acme', login: 'octocat' } }
      }
      return undefined
    }
  })

  it('stops neither compadr credits nor compadr auth status', async () => {
    const credits = await run(['credits'], env())
    expect(credits.code, credits.err).toBe(0)
    expect(credits.out).toContain('Source: COMPADR_TOKEN')
    const status = await run(['auth', 'status'], env())
    expect(status.code, status.err).toBe(0)
    expect(status.out).toContain('Login: octocat')
    expect(github.received).toHaveLength(0)
  })

  it('does not stop the AI of check --semantic', async () => {
    const { err } = await run(check(), env())
    expect(err).not.toContain('COMPADR_PORTAL')
    expect(service.received.map(r => r.path)).toEqual(['/v1/assist/check'])
  })

  it('skips the AI with the reason when the order reaches the portal', async () => {
    const { code, err } = await run(
      check(),
      actions({ COMPADR_PORTAL: 'acme/../x' })
    )
    expect(code).toBe(0)
    expect(err).toContain(
      'Semantic check skipped: COMPADR_PORTAL=acme/../x is not the name of a portal'
    )
    expect(github.received).toHaveLength(0)
    expect(service.received).toHaveLength(0)
  })
})

describe('the expiry of the short token', () => {
  it.each(['', 'soon'])(
    'refuses an expiry that does not read (%j)',
    async expiry => {
      service.respond = request =>
        request.path === '/v1/cli/oidc'
          ? {
              status: 200,
              body: {
                token: SHORT,
                portal: 'acme',
                repository: 'acme/billing',
                expires_at: expiry,
              },
            }
          : undefined
      const { code, err } = await run(
        check(),
        actions({ COMPADR_PORTAL: 'acme' })
      )
      expect(code).toBe(0)
      expect(err).toContain('unknown format')
      expect(service.received.map(r => r.path)).toEqual(['/v1/cli/oidc'])
    }
  )

  it('refuses a short token that has already expired', async () => {
    service.respond = request =>
      request.path === '/v1/cli/oidc'
        ? {
            status: 200,
            body: {
              token: SHORT,
              portal: 'acme',
              repository: 'acme/billing',
              expires_at: new Date(Date.now() - 60_000).toISOString(),
            },
          }
        : undefined
    const { code, err } = await run(
      check(),
      actions({ COMPADR_PORTAL: 'acme' })
    )
    expect(code).toBe(0)
    expect(err).toContain('a short token that has already expired')
    expect(service.received.map(r => r.path)).toEqual(['/v1/cli/oidc'])
  })
})

describe('the errors of the exchange', () => {
  it('never quote a token', async () => {
    service.respond = () => ({
      status: 401,
      body: { error: 'oidc-invalid', message: 'The OIDC token is invalid.' },
    })
    const error = await openConnection({
      env: actions({ COMPADR_PORTAL: 'acme' }),
      file: noHostsFile(),
    }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(OidcExchangeError)
    expect((error as OidcExchangeError).transient).toBe(false)
    expect((error as Error).message).not.toContain(JWT)
    expect((error as Error).message).not.toContain(REQUEST_TOKEN)
  })

  it('say when the service does not answer', async () => {
    const error = await openConnection({
      env: actions({
        COMPADR_PORTAL: 'acme',
        // A port of this machine where nothing listens.
        COMPADR_HOST: 'http://127.0.0.1:9',
      }),
      file: noHostsFile(),
    }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(OidcExchangeError)
    expect((error as OidcExchangeError).transient).toBe(true)
    expect((error as Error).message).toContain('try again later')
  })
})
