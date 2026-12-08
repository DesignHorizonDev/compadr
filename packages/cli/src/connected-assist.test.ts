// The AI and the credits through the connection of the command line, against
// a fake hosted service on this machine. Nothing leaves the machine.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeAssistClient } from '@compadr/assist'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import type { AssistRequest } from '@compadr/format'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { checkedRepository, repositoryOfRemote } from './assist-connection.ts'
import { writeHostsFile } from './hosts.ts'
import { main, type MainOptions } from './main.ts'

const TOKEN = 'cmpd_u_0123456789abcdef0123456789abcdef'
const OTHER = 'cmpd_u_fedcba9876543210fedcba9876543210'
const CLIENT = 'customer-token-of-the-assist-service'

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

const USAGE = {
  month: '2026-12',
  included: 20,
  cap: 30,
  capSet: true,
  used: 12,
  byKind: { check: 12 },
  byRepository: { billing: 12 },
  packBalance: 5,
  byLogin: [
    { login: 'ann', credits: 10 },
    { login: null, credits: 2 },
  ],
}

/**
 * A fake hosted service: it checks the token, then the repository of the
 * routes that need one, then answers as the assist service would.
 */
class FakeService {
  received: Received[] = []
  /** Replaces the answer of the next requests. */
  respond: ((request: Received) => Answer | undefined) | undefined
  url = ''
  private server: Server | undefined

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
        void this.answer(received).then(answer => {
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

  private async answer(request: Received): Promise<Answer> {
    const given = this.respond?.(request)
    if (given !== undefined) return given
    const known = [`Bearer ${TOKEN}`, `Bearer ${OTHER}`, `Bearer ${CLIENT}`]
    if (!known.includes(request.authorization ?? '')) {
      return {
        status: 401,
        body: { error: 'token', message: 'The token is not valid.' },
      }
    }
    const needsRepository =
      request.path.startsWith('/v1/assist/') || request.path === '/v1/outcome'
    if (needsRepository && request.authorization !== `Bearer ${CLIENT}`) {
      if (request.repository === undefined) {
        return {
          status: 400,
          body: { error: 'repository', message: 'Name the repository.' },
        }
      }
    }
    if (request.path.startsWith('/v1/assist/')) {
      const suggestion = await fakeAssistClient({
        now: () => new Date('2026-12-05T10:00:00Z'),
      }).suggest(request.body as AssistRequest)
      return { status: 200, body: suggestion }
    }
    if (request.path === '/v1/usage' && request.method === 'GET') {
      return { status: 200, body: USAGE }
    }
    if (request.path === '/v1/usage/cap' && request.method === 'PUT') {
      const { cap } = request.body as { cap: number | null }
      return {
        status: 200,
        body: { ...USAGE, cap: cap ?? 20, capSet: cap !== null },
      }
    }
    return { status: 404, body: { error: 'not-found', message: 'Not found.' } }
  }
}

const record = (number: number, title: string, text: string) =>
  [
    `# ${number}. ${title}`,
    '',
    'Status: Accepted',
    '',
    '## Decision',
    '',
    text,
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

function repo(semantic = true): FixtureRepo {
  return createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-billing.md': record(
          1,
          'Billing',
          'Charges go through `server/billing/charge.ts`, and never twice.'
        ),
        'server/billing/charge.ts': '// ADR-0001\nexport const charge = 1\n',
        ...(semantic
          ? { 'docs/adr/compadr.yml': 'assist:\n  semantic: true\n' }
          : {}),
      },
    },
  ])
}

function addOrigin(fixture: FixtureRepo, url: string): void {
  execFileSync('git', ['-C', fixture.path, 'remote', 'add', 'origin', url])
}

const service = new FakeService()
const direct = new FakeService()
let withOrigin: FixtureRepo
let withoutOrigin: FixtureRepo
let off: FixtureRepo
let root: string
let files = 0

