import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { DEFAULT_HOST, resolveConnection } from './connection.ts'
import {
  HostsFileError,
  hostsFilePath,
  readHostsFile,
  writeHostsFile,
  type HostsFile,
} from './hosts.ts'
import { main, type MainOptions } from './main.ts'
import { PORTAL_URL } from './portal-command.ts'

const TOKEN = 'cmpd_u_0123456789abcdef0123456789abcdef'
const POSIX = process.platform !== 'win32'

let root: string
let count = 0

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'compadr-auth-'))
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A new configuration folder, and the path of its hosts.json. */
function configFile(): string {
  count += 1
  return join(root, `config-${count}`, 'compadr', 'hosts.json')
}

function entry(portal: string, token = TOKEN) {
  return {
    token,
    login: 'octocat',
    portal_url: `https://${portal}.app.compadr.io`,
    connected_at: '2026-12-01T10:00:00.000Z',
    expires_at: '2027-03-01T10:00:00.000Z',
  }
}

function savedFile(content: HostsFile): string {
  const file = configFile()
  writeHostsFile(file, content)
  return file
}

function oneHost(
  portals: string[],
  defaultPortal?: string,
  host = DEFAULT_HOST
): HostsFile {
  return {
    hosts: {
      [host]: {
        ...(defaultPortal === undefined
          ? {}
          : { default_portal: defaultPortal }),
        portals: Object.fromEntries(portals.map(p => [p, entry(p)])),
      },
    },
  }
}

interface Sent {
  method: string
  url: string
  headers: Record<string, string>
  body: unknown
}

type Route = (request: Sent) => Response | Promise<Response>

function json(status: number, body: unknown, headers = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

/** A fake service: each request goes to the route of its method and path. */
function fakeService(routes: Record<string, Route>) {
  const sent: Sent[] = []
  const fetch = (async (input: string, init?: RequestInit) => {
    const url = input
    const method = init?.method ?? 'GET'
    const request: Sent = {
      method,
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    }
    sent.push(request)
    const route = routes[`${method} ${new URL(url).pathname}`]
    if (route === undefined) return json(404, { message: 'not found' })
    return route(request)
  }) as typeof globalThis.fetch
  return { fetch, sent }
}

const offline = (() =>
  Promise.reject(new TypeError('fetch failed'))) as typeof globalThis.fetch

/** A clock that the waits of the login move forward. */
function clock(start = Date.parse('2026-12-05T09:00:00Z')) {
  let now = start
  const waits: number[] = []
  return {
    waits,
    now: () => now,
    sleep: (ms: number) => {
      waits.push(ms)
      now += ms
      return Promise.resolve()
    },
  }
}

async function run(argv: string[], options: MainOptions) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(
    argv,
    { out: line => out.push(line), err: line => err.push(line) },
    { env: {}, platform: 'darwin', interactive: () => false, ...options }
  )
  return { code, out, err, all: [...out, ...err].join('\n') }
}

const device = {
  device_code: 'device-1',
  user_code: 'WDJB-MJHT',
  verification_uri: 'https://app.compadr.io/cli',
  verification_uri_complete: 'https://app.compadr.io/cli?code=WDJB-MJHT',
  expires_in: 600,
  interval: 5,
}

const grant = {
  token: TOKEN,
  portal: 'acme',
  portal_url: 'https://acme.app.compadr.io',
  login: 'octocat',
  expires_at: '2027-03-05T09:00:00.000Z',
}

/** Answers of /v1/cli/token, one per poll; the last one repeats. */
function polls(...answers: Response[]) {
  let index = 0
  return () => answers[Math.min(index++, answers.length - 1)]!.clone()
}

