// `compadr auth login`, `logout` and `status`: the connection of the command
// line to a hosted portal. These are the only commands that contact the
// routes /v1/cli of the service, and only when a person runs them.
import {
  checkedToken,
  isBrowsableAddress,
  namedPortal,
  notConnectedReason,
  selectedHost,
  sourceLabel,
  type Connection,
} from './connection.ts'
import { OidcExchangeError, openConnection } from './github-oidc.ts'
import {
  PERSON_TOKEN_PREFIX,
  ServiceAnswerError,
  ServiceUnreachableError,
  hostedService,
  type Identity,
  type Refusal,
} from './hosted-service.ts'
import {
  hostEntryOf,
  isPortalSlug,
  portalEntryOf,
  readHostsFile,
  selectPortal,
  withPortal,
  withoutPortal,
  writeHostsFile,
  type PortalEntry,
} from './hosts.ts'
import type { UrlOpener } from './portal-command.ts'

type Env = Record<string, string | undefined>

export interface AuthContext {
  env: Env
  /** Path of hosts.json. */
  file: string
  platform: NodeJS.Platform
  fetch?: typeof globalThis.fetch
  /** Whether a browser can open for the person who runs the command. */
  canOpenBrowser: boolean
  openUrl: UrlOpener
  sleep: (ms: number) => Promise<void>
  now: () => number
  /** Short name of this machine, which the portal shows with the connection. */
  machine: string
  out: (line: string) => void
  err: (line: string) => void
}

export interface AuthOptions {
  portal?: string
  host?: string
}

/** Seconds added to the interval of polling when the service says slow_down. */
const SLOW_DOWN_SECONDS = 5

/** Answers outside the contract in a row after which the login stops. */
const MAX_UNEXPECTED_ANSWERS = 3

function isSet(value: string | undefined): boolean {
  return value !== undefined && value.trim() !== ''
}

/** A token that can go into a header: printable ASCII, on one line. */
function isHeaderSafe(token: string): boolean {
  return /^[\x21-\x7e]+$/.test(token)
}

/** The lines that say that variables come before hosts.json. */
function variableNotes(env: Env, err: (line: string) => void): void {
  if (isSet(env.COMPADR_ASSIST_URL) && isSet(env.COMPADR_ASSIST_TOKEN)) {
    err(
      'compadr auth: COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN are set, and the assist requests go to that address first'
    )
  }
}