beforeAll(async () => {
  await service.start()
  await direct.start()
  withOrigin = repo()
  addOrigin(withOrigin, 'git@github.com:acme/billing.git')
  withoutOrigin = repo()
  off = repo(false)
  addOrigin(off, 'git@github.com:acme/billing.git')
  root = mkdtempSync(join(tmpdir(), 'compadr-connected-'))
})

afterAll(async () => {
  await service.stop()
  await direct.stop()
  for (const fixture of [withOrigin, withoutOrigin, off]) fixture.remove()
  rmSync(root, { recursive: true, force: true })
})

beforeEach(() => {
  for (const fake of [service, direct]) {
    fake.received = []
    fake.respond = undefined
  }
})

/** A hosts.json that connects the portals acme (default) and other. */
function hostsFile(): string {
  files += 1
  const file = join(root, `config-${files}`, 'compadr', 'hosts.json')
  const entry = (portal: string, token: string) => ({
    token,
    login: 'octocat',
    portal_url: `https://${portal}.app.compadr.io`,
    connected_at: '2026-12-01T10:00:00.000Z',
    expires_at: null,
  })
  writeHostsFile(file, {
    hosts: {
      [service.url]: {
        default_portal: 'acme',
        portals: { acme: entry('acme', TOKEN), other: entry('other', OTHER) },
      },
    },
  })
  return file
}

/** A path where no hosts.json exists. */
function noHostsFile(): string {
  files += 1
  return join(root, `config-${files}`, 'compadr', 'hosts.json')
}

async function run(
  argv: string[],
  options: { env?: MainOptions['env']; hostsFile?: string } = {}
) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(
    argv,
    { out: line => out.push(line), err: line => err.push(line) },
    {
      readStdin: () => Promise.resolve(diff),
      env: options.env ?? {
        COMPADR_HOST: service.url,
        COMPADR_TOKEN: TOKEN,
      },
      hostsFile: options.hostsFile ?? noHostsFile(),
    }
  )
  return { code, out: out.join('\n'), err: err.join('\n') }
}

const assistCheck = (fixture: FixtureRepo, ...extra: string[]) => [
  'assist',
  'check',
  fixture.path,
  '--diff',
  '-',
  ...extra,
]

describe('the repository of a remote', () => {
  it.each([
    ['https://github.com/acme/billing', 'acme/billing'],
    ['https://github.com/acme/billing.git', 'acme/billing'],
    ['https://github.com/acme/billing/', 'acme/billing'],
    ['git@github.com:acme/billing.git', 'acme/billing'],
    ['git@github.com:acme/billing', 'acme/billing'],
    ['ssh://git@github.com/acme/billing.git', 'acme/billing'],
    ['ssh://git@github.com/acme/billing', 'acme/billing'],
    ['https://gitlab.com/acme/billing.git', null],
    ['git@gitlab.com:acme/billing.git', null],
    ['https://github.com.evil.test/acme/billing', null],
    ['/tmp/remote', null],
    ['https://github.com/acme/billing/tree/main', null],
    ['https://github.com/-acme/billing', null],
  ])('reads %s', (url, expected) => {
    expect(repositoryOfRemote(url)).toBe(expected)
  })

  it('refuses a --repository that is not owner/name', () => {
    expect(checkedRepository('acme/billing')).toBe('acme/billing')
    for (const value of ['acme', 'acme/billing/x', '-acme/billing', 'a/..']) {
      expect(() => checkedRepository(value)).toThrow('owner/name')
    }
  })
})