describe('hosts.json', () => {
  it('lives in the configuration folder of each platform', () => {
    expect(hostsFilePath({ XDG_CONFIG_HOME: '/x/config' }, 'linux', '/h')).toBe(
      join('/x/config', 'compadr', 'hosts.json')
    )
    expect(hostsFilePath({ XDG_CONFIG_HOME: 'relative' }, 'linux', '/h')).toBe(
      join('/h', '.config', 'compadr', 'hosts.json')
    )
    expect(hostsFilePath({}, 'darwin', '/h')).toBe(
      join('/h', '.config', 'compadr', 'hosts.json')
    )
    expect(hostsFilePath({ APPDATA: '/w/Roaming' }, 'win32', '/h')).toBe(
      join('/w/Roaming', 'compadr', 'hosts.json')
    )
  })

  it.runIf(POSIX)('is written with mode 600 in a folder of mode 700', () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(join(file, '..')).mode & 0o777).toBe(0o700)
  })

  it.runIf(POSIX)('closes a folder that other accounts could open', () => {
    const file = configFile()
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o755 })
    chmodSync(join(file, '..'), 0o755)
    writeHostsFile(file, oneHost(['acme']))
    expect(statSync(join(file, '..')).mode & 0o777).toBe(0o700)
  })

  it('replaces the file atomically and leaves no temporary file', () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    writeHostsFile(file, oneHost(['beta'], 'beta'))
    expect(readHostsFile(file).hosts[DEFAULT_HOST]?.default_portal).toBe('beta')
    expect(readdirSync(join(file, '..'))).toEqual(['hosts.json'])
  })

  it('keeps the old file when the write fails', () => {
    const file = configFile()
    // A folder in place of the file makes the final rename fail.
    mkdirSync(join(file), { recursive: true })
    expect(() => writeHostsFile(file, oneHost(['acme']))).toThrow(
      HostsFileError
    )
    expect(readdirSync(join(file, '..'))).toEqual(['hosts.json'])
    expect(statSync(file).isDirectory()).toBe(true)
  })

  it.runIf(POSIX)(
    'refuses a file that the group or the others can read',
    () => {
      const file = savedFile(oneHost(['acme']))
      chmodSync(file, 0o644)
      expect(() => readHostsFile(file)).toThrow(`run chmod 600 ${file}`)
      chmodSync(file, 0o640)
      expect(() => readHostsFile(file)).toThrow(HostsFileError)
      chmodSync(file, 0o600)
      expect(readHostsFile(file).hosts[DEFAULT_HOST]).toBeDefined()
    }
  )

  it('reads a missing file as no connection', () => {
    expect(readHostsFile(configFile())).toEqual({ hosts: {} })
  })

  it('refuses a file it cannot read', () => {
    const file = configFile()
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '{ "hosts": [] }', { mode: 0o600 })
    expect(() => readHostsFile(file)).toThrow(/cannot be read/)
  })
})