export async function authLogin(
  context: AuthContext,
  options: AuthOptions
): Promise<number> {
  const { out, err } = context
  const named = namedPortal(context.env, options.portal)
  const host = selectedHost(context.env, options.host)
  // A file that cannot be read stops the command before any request.
  const hosts = readHostsFile(context.file, context.platform)
  const service = hostedService({ url: host, fetch: context.fetch })
  const device = await service.requestDevice(context.machine)

  out(`Code: ${device.user_code}`)
  out(`Open ${device.verification_uri} and enter the code.`)
  const page = device.verification_uri_complete ?? device.verification_uri
  if (context.canOpenBrowser && isBrowsableAddress(page)) {
    if (await context.openUrl(page)) {
      err('compadr auth login: opened in your browser')
    }
  }
  err('compadr auth login: waiting for the confirmation in the browser')

  const deadline = context.now() + device.expires_in * 1000
  let interval = device.interval
  let wait = interval
  let unexpected = 0
  for (;;) {
    await context.sleep(wait * 1000)
    wait = interval
    if (context.now() >= deadline) {
      err('compadr auth login: the code expired: run compadr auth login again')
      return 1
    }
    // One failed poll does not lose a code that the person may have
    // confirmed already: the command asks again until the code expires.
    let poll
    try {
      poll = await service.pollToken(device.device_code)
    } catch (error) {
      if (!(error instanceof ServiceAnswerError)) throw error
      unexpected += 1
      if (unexpected >= MAX_UNEXPECTED_ANSWERS) throw error
      continue
    }
    unexpected = 0
    if (poll.state === 'retry') {
      if (poll.retryAfter !== undefined) {
        wait = Math.max(interval, poll.retryAfter)
      }
      err(`compadr auth login: ${poll.reason}, asking again in ${wait} s`)
      continue
    }
    if (poll.state === 'authorization_pending') continue
    if (poll.state === 'slow_down') {
      interval += SLOW_DOWN_SECONDS
      wait = interval
      continue
    }
    if (poll.state === 'expired_token') {
      err('compadr auth login: the code expired: run compadr auth login again')
      return 1
    }
    if (poll.state === 'access_denied') {
      err('compadr auth login: the connection was refused in the browser')
      return 1
    }
    const { grant } = poll
    if (
      !grant.token.startsWith(PERSON_TOKEN_PREFIX) ||
      !isHeaderSafe(grant.token)
    ) {
      throw new ServiceAnswerError(
        'the service gave a token in an unknown format'
      )
    }
    if (!isPortalSlug(grant.portal)) {
      throw new ServiceAnswerError('the service gave an unknown portal name')
    }
    if (!isBrowsableAddress(grant.portal_url)) {
      throw new ServiceAnswerError(
        'the service gave a portal address that does not start with https://'
      )
    }
    const entry: PortalEntry = {
      token: grant.token,
      login: grant.login,
      portal_url: grant.portal_url,
      connected_at: new Date(context.now()).toISOString(),
      expires_at: grant.expires_at,
    }
    // The person chooses the portal in the browser: the token belongs to the
    // portal that the service names, whatever --portal said.
    if (named !== undefined && named !== grant.portal) {
      err(
        `compadr auth login: the token is for the portal ${grant.portal}, not ${named}: it is saved for ${grant.portal}`
      )
    }
    writeHostsFile(context.file, withPortal(hosts, host, grant.portal, entry))
    out(
      `Connected to the portal ${grant.portal} as ${grant.login}: ${grant.portal_url}`
    )
    if (grant.expires_at !== null) {
      out(`The token expires on ${grant.expires_at}.`)
    }
    err(`compadr auth login: the token is saved in ${context.file}`)
    if (isSet(context.env.COMPADR_TOKEN)) {
      err(
        'compadr auth login: COMPADR_TOKEN is set, and the commands use it before hosts.json'
      )
    }
    variableNotes(context.env, err)
    return 0
  }
}

export async function authLogout(
  context: AuthContext,
  options: AuthOptions
): Promise<number> {
  const { out, err } = context
  const host = selectedHost(context.env, options.host)
  const hosts = readHostsFile(context.file, context.platform)
  const hostEntry = hostEntryOf(hosts, host)
  const named = namedPortal(context.env, options.portal)
  const portal = selectPortal(hostEntry, named)
  const entry = portalEntryOf(hostEntry, portal)
  if (portal === undefined || entry === undefined) {
    err(
      named === undefined
        ? `compadr auth logout: no portal of ${host} is connected`
        : `compadr auth logout: the portal ${named} of ${host} is not connected`
    )
    return 1
  }
  let revoked: boolean
  let refusal: Refusal | undefined
  try {
    const answer = await hostedService({
      url: host,
      fetch: context.fetch,
    }).revoke(
      checkedToken(entry.token, `the portal ${portal} in ${context.file}`)
    )
    revoked = answer.ok || answer.refusal.status === 401
    refusal = answer.ok ? undefined : answer.refusal
  } catch (error) {
    if (!(error instanceof ServiceUnreachableError)) throw error
    err(`compadr auth logout: ${error.message}`)
    revoked = false
  }
  writeHostsFile(context.file, withoutPortal(hosts, host, portal))
  if (revoked) {
    out(
      refusal === undefined
        ? `Disconnected from the portal ${portal}: the service revoked the token.`
        : `Disconnected from the portal ${portal}: the service no longer accepted the token.`
    )
  } else {
    if (refusal !== undefined) err(`compadr auth logout: ${refusal.message}`)
    out(
      `Disconnected from the portal ${portal} on this machine. The token stays valid until you revoke it in the portal: ${entry.portal_url}`
    )
  }
  if (isSet(context.env.COMPADR_TOKEN)) {
    err(
      'compadr auth logout: COMPADR_TOKEN is still set, and the commands keep using it'
    )
  }
  return 0
}