describe('compadr assist through the connection', () => {
  it('sends the token of COMPADR_TOKEN and the repository of the origin remote', async () => {
    const { code, err, out } = await run(assistCheck(withOrigin))
    expect(code, err).toBe(0)
    expect(service.received).toHaveLength(1)
    expect(service.received[0]).toMatchObject({
      method: 'POST',
      path: '/v1/assist/check',
      authorization: `Bearer ${TOKEN}`,
      repository: 'acme/billing',
    })
    expect(`${out}\n${err}`).not.toContain(TOKEN)
  })

  it('takes --repository before the origin remote', async () => {
    const { code } = await run(
      assistCheck(withOrigin, '--repository', 'acme/ledger')
    )
    expect(code).toBe(0)
    expect(service.received[0]!.repository).toBe('acme/ledger')
  })

  it('sends to COMPADR_ASSIST_URL first, without the repository', async () => {
    const { code } = await run(assistCheck(withOrigin), {
      env: {
        COMPADR_ASSIST_URL: direct.url,
        COMPADR_ASSIST_TOKEN: CLIENT,
        COMPADR_HOST: service.url,
        COMPADR_TOKEN: TOKEN,
      },
      hostsFile: hostsFile(),
    })
    expect(code).toBe(0)
    expect(service.received).toHaveLength(0)
    expect(direct.received).toHaveLength(1)
    expect(direct.received[0]).toMatchObject({
      authorization: `Bearer ${CLIENT}`,
      repository: undefined,
    })
  })

  it('takes COMPADR_TOKEN before hosts.json', async () => {
    const { code } = await run(assistCheck(withOrigin), {
      env: { COMPADR_HOST: service.url, COMPADR_TOKEN: OTHER },
      hostsFile: hostsFile(),
    })
    expect(code).toBe(0)
    expect(service.received[0]!.authorization).toBe(`Bearer ${OTHER}`)
  })

  it('reads the default portal of hosts.json, or the one of --portal', async () => {
    const env = { COMPADR_HOST: service.url }
    const file = hostsFile()
    expect(
      (await run(assistCheck(withOrigin), { env, hostsFile: file })).code
    ).toBe(0)
    expect(
      (
        await run(assistCheck(withOrigin, '--portal', 'other'), {
          env,
          hostsFile: file,
        })
      ).code
    ).toBe(0)
    expect(service.received.map(r => r.authorization)).toEqual([
      `Bearer ${TOKEN}`,
      `Bearer ${OTHER}`,
    ])
    expect(service.received.every(r => r.repository === 'acme/billing')).toBe(
      true
    )
  })

  it('sends nothing for a portal that is not connected', async () => {
    const { code, err } = await run(
      assistCheck(withOrigin, '--portal', 'unknown'),
      { env: { COMPADR_HOST: service.url }, hostsFile: hostsFile() }
    )
    expect(code).toBe(1)
    expect(err).toContain('the portal unknown is not connected')
    expect(service.received).toHaveLength(0)
  })

  it('sends nothing without a repository, and says to name it', async () => {
    const { code, err } = await run(assistCheck(withoutOrigin))
    expect(code).toBe(1)
    expect(err).toContain('has no origin remote')
    expect(err).toContain('add --repository owner/name')
    expect(err).toContain('nothing was sent')
    expect(service.received).toHaveLength(0)
  })

  it('refuses a --repository that is not owner/name before anything', async () => {
    const { code, err } = await run(
      assistCheck(withOrigin, '--repository', 'billing')
    )
    expect(code).toBe(2)
    expect(err).toContain('--repository billing is not a repository')
    expect(service.received).toHaveLength(0)
  })

  it('sends nothing when only the token of the assist variables is set', async () => {
    const { code, err } = await run(assistCheck(withOrigin), {
      env: { COMPADR_ASSIST_TOKEN: CLIENT, COMPADR_TOKEN: TOKEN },
    })
    expect(code).toBe(1)
    expect(err).toContain('set both, or neither')
    expect(service.received).toHaveLength(0)
  })

  it('sends nothing when half of the assist variables are set', async () => {
    const { code, err } = await run(assistCheck(withOrigin), {
      env: { COMPADR_ASSIST_URL: direct.url, COMPADR_TOKEN: TOKEN },
    })
    expect(code).toBe(2)
    expect(err).toContain('COMPADR_ASSIST_TOKEN')
    expect(service.received).toHaveLength(0)
    expect(direct.received).toHaveLength(0)
  })

  it.each([
    [401, 'token'],
    [403, 'portal-unavailable'],
    [403, 'plan'],
    [403, 'membership'],
    [403, 'seat'],
    [403, 'repository'],
    [400, 'repository'],
    [503, 'assist-unavailable'],
    [504, 'timeout'],
  ])('says the reason and the text of a %i %s', async (status, reason) => {
    service.respond = () => ({
      status,
      body: { error: reason, message: `Refused for ${reason}.` },
    })
    const { code, err } = await run(assistCheck(withOrigin))
    expect(code).toBe(1)
    expect(err).toContain(`compadr assist: ${reason}: Refused for ${reason}`)
    expect(err).not.toContain('{')
    if (reason === 'token') expect(err).toContain('Run compadr auth login')
    else expect(err).not.toContain('auth login')
  })

  it('keeps the 402 of the cap and the 429 of the service', async () => {
    service.respond = () => ({
      status: 402,
      body: {
        error: 'The AI credits of 2026-12 are used: 30 of a cap of 30',
        used: 30,
        cap: 30,
      },
    })
    const capped = await run(assistCheck(withOrigin))
    expect(capped.code).toBe(1)
    expect(capped.err).toContain(
      'The AI credits of 2026-12 are used: 30 of a cap of 30. Nothing was sent to the model'
    )
    service.respond = () => ({
      status: 429,
      body: { error: 'Too many requests', retryAfter: 30 },
      headers: { 'retry-after': '30' },
    })
    const limited = await run(assistCheck(withOrigin))
    expect(limited.code).toBe(1)
    expect(limited.err).toContain(
      'the assist service takes fewer requests a minute'
    )
  })
})