describe('read order of the address and the token', () => {
  const file = () => savedFile(oneHost(['acme', 'beta'], 'acme'))

  it('takes COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN first, for the assist requests', () => {
    const connection = resolveConnection({
      env: {
        COMPADR_ASSIST_URL: 'https://assist.example.com/',
        COMPADR_ASSIST_TOKEN: 'secret',
        COMPADR_TOKEN: 'cmpd_u_other',
      },
      file: file(),
      assist: true,
    })
    expect(connection).toMatchObject({
      source: 'assist-variables',
      url: 'https://assist.example.com',
      token: 'secret',
    })
  })

  it('takes COMPADR_TOKEN next, with the hosted service or COMPADR_HOST', () => {
    expect(
      resolveConnection({ env: { COMPADR_TOKEN: 'cmpd_u_ci' }, file: file() })
    ).toMatchObject({
      source: 'token-variable',
      url: DEFAULT_HOST,
      token: 'cmpd_u_ci',
    })
    expect(
      resolveConnection({
        env: {
          COMPADR_TOKEN: 'cmpd_u_ci',
          COMPADR_HOST: 'https://portal.example.com/',
        },
        file: file(),
      })
    ).toMatchObject({
      source: 'token-variable',
      url: 'https://portal.example.com',
    })
  })

  it('ignores the assist variables for the connection to a portal', () => {
    expect(
      resolveConnection({
        env: {
          COMPADR_ASSIST_URL: 'https://assist.example.com',
          COMPADR_ASSIST_TOKEN: 'secret',
        },
        file: file(),
      })
    ).toMatchObject({ source: 'hosts-file', portal: 'acme' })
  })

  it('takes hosts.json last: the default portal, or --portal', () => {
    const path = file()
    expect(resolveConnection({ env: {}, file: path })).toMatchObject({
      source: 'hosts-file',
      portal: 'acme',
      token: TOKEN,
      file: path,
    })
    expect(
      resolveConnection({ env: {}, file: path, portal: 'beta' })
    ).toMatchObject({ portal: 'beta' })
    expect(
      resolveConnection({ env: {}, file: path, portal: 'gamma' })
    ).toBeUndefined()
  })

  it('takes the only portal of a host without a default', () => {
    const path = savedFile(oneHost(['solo']))
    expect(resolveConnection({ env: {}, file: path })).toMatchObject({
      portal: 'solo',
    })
  })

  it('gives nothing without a variable or a file', () => {
    expect(resolveConnection({ env: {}, file: configFile() })).toBeUndefined()
  })

  it('refuses a host without TLS, except on this machine', () => {
    expect(() =>
      resolveConnection({
        env: { COMPADR_HOST: 'http://portal.example.com', COMPADR_TOKEN: 'x' },
        file: configFile(),
      })
    ).toThrow(/https:\/\//)
    expect(
      resolveConnection({
        env: { COMPADR_HOST: 'http://localhost:8080', COMPADR_TOKEN: 'x' },
        file: configFile(),
      })
    ).toMatchObject({ url: 'http://localhost:8080' })
  })
})

describe('compadr auth login', () => {
  it('prints the code, polls at the interval and saves the token', async () => {
    const time = clock()
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': polls(
        json(400, { error: 'authorization_pending' }),
        json(400, { error: 'slow_down' }),
        json(400, { error: 'authorization_pending' }),
        json(200, grant)
      ),
    })
    const file = configFile()
    const { code, out, err, all } = await run(['auth', 'login'], {
      fetch: service.fetch,
      hostsFile: file,
      machine: () => 'laptop',
      ...time,
    })
    expect(code).toBe(0)
    expect(out).toEqual([
      'Code: WDJB-MJHT',
      'Open https://app.compadr.io/cli and enter the code.',
      'Connected to the portal acme as octocat: https://acme.app.compadr.io',
      'The token expires on 2027-03-05T09:00:00.000Z.',
    ])
    expect(err).toContain(`compadr auth login: the token is saved in ${file}`)
    // slow_down adds five seconds to the interval, for the next polls too.
    expect(time.waits).toEqual([5000, 5000, 10000, 10000])
    expect(service.sent[0]).toMatchObject({
      method: 'POST',
      url: 'https://app.compadr.io/v1/cli/device',
      body: { machine: 'laptop' },
    })
    expect(service.sent.slice(1).map(r => r.body)).toEqual(
      Array(4).fill({ device_code: 'device-1' })
    )
    expect(all).not.toContain(TOKEN)
    const saved = readHostsFile(file)
    expect(saved.hosts[DEFAULT_HOST]).toEqual({
      default_portal: 'acme',
      portals: {
        acme: {
          token: TOKEN,
          login: 'octocat',
          portal_url: 'https://acme.app.compadr.io',
          connected_at: '2026-12-05T09:00:30.000Z',
          expires_at: '2027-03-05T09:00:00.000Z',
        },
      },
    })
    if (POSIX) expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('opens the page of the code in the browser on a terminal', async () => {
    const opened: string[] = []
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': () => json(200, grant),
    })
    const { code, err } = await run(['auth', 'login'], {
      fetch: service.fetch,
      hostsFile: configFile(),
      interactive: () => true,
      openUrl: url => {
        opened.push(url)
        return Promise.resolve(true)
      },
      ...clock(),
    })
    expect(code).toBe(0)
    expect(opened).toEqual([device.verification_uri_complete])
    expect(err).toContain('compadr auth login: opened in your browser')
  })

  const cases: [string, Record<string, string>, boolean][] = [
    ['in CI', { CI: 'true' }, true],
    ['over SSH', { SSH_CONNECTION: 'a b c d' }, true],
    ['without a terminal', {}, false],
  ]
  it.each(cases)('only prints the address %s', async (_case, env, terminal) => {
    const interactive = () => terminal
    const opened: string[] = []
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': () => json(200, grant),
    })
    const { code, out } = await run(['auth', 'login'], {
      env,
      fetch: service.fetch,
      hostsFile: configFile(),
      interactive,
      openUrl: url => {
        opened.push(url)
        return Promise.resolve(true)
      },
      ...clock(),
    })
    expect(code).toBe(0)
    expect(out[1]).toBe('Open https://app.compadr.io/cli and enter the code.')
    expect(opened).toEqual([])
  })

  it('sends only the machine, to the host of --host', async () => {
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': () =>
        json(200, { ...grant, portal_url: 'https://acme.portal.example.com' }),
    })
    const file = configFile()
    const { code } = await run(
      [
        'auth',
        'login',
        '--portal',
        'acme',
        '--host',
        'https://portal.example.com',
      ],
      { fetch: service.fetch, hostsFile: file, machine: () => 'ci', ...clock() }
    )
    expect(code).toBe(0)
    expect(service.sent[0]).toMatchObject({
      url: 'https://portal.example.com/v1/cli/device',
      body: { machine: 'ci' },
    })
    expect(
      readHostsFile(file).hosts['https://portal.example.com']?.portals.acme
    ).toBeDefined()
  })

  it('keeps the portal of the service when --portal names another one', async () => {
    const file = configFile()
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': () => json(200, grant),
    })
    const { code, err } = await run(['auth', 'login', '--portal', 'beta'], {
      fetch: service.fetch,
      hostsFile: file,
      machine: () => 'laptop',
      ...clock(),
    })
    expect(code).toBe(0)
    expect(service.sent[0]!.body).toEqual({ machine: 'laptop' })
    expect(err).toContain(
      'compadr auth login: the token is for the portal acme, not beta: it is saved for acme'
    )
    const host = readHostsFile(file).hosts[DEFAULT_HOST]!
    expect(Object.keys(host.portals)).toEqual(['acme'])
  })

  it('says nothing more when --portal matches the portal of the service', async () => {
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': () => json(200, grant),
    })
    const { code, err } = await run(['auth', 'login', '--portal', 'acme'], {
      fetch: service.fetch,
      hostsFile: configFile(),
      ...clock(),
    })
    expect(code).toBe(0)
    expect(err.some(line => line.includes(', not '))).toBe(false)
  })

  it('replaces the token of a portal and keeps the others', async () => {
    const file = savedFile(oneHost(['acme', 'beta'], 'beta'))
    const newToken = 'cmpd_u_ffffffffffffffffffffffffffffffff'
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': () => json(200, { ...grant, token: newToken }),
    })
    await run(['auth', 'login'], {
      fetch: service.fetch,
      hostsFile: file,
      ...clock(),
    })
    const host = readHostsFile(file).hosts[DEFAULT_HOST]!
    expect(host.portals.acme?.token).toBe(newToken)
    expect(host.portals.beta?.token).toBe(TOKEN)
    expect(host.default_portal).toBe('acme')
  })

  it.each([
    ['expired_token', 'the code expired: run compadr auth login again'],
    ['access_denied', 'the connection was refused in the browser'],
  ])('stops on %s', async (error, message) => {
    const file = configFile()
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': polls(
        json(400, { error: 'authorization_pending' }),
        json(400, { error })
      ),
    })
    const { code, err } = await run(['auth', 'login'], {
      fetch: service.fetch,
      hostsFile: file,
      ...clock(),
    })
    expect(code).toBe(1)
    expect(err).toContain(`compadr auth login: ${message}`)
    expect(existsSync(file)).toBe(false)
  })

  it('asks again after a network failure, a 429 and a 5xx', async () => {
    const time = clock()
    let polled = 0
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': () => {
        polled += 1
        if (polled === 1) throw new TypeError('fetch failed')
        if (polled === 2) {
          return json(
            429,
            { message: 'Too many requests.' },
            { 'retry-after': '30' }
          )
        }
        if (polled === 3) return json(503, { message: 'Unavailable.' })
        return json(200, grant)
      },
    })
    const file = configFile()
    const { code, err } = await run(['auth', 'login'], {
      fetch: service.fetch,
      hostsFile: file,
      ...time,
    })
    expect(code).toBe(0)
    // The wait after the 429 follows Retry-After, then the interval again.
    expect(time.waits).toEqual([5000, 5000, 30000, 5000])
    expect(err).toContain(
      'compadr auth login: Too many requests., asking again in 30 s'
    )
    expect(readHostsFile(file).hosts[DEFAULT_HOST]?.portals.acme).toBeDefined()
  })

  it('stops after answers outside the contract in a row', async () => {
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': () => json(404, { message: 'Unknown route.' }),
    })
    const { code, err } = await run(['auth', 'login'], {
      fetch: service.fetch,
      hostsFile: configFile(),
      ...clock(),
    })
    expect(code).toBe(1)
    expect(err.at(-1)).toBe('compadr auth: Unknown route.')
    expect(service.sent).toHaveLength(4)
  })

  it('stops polling when the code expires', async () => {
    const time = clock()
    const service = fakeService({
      'POST /v1/cli/device': () =>
        json(200, { ...device, expires_in: 20, interval: 5 }),
      'POST /v1/cli/token': () => json(400, { error: 'authorization_pending' }),
    })
    const { code, err } = await run(['auth', 'login'], {
      fetch: service.fetch,
      hostsFile: configFile(),
      ...time,
    })
    expect(code).toBe(1)
    expect(err.at(-1)).toBe(
      'compadr auth login: the code expired: run compadr auth login again'
    )
    expect(service.sent.length).toBe(4)
  })

  it('refuses a token in an unknown format', async () => {
    const file = configFile()
    const service = fakeService({
      'POST /v1/cli/device': () => json(200, device),
      'POST /v1/cli/token': () => json(200, { ...grant, token: 'ghp_abc' }),
    })
    const { code, all } = await run(['auth', 'login'], {
      fetch: service.fetch,
      hostsFile: file,
      ...clock(),
    })
    expect(code).toBe(1)
    expect(all).toContain('a token in an unknown format')
    expect(all).not.toContain('ghp_abc')
    expect(existsSync(file)).toBe(false)
  })

  it.runIf(POSIX)(
    'refuses a file that is too open before any request',
    async () => {
      const file = savedFile(oneHost(['acme']))
      chmodSync(file, 0o644)
      const service = fakeService({})
      const { code, err } = await run(['auth', 'login'], {
        fetch: service.fetch,
        hostsFile: file,
        ...clock(),
      })
      expect(code).toBe(1)
      expect(err[0]).toContain(`chmod 600 ${file}`)
      expect(service.sent).toEqual([])
    }
  )

  it('says when the service does not answer', async () => {
    const { code, err } = await run(['auth', 'login'], {
      fetch: offline,
      hostsFile: configFile(),
      ...clock(),
    })
    expect(code).toBe(1)
    expect(err[0]).toMatch(
      /^compadr auth: https:\/\/app\.compadr\.io did not answer/
    )
  })
})