/** Labels of the fields of whoami that the command knows. */
const IDENTITY_LABELS: [string, string][] = [
  ['portal', 'Portal'],
  ['portal_url', 'Portal address'],
  ['login', 'Login'],
  ['role', 'Role'],
  ['repository', 'Repository'],
  ['plan', 'Plan'],
  ['seat', 'Seat'],
  ['expires_at', 'Token expires'],
]

function display(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return JSON.stringify(value)
}

/** The fields of an identity, without a token in case one came back. */
function publicIdentity(identity: Identity): Record<string, unknown> {
  const copy: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(identity)) {
    if (!/token/i.test(key)) copy[key] = value
  }
  return copy
}

/** What the file keeps about a portal, without its token. */
function savedFields(entry: PortalEntry): Omit<PortalEntry, 'token'> {
  return {
    login: entry.login,
    portal_url: entry.portal_url,
    connected_at: entry.connected_at,
    expires_at: entry.expires_at,
  }
}

/**
 * What the connection knows of a field of whoami: the saved fields of
 * hosts.json, or what the service gave for an OIDC token.
 */
function knownField(connection: Connection, key: string): unknown {
  if (key === 'portal') return connection.portal
  if (key === 'portal_url' && connection.portalUrl !== undefined) {
    return connection.portalUrl
  }
  if (key === 'repository') return connection.repository
  if (key === 'expires_at' && connection.expiresAt !== undefined) {
    return connection.expiresAt
  }
  return connection.entry === undefined
    ? undefined
    : (savedFields(connection.entry) as Record<string, unknown>)[key]
}

function connectionLines(
  connection: Connection,
  out: (line: string) => void
): void {
  out(`Host: ${connection.url}`)
  out(`Source: ${sourceLabel(connection.source, connection.file)}`)
}