describe('compadr check --semantic through the connection', () => {
  const check = (fixture: FixtureRepo, ...extra: string[]) => [
    'check',
    fixture.path,
    '--diff',
    '-',
    '--semantic',
    ...extra,
  ]

  it('sends the change with the repository', async () => {
    const { code, err } = await run(check(withOrigin))
    expect(code, err).toBe(0)
    expect(service.received).toHaveLength(1)
    expect(service.received[0]).toMatchObject({
      path: '/v1/assist/check',
      repository: 'acme/billing',
    })
  })

  it('reads a refusal as a skipped check, and says so in the comment', async () => {
    service.respond = () => ({
      status: 403,
      body: { error: 'seat', message: 'Your seat does not include the AI.' },
    })
    const comment = join(root, 'comment.md')
    const { code, err } = await run(check(withOrigin, '--comment', comment))
    expect(code).toBe(0)
    expect(err).toContain(
      'Semantic check skipped: seat: Your seat does not include the AI.'
    )
    expect(readFileSync(comment, 'utf8')).toContain(
      'The semantic check did not run: seat: Your seat does not include the AI'
    )
  })

  it('sends nothing without a repository, and keeps the exit code', async () => {
    const { code, err } = await run(check(withoutOrigin))
    expect(code).toBe(0)
    expect(err).toContain('Semantic check skipped')
    expect(err).toContain('add --repository owner/name')
    expect(service.received).toHaveLength(0)
  })

  it('looks for nothing when compadr.yml keeps the check off', async () => {
    const { code, err } = await run(check(off), {
      env: { COMPADR_HOST: service.url },
      // A file that cannot be read would stop a command that reads it.
      hostsFile: root,
    })
    expect(code).toBe(0)
    expect(err).toContain('assist.semantic')
    expect(service.received).toHaveLength(0)
  })

  it('needs --semantic for --portal and --repository', async () => {
    const { code, err } = await run([
      'check',
      withOrigin.path,
      '--diff',
      '-',
      '--repository',
      'acme/billing',
    ])
    expect(code).toBe(2)
    expect(err).toContain('--repository needs --semantic')
  })
})