describe('compadr auth logout', () => {
  it('revokes the token, then removes the portal', async () => {
    const file = savedFile(oneHost(['acme', 'beta'], 'acme'))
    const service = fakeService({
      'DELETE /v1/cli/token': () => new Response(null, { status: 204 }),
    })
    const { code, out } = await run(['auth', 'logout'], {
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(0)
    expect(out).toEqual([
      'Disconnected from the portal acme: the service revoked the token.',
    ])
    expect(service.sent).toHaveLength(1)
    expect(service.sent[0]).toMatchObject({
      method: 'DELETE',
      url: 'https://app.compadr.io/v1/cli/token',
      body: undefined,
    })
    expect(service.sent[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`)
    const host = readHostsFile(file).hosts[DEFAULT_HOST]!
    expect(Object.keys(host.portals)).toEqual(['beta'])
    expect(host.default_portal).toBe('beta')
  })

  it('removes the portal offline and says that the token stays valid', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const { code, out, err } = await run(
      ['auth', 'logout', '--portal', 'acme'],
      {
        fetch: offline,
        hostsFile: file,
      }
    )
    expect(code).toBe(0)
    expect(err[0]).toMatch(/did not answer/)
    expect(out).toEqual([
      'Disconnected from the portal acme on this machine. The token stays valid until you revoke it in the portal: https://acme.app.compadr.io',
    ])
    expect(readHostsFile(file)).toEqual({ hosts: {} })
  })

  it('removes a portal whose token the service no longer accepts', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const service = fakeService({
      'DELETE /v1/cli/token': () =>
        json(401, { reason: 'token', message: 'This token is not valid.' }),
    })
    const { code, out } = await run(['auth', 'logout'], {
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(0)
    expect(out[0]).toContain('no longer accepted the token')
    expect(readHostsFile(file)).toEqual({ hosts: {} })
  })

  it('says when no portal is connected', async () => {
    const service = fakeService({})
    const { code, err } = await run(['auth', 'logout'], {
      fetch: service.fetch,
      hostsFile: configFile(),
    })
    expect(code).toBe(1)
    expect(err).toEqual([
      'compadr auth logout: no portal of https://app.compadr.io is connected',
    ])
    expect(service.sent).toEqual([])
  })
})

describe('compadr auth status', () => {
  const identity = {
    portal: 'acme',
    portal_url: 'https://acme.app.compadr.io',
    login: 'octocat',
    plan: 'pro',
    seat: 'editor',
    expires_at: '2027-03-01T10:00:00.000Z',
    region: 'eu',
  }

  it('prints what the service accepts and exits with 0', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const service = fakeService({
      'GET /v1/cli/whoami': () => json(200, identity),
    })
    const { code, out, all } = await run(['auth', 'status'], {
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(0)
    expect(out).toEqual([
      'Host: https://app.compadr.io',
      `Source: hosts.json (${file})`,
      'Portal: acme',
      'Portal address: https://acme.app.compadr.io',
      'Login: octocat',
      'Plan: pro',
      'Seat: editor',
      'Token expires: 2027-03-01T10:00:00.000Z',
      'region: eu',
    ])
    expect(service.sent[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`)
    expect(service.sent[0]!.method).toBe('GET')
    expect(all).not.toContain(TOKEN)
  })

  it('prints the message of a refusal and exits with 1', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const service = fakeService({
      'GET /v1/cli/whoami': () =>
        json(403, {
          reason: 'plan',
          message: 'This portal is in the free mode.',
        }),
    })
    const { code, err } = await run(['auth', 'status'], {
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(1)
    expect(err).toEqual([
      'compadr auth status: This portal is in the free mode.',
    ])
  })

  it('gives the wait of a limited request', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const service = fakeService({
      'GET /v1/cli/whoami': () =>
        json(429, { message: 'Too many requests.' }, { 'retry-after': '30' }),
    })
    const { code, err } = await run(['auth', 'status'], {
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(1)
    expect(err).toEqual([
      'compadr auth status: Too many requests.',
      'compadr auth status: ask again in 30 second(s)',
    ])
  })

  it('prints the file offline, says that nothing was checked and exits with 1', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const { code, out, err } = await run(['auth', 'status'], {
      fetch: offline,
      hostsFile: file,
    })
    expect(code).toBe(1)
    expect(out).toEqual([
      'Host: https://app.compadr.io',
      `Source: hosts.json (${file})`,
      'Portal: acme',
      'Portal address: https://acme.app.compadr.io',
      'Login: octocat',
      'Connected: 2026-12-01T10:00:00.000Z',
      'Token expires: 2027-03-01T10:00:00.000Z',
    ])
    expect(err.at(-1)).toBe(
      'compadr auth status: nothing was checked: the lines above come from this machine'
    )
  })

  it('writes JSON with --json, without the token', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const service = fakeService({
      'GET /v1/cli/whoami': () => json(200, identity),
    })
    const { code, out } = await run(['auth', 'status', '--json'], {
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(0)
    expect(out.join('\n')).not.toContain(TOKEN)
    expect(JSON.parse(out.join('\n'))).toEqual({
      host: DEFAULT_HOST,
      connected: true,
      source: 'hosts-file',
      file,
      portal: 'acme',
      saved: {
        login: 'octocat',
        portal_url: 'https://acme.app.compadr.io',
        connected_at: '2026-12-01T10:00:00.000Z',
        expires_at: '2027-03-01T10:00:00.000Z',
      },
      checked: true,
      accepted: true,
      identity,
      assist_variables: false,
    })
  })

  it('writes the refusal in JSON', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const service = fakeService({
      'GET /v1/cli/whoami': () =>
        json(401, { reason: 'token', message: 'This token expired.' }),
    })
    const { code, out } = await run(['auth', 'status', '--json'], {
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(1)
    expect(JSON.parse(out.join('\n'))).toMatchObject({
      checked: true,
      accepted: false,
      refusal: { status: 401, reason: 'token', message: 'This token expired.' },
    })
  })

  it('names COMPADR_TOKEN as the source, before hosts.json', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const service = fakeService({
      'GET /v1/cli/whoami': () => json(200, identity),
    })
    const { code, out } = await run(['auth', 'status'], {
      env: {
        COMPADR_TOKEN: 'cmpd_u_fromtheenvironment',
        COMPADR_HOST: 'https://portal.example.com',
      },
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(0)
    expect(out.slice(0, 2)).toEqual([
      'Host: https://portal.example.com',
      'Source: COMPADR_TOKEN',
    ])
    expect(service.sent[0]).toMatchObject({
      url: 'https://portal.example.com/v1/cli/whoami',
    })
    expect(service.sent[0]!.headers.authorization).toBe(
      'Bearer cmpd_u_fromtheenvironment'
    )
  })

  it('says that the assist variables come first', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const service = fakeService({
      'GET /v1/cli/whoami': () => json(200, identity),
    })
    const { code, err } = await run(['auth', 'status'], {
      env: {
        COMPADR_ASSIST_URL: 'https://assist.example.com',
        COMPADR_ASSIST_TOKEN: 'secret',
      },
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(0)
    expect(err).toEqual([
      'compadr auth: COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN are set, and the assist requests go to that address first',
    ])
  })

  it('exits with 1 when no portal is connected, without a request', async () => {
    const service = fakeService({})
    const { code, err } = await run(['auth', 'status'], {
      fetch: service.fetch,
      hostsFile: configFile(),
    })
    expect(code).toBe(1)
    expect(err[0]).toContain('run compadr auth login')
    expect(service.sent).toEqual([])
  })

  it.runIf(POSIX)('refuses a file that is too open', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    chmodSync(file, 0o604)
    const service = fakeService({})
    const { code, err } = await run(['auth', 'status'], {
      fetch: service.fetch,
      hostsFile: file,
    })
    expect(code).toBe(1)
    expect(err[0]).toContain(`run chmod 600 ${file}`)
    expect(service.sent).toEqual([])
  })
})

describe('names of portals and tokens', () => {
  it.each([
    ['constructor', 'is not connected'],
    ['toString', 'is not connected'],
    ['__proto__', 'is not the name of a portal'],
    ['../acme', 'is not the name of a portal'],
  ])('finds no portal %s and sends no request', async (name, message) => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    for (const command of ['status', 'logout', 'login']) {
      const service = fakeService({})
      const { code, err } = await run(['auth', command, '--portal', name], {
        fetch: service.fetch,
        hostsFile: file,
        ...clock(),
      })
      if (command === 'login' && message === 'is not connected') {
        // login asks for a new code: it never reads the entry of the name.
        expect(service.sent[0]?.headers.authorization).toBeUndefined()
        continue
      }
      expect(code, command).toBe(1)
      expect(err[0]).toContain(name)
      expect(err[0]).toContain(message)
      expect(service.sent).toEqual([])
    }
    const { code } = await run(['portal', '--portal', name], {
      hostsFile: file,
    })
    expect(code).toBe(1)
  })

  it('never finds an entry under a name of Object', () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const content = readHostsFile(file)
    expect(
      resolveConnection({ env: {}, file, hosts: content, portal: 'valueOf' })
    ).toBeUndefined()
  })

  it.each([
    ['a line break', 'cmpd_u_abc\ndef'],
    ['a space', 'cmpd_u_abc def'],
    ['a character outside ASCII', 'cmpd_u_abcé'],
  ])(
    'refuses a COMPADR_TOKEN with %s before any request',
    async (_case, token) => {
      const service = fakeService({})
      const { code, all } = await run(['auth', 'status'], {
        env: { COMPADR_TOKEN: token },
        fetch: service.fetch,
        hostsFile: configFile(),
      })
      expect(code).toBe(1)
      expect(all).toContain(
        'the token of COMPADR_TOKEN holds a space, a line break or a character outside ASCII'
      )
      expect(all).not.toContain(token.trim())
      expect(service.sent).toEqual([])
    }
  )
})

describe('compadr auth usage', () => {
  it('shows its help', async () => {
    const { code, out } = await run(['auth', '--help'], {})
    expect(code).toBe(0)
    expect(out.join('\n')).toContain('Usage: compadr auth <command>')
  })

  it('refuses an unknown command and --json outside status', async () => {
    expect((await run(['auth'], {})).code).toBe(2)
    expect((await run(['auth', 'whoami'], {})).code).toBe(2)
    expect((await run(['auth', 'login', '--json'], {})).code).toBe(2)
  })
})

describe('compadr portal and hosts.json', () => {
  function opener() {
    const opened: string[] = []
    return {
      opened,
      openUrl: (url: string) => {
        opened.push(url)
        return Promise.resolve(true)
      },
    }
  }

  it('opens the default connected portal, without a request', async () => {
    const file = savedFile(oneHost(['acme', 'beta'], 'beta'))
    const browser = opener()
    const service = fakeService({})
    const { code, out } = await run(['portal'], {
      fetch: service.fetch,
      hostsFile: file,
      interactive: () => true,
      openUrl: browser.openUrl,
    })
    expect(code).toBe(0)
    expect(out).toEqual(['https://beta.app.compadr.io'])
    expect(browser.opened).toEqual(['https://beta.app.compadr.io'])
    expect(service.sent).toEqual([])
  })

  it('opens the portal named by --portal', async () => {
    const file = savedFile(oneHost(['acme', 'beta'], 'beta'))
    const { out } = await run(['portal', '--portal', 'acme'], {
      hostsFile: file,
    })
    expect(out).toEqual(['https://acme.app.compadr.io'])
  })

  it('opens the page that finds a portal without a connection', async () => {
    const { code, out } = await run(['portal'], { hostsFile: configFile() })
    expect(code).toBe(0)
    expect(out).toEqual([PORTAL_URL])
  })

  it('says when --portal names a portal that is not connected', async () => {
    const { code, err } = await run(['portal', '--portal', 'gamma'], {
      hostsFile: configFile(),
    })
    expect(code).toBe(1)
    expect(err[0]).toContain('run compadr auth login --portal gamma')
  })

  it('keeps --trial on the page of the trial', async () => {
    const file = savedFile(oneHost(['acme'], 'acme'))
    const { out } = await run(['portal', '--trial'], { hostsFile: file })
    expect(out).toEqual(['https://app.compadr.io/'])
    expect(
      (await run(['portal', '--trial', '--portal', 'acme'], {})).code
    ).toBe(2)
  })

  it.runIf(POSIX)(
    'opens the page that finds a portal when the file is too open',
    async () => {
      const file = savedFile(oneHost(['acme'], 'acme'))
      chmodSync(file, 0o644)
      const { code, out, err } = await run(['portal'], { hostsFile: file })
      expect(code).toBe(0)
      expect(out).toEqual([PORTAL_URL])
      expect(err[0]).toContain(`chmod 600 ${file}`)
    }
  )

  it('refuses to open an address of the file that is not https', async () => {
    const content = oneHost(['acme'], 'acme')
    content.hosts[DEFAULT_HOST]!.portals.acme!.portal_url = 'file:///etc/passwd'
    const browser = opener()
    const { code, out } = await run(['portal'], {
      hostsFile: savedFile(content),
      interactive: () => true,
      openUrl: browser.openUrl,
    })
    expect(code).toBe(1)
    expect(out).toEqual([])
    expect(browser.opened).toEqual([])
  })
})

describe('the other commands', () => {
  let fixture: FixtureRepo

  beforeAll(() => {
    fixture = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/0001-billing.md':
            '# 1. Billing\n\nStatus: Accepted\n\n## Decision\n\nCharges go through `server/charge.ts`.\n',
          'server/charge.ts': 'export const charge = 1\n',
        },
      },
    ])
  })

  afterAll(() => fixture.remove())

  it('never contact the service nor read hosts.json', async () => {
    const service = fakeService({})
    vi.stubGlobal('fetch', service.fetch)
    // A file that every reader refuses: a command that read it would fail.
    const file = configFile()
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, 'not json', { mode: 0o644 })
    const env = {
      COMPADR_TOKEN: TOKEN,
      XDG_CONFIG_HOME: join(file, '..', '..'),
    }
    for (const argv of [
      ['drift', fixture.path],
      ['check', fixture.path],
      ['decisions', fixture.path, 'server/charge.ts'],
      ['coverage', fixture.path],
      ['--help'],
      ['update', '--help'],
    ]) {
      const { code } = await run(argv, { env, hostsFile: file })
      expect(code, argv.join(' ')).toBe(0)
    }
    expect(service.sent).toEqual([])
    expect(readFileSync(file, 'utf8')).toBe('not json')
  })
})