export async function authStatus(
  context: AuthContext,
  options: AuthOptions & { json: boolean }
): Promise<number> {
  const { out, err, env } = context
  const host = selectedHost(env, options.host)
  const assistVariables =
    isSet(env.COMPADR_ASSIST_URL) && isSet(env.COMPADR_ASSIST_TOKEN)
  // Read once the order reached a step that uses the portal, so that an
  // invalid COMPADR_PORTAL does not stop COMPADR_TOKEN.
  const named = () => namedPortal(env, options.portal)
  const report = (value: Record<string, unknown>) =>
    out(
      JSON.stringify({ ...value, assist_variables: assistVariables }, null, 2)
    )
  let connection
  try {
    // With GitHub Actions OIDC, the exchange itself proves the setup.
    connection = await openConnection({
      env,
      file: context.file,
      platform: context.platform,
      portal: options.portal,
      host: options.host,
      ...(context.fetch === undefined ? {} : { fetch: context.fetch }),
    })
  } catch (error) {
    if (!(error instanceof OidcExchangeError)) throw error
    const { refusal } = error
    if (options.json) {
      report({
        host,
        connected: false,
        source: 'github-oidc',
        portal: named(),
        checked: refusal !== undefined,
        accepted: false,
        error: error.message,
        ...(refusal === undefined
          ? {}
          : {
              refusal: {
                status: refusal.status,
                ...(refusal.reason === undefined
                  ? {}
                  : { reason: refusal.reason }),
                message: refusal.message,
              },
            }),
      })
      return 1
    }
    out(`Host: ${host}`)
    out(`Source: ${sourceLabel('github-oidc')}`)
    out(`Portal: ${named()}`)
    err(`compadr auth status: ${error.message}`)
    return 1
  }

  if (connection === undefined) {
    const portal = named()
    if (options.json) {
      report({ host, connected: false, checked: false, accepted: false })
    } else {
      err(
        portal === undefined
          ? `compadr auth status: no portal of ${host} is connected: run compadr auth login`
          : env.GITHUB_ACTIONS === 'true'
            ? `compadr auth status: ${notConnectedReason(env, portal)}`
            : `compadr auth status: the portal ${portal} of ${host} is not connected: run compadr auth login --portal ${portal}`
      )
      if (assistVariables) variableNotes(env, err)
    }
    return 1
  }

  const base = {
    host: connection.url,
    connected: true,
    source: connection.source,
    ...(connection.file === undefined ? {} : { file: connection.file }),
    ...(connection.portal === undefined ? {} : { portal: connection.portal }),
    ...(connection.repository === undefined
      ? {}
      : { repository: connection.repository }),
    ...(connection.expiresAt === undefined
      ? {}
      : { expires_at: connection.expiresAt }),
    ...(connection.entry === undefined
      ? {}
      : { saved: savedFields(connection.entry) }),
  }

  let answer
  try {
    answer = await hostedService({
      url: connection.url,
      fetch: context.fetch,
    }).whoami(connection.token)
  } catch (error) {
    if (!(error instanceof ServiceUnreachableError)) throw error
    if (options.json) {
      report({
        ...base,
        checked: false,
        accepted: false,
        error: error.message,
      })
      return 1
    }
    connectionLines(connection, out)
    if (connection.portal !== undefined) {
      out(`Portal: ${connection.portal}`)
    }
    if (connection.entry !== undefined) {
      out(`Portal address: ${connection.entry.portal_url}`)
      out(`Login: ${connection.entry.login}`)
      out(`Connected: ${connection.entry.connected_at}`)
      if (connection.entry.expires_at !== null) {
        out(`Token expires: ${connection.entry.expires_at}`)
      }
    }
    err(`compadr auth status: ${error.message}`)
    err(
      'compadr auth status: nothing was checked: the lines above come from this machine'
    )
    if (assistVariables) variableNotes(env, err)
    return 1
  }

  if (!answer.ok) {
    const { refusal } = answer
    if (options.json) {
      report({
        ...base,
        checked: true,
        accepted: false,
        refusal: {
          status: refusal.status,
          ...(refusal.reason === undefined ? {} : { reason: refusal.reason }),
          message: refusal.message,
          ...(refusal.retryAfter === undefined
            ? {}
            : { retry_after: refusal.retryAfter }),
        },
      })
      return 1
    }
    connectionLines(connection, out)
    if (connection.portal !== undefined) out(`Portal: ${connection.portal}`)
    err(`compadr auth status: ${refusal.message}`)
    if (refusal.status === 429 && refusal.retryAfter !== undefined) {
      err(`compadr auth status: ask again in ${refusal.retryAfter} second(s)`)
    }
    if (assistVariables) variableNotes(env, err)
    return 1
  }

  const identity = publicIdentity(answer.identity)
  if (options.json) {
    report({ ...base, checked: true, accepted: true, identity })
    return 0
  }
  connectionLines(connection, out)
  const known = new Set(IDENTITY_LABELS.map(([key]) => key))
  for (const [key, label] of IDENTITY_LABELS) {
    const value = identity[key] ?? knownField(connection, key)
    if (value !== undefined && value !== null) {
      out(`${label}: ${display(value)}`)
    }
  }
  for (const [key, value] of Object.entries(identity)) {
    if (!known.has(key) && value !== undefined && value !== null) {
      out(`${key}: ${display(value)}`)
    }
  }
  if (assistVariables) variableNotes(env, err)
  return 0
}