describe('compadr credits', () => {
  it('shows the credits of the month', async () => {
    const { code, out } = await run(['credits'])
    expect(code).toBe(0)
    expect(out).toContain('Source: COMPADR_TOKEN')
    expect(out).toContain('Month: 2026-12')
    expect(out).toContain('Used: 12 credits')
    expect(out).toContain('Prepaid packs: 5 credits')
    expect(out).toContain('Cap: 30 credits (set by an administrator)')
    expect(out).toContain('Left: 18 credits')
    expect(service.received[0]).toMatchObject({
      method: 'GET',
      path: '/v1/usage',
      authorization: `Bearer ${TOKEN}`,
      repository: undefined,
    })
  })

  it('writes the answer as JSON', async () => {
    const { code, out } = await run(['credits', '--json'])
    expect(code).toBe(0)
    expect(JSON.parse(out)).toEqual(USAGE)
  })

  it('sets the cap, or removes it', async () => {
    expect((await run(['credits', 'cap', '40'])).code).toBe(0)
    expect((await run(['credits', 'cap', 'none'])).code).toBe(0)
    expect(service.received.map(r => [r.method, r.path, r.body])).toEqual([
      ['PUT', '/v1/usage/cap', { cap: 40 }],
      ['PUT', '/v1/usage/cap', { cap: null }],
    ])
  })

  it('refuses a cap that is not a positive whole number', async () => {
    for (const value of ['0', '-1', '1.5', 'many']) {
      const { code } = await run(['credits', 'cap', value])
      expect(code).toBe(2)
    }
    expect(service.received).toHaveLength(0)
  })

  it('sends a member who is not an administrator to compadr auth status', async () => {
    for (const reason of ['admin', 'seat']) {
      service.respond = () => ({
        status: 403,
        body: { error: reason, message: 'Only an administrator.' },
      })
      const { code, err } = await run(['credits'])
      expect(code).toBe(1)
      expect(err).toContain(`compadr credits: ${reason}: Only an administrator`)
      expect(err).toContain('compadr auth status shows the credits left')
    }
    service.respond = () => ({
      status: 403,
      body: { error: 'admin', message: 'Only an administrator.' },
    })
    const cap = await run(['credits', 'cap', '40'])
    expect(cap.code).toBe(1)
    expect(cap.err).toContain('admin: Only an administrator')
  })

  it('says to log in again when the token is refused', async () => {
    const { code, err, out } = await run(['credits'], {
      env: { COMPADR_HOST: service.url, COMPADR_TOKEN: 'cmpd_u_unknown' },
    })
    expect(code).toBe(1)
    expect(err).toContain(
      'token: The token is not valid. Run compadr auth login'
    )
    expect(`${out}\n${err}`).not.toContain('cmpd_u_unknown')
  })

  it('reads the credits of the assist variables with the token of the customer', async () => {
    const { code } = await run(['credits'], {
      env: { COMPADR_ASSIST_URL: direct.url, COMPADR_ASSIST_TOKEN: CLIENT },
    })
    expect(code).toBe(0)
    expect(direct.received[0]).toMatchObject({
      path: '/v1/usage',
      authorization: `Bearer ${CLIENT}`,
    })
  })

  it.each([['credits'], ['credits', 'cap', '100']])(
    'sends nothing for %s when half of the assist variables are set',
    async (...argv) => {
      for (const half of [
        { COMPADR_ASSIST_URL: direct.url },
        { COMPADR_ASSIST_TOKEN: CLIENT },
      ]) {
        const { code, err } = await run(argv, {
          env: { COMPADR_HOST: service.url, COMPADR_TOKEN: TOKEN, ...half },
          hostsFile: hostsFile(),
        })
        expect(code).toBe(1)
        expect(err).toContain('set both, or neither')
      }
      expect(service.received).toHaveLength(0)
      expect(direct.received).toHaveLength(0)
    }
  )

  it('says that no service is configured', async () => {
    const { code, err } = await run(['credits'], { env: {} })
    expect(code).toBe(1)
    expect(err).toContain('no assist service is configured')
    expect(service.received).toHaveLength(0)
  })
})
