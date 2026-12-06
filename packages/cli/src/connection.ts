// Where the command line finds the address of a service and its token, in
// one order for every command:
//
// 1. COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN, which name an assist
//    service directly (a self-hosted portal, a local test);
// 2. COMPADR_TOKEN, with https://app.compadr.io or COMPADR_HOST;
// 3. the OIDC token of GitHub Actions, when a portal is named by --portal or
//    COMPADR_PORTAL and the job may ask GitHub for an OIDC token
//    (ACTIONS_ID_TOKEN_REQUEST_URL and ACTIONS_ID_TOKEN_REQUEST_TOKEN);
// 4. hosts.json, written by `compadr auth login`: the default portal of the
//    host, or the portal named by --portal or COMPADR_PORTAL.
//
// Reading the order sends nothing. Step 3 gives a token only after an
// exchange with GitHub and the service, which openConnection
// (github-oidc.ts) makes when a command needs the token.
import {
  hostEntryOf,
  isPortalSlug,
  portalEntryOf,
  readHostsFile,
  selectPortal,
  type HostsFile,
  type PortalEntry,
} from './hosts.ts'

type Env = Record<string, string | undefined>

/** Address of the hosted service. */
export const DEFAULT_HOST = 'https://app.compadr.io'

const LOCAL_HTTP =
  /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/

export class ConnectionError extends Error {}

/**
 * The address without its final slashes. A token travels with each request:
 * only a service on this machine may be reached without TLS.
 */
export function serviceAddress(address: string, name = 'service'): string {
  const url = address.trim().replace(/\/+$/, '')
  if (!/^https:\/\/[^/]/.test(url) && !LOCAL_HTTP.test(url)) {
    throw new ConnectionError(
      `the address of the ${name} must start with https://, or http:// on localhost (${address})`
    )
  }
  return url
}

function isSet(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== ''
}

/** The name of --portal, refused when it is not the name of a portal. */
export function checkedPortal(portal: string | undefined): string | undefined {
  if (portal !== undefined && !isPortalSlug(portal)) {
    throw new ConnectionError(`${portal} is not the name of a portal`)
  }
  return portal
}

/**
 * The token, checked before it goes into a header. fetch refuses a header
 * value with a line break and quotes the whole value in its error: the
 * message here names where the token comes from, and never quotes it.
 */
export function checkedToken(token: string, origin: string): string {
  const value = token.trim()
  if (value === '') throw new ConnectionError(`the token of ${origin} is empty`)
  if (!/^[\x21-\x7e]+$/.test(value)) {
    throw new ConnectionError(
      `the token of ${origin} holds a space, a line break or a character outside ASCII: set it again, on one line`
    )
  }
  return value
}

/**
 * The portal that a command names: --portal, then COMPADR_PORTAL. A value
 * that is not the name of a portal is refused, with its source.
 */
export function namedPortal(env: Env, portal?: string): string | undefined {
  if (portal !== undefined) return checkedPortal(portal)
  if (!isSet(env.COMPADR_PORTAL)) return undefined
  const value = env.COMPADR_PORTAL.trim()
  if (!isPortalSlug(value)) {
    throw new ConnectionError(
      `COMPADR_PORTAL=${value} is not the name of a portal`
    )
  }
  return value
}

/** Whether the job may ask GitHub Actions for an OIDC token. */
export function hasOidcRequest(env: Env): boolean {
  return (
    isSet(env.ACTIONS_ID_TOKEN_REQUEST_URL) &&
    isSet(env.ACTIONS_ID_TOKEN_REQUEST_TOKEN)
  )
}

/**
 * Why a named portal gives no connection. In GitHub Actions without an OIDC
 * token (a job without the permission, a pull request from a fork), the
 * reason names the permission; elsewhere, it names the login.
 */
export function notConnectedReason(env: Env, portal: string): string {
  if (env.GITHUB_ACTIONS === 'true' && !hasOidcRequest(env)) {
    return `the workflow gives no OIDC token for the portal ${portal}: add \`permissions: id-token: write\` to the job (a pull request from a fork never gets one)`
  }
  return `the portal ${portal} is not connected: run compadr auth login --portal ${portal}`
}

/** Whether an address can be opened in a browser: https, or http on localhost. */
export function isBrowsableAddress(address: string): boolean {
  try {
    serviceAddress(address)
    return URL.canParse(address)
  } catch {
    return false
  }
}

/** The host of the commands: --host, then COMPADR_HOST, then the hosted service. */
export function selectedHost(env: Env, host?: string): string {
  const chosen =
    host ??
    (env.COMPADR_HOST !== undefined && env.COMPADR_HOST !== ''
      ? env.COMPADR_HOST
      : DEFAULT_HOST)
  return serviceAddress(chosen, 'host')
}

/** Which step of the order gave the address and the token. */
export type ConnectionSource =
  'assist-variables' | 'token-variable' | 'github-oidc' | 'hosts-file'

/** The words that name a source for a person. */
export function sourceLabel(source: ConnectionSource, file?: string): string {
  if (source === 'assist-variables') {
    return 'COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN'
  }
  if (source === 'token-variable') return 'COMPADR_TOKEN'
  if (source === 'github-oidc') return 'GitHub Actions OIDC'
  return file === undefined ? 'hosts.json' : `hosts.json (${file})`
}

export interface Connection {
  source: ConnectionSource
  /** Address of the service that receives the requests. */
  url: string
  token: string
  /** The portal, when the connection comes from hosts.json. */
  portal?: string
  /** What hosts.json keeps about that portal. */
  entry?: PortalEntry
  /** Path of hosts.json, when the connection comes from it. */
  file?: string
  /** With GitHub Actions OIDC: the only repository of the short token. */
  repository?: string
  /** With GitHub Actions OIDC: the address of the portal. */
  portalUrl?: string
  /** With GitHub Actions OIDC: when the short token expires. */
  expiresAt?: string
}

/**
 * Step 3 of the order before its exchange: the token comes from the
 * service, for an OIDC token that GitHub gives to the job.
 */
export interface OidcExchange {
  source: 'github-oidc'
  /** Address of the service, which is also the audience of the OIDC token. */
  url: string
  portal: string
  /** ACTIONS_ID_TOKEN_REQUEST_URL and ACTIONS_ID_TOKEN_REQUEST_TOKEN. */
  idTokenRequest: { url: string; token: string }
}

export type ResolvedConnection = Connection | OidcExchange

/** Whether the order gave step 3, whose token needs an exchange. */
export function isOidcExchange(
  connection: ResolvedConnection
): connection is OidcExchange {
  return 'idTokenRequest' in connection
}

export interface ResolveOptions {
  env: Env
  /** Path of hosts.json. */
  file: string
  platform?: NodeJS.Platform
  /** Portal named by --portal; COMPADR_PORTAL counts without it. */
  portal?: string
  /** Host named by --host. */
  host?: string
  /**
   * Whether COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN count. The commands
   * that ask an assist service set it; `compadr auth` checks the connection
   * to a portal only.
   */
  assist?: boolean
  /** Content of hosts.json already read, to read the file once. */
  hosts?: HostsFile
}

/**
 * The connection that the order gives, or undefined when no step gives
 * one. Step 3 comes back as an OidcExchange, which sends nothing yet. A file of hosts.json that cannot be read, or whose mode is too
 * open, throws HostsFileError. With `assist`, only one of
 * COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN throws ConnectionError.
 */
export function resolveConnection(
  options: ResolveOptions
): ResolvedConnection | undefined {
  const { env } = options
  if (options.assist === true) {
    // A service named by half of its variables is not replaced by another
    // one: every command of the AI stops here, and nothing is sent.
    const url = isSet(env.COMPADR_ASSIST_URL)
    if (url !== isSet(env.COMPADR_ASSIST_TOKEN)) {
      throw new ConnectionError(
        url
          ? 'COMPADR_ASSIST_URL is set without COMPADR_ASSIST_TOKEN: set both, or neither. Nothing was sent'
          : 'COMPADR_ASSIST_TOKEN is set without COMPADR_ASSIST_URL: set both, or neither. Nothing was sent'
      )
    }
  }
  if (
    options.assist === true &&
    isSet(env.COMPADR_ASSIST_URL) &&
    isSet(env.COMPADR_ASSIST_TOKEN)
  ) {
    return {
      source: 'assist-variables',
      url: serviceAddress(env.COMPADR_ASSIST_URL, 'assist service'),
      token: checkedToken(env.COMPADR_ASSIST_TOKEN, 'COMPADR_ASSIST_TOKEN'),
    }
  }
  const host = selectedHost(env, options.host)
  // An invalid --portal is refused whatever the step. COMPADR_PORTAL is read
  // only by the steps that use a portal, after COMPADR_TOKEN.
  checkedPortal(options.portal)
  if (isSet(env.COMPADR_TOKEN)) {
    return {
      source: 'token-variable',
      url: host,
      token: checkedToken(env.COMPADR_TOKEN, 'COMPADR_TOKEN'),
    }
  }
  const named = namedPortal(env, options.portal)
  // Without a named portal, the OIDC token of a job is never asked for.
  if (named !== undefined && hasOidcRequest(env)) {
    return {
      source: 'github-oidc',
      url: host,
      portal: named,
      idTokenRequest: {
        url: env.ACTIONS_ID_TOKEN_REQUEST_URL!.trim(),
        token: env.ACTIONS_ID_TOKEN_REQUEST_TOKEN!.trim(),
      },
    }
  }
  const hosts = options.hosts ?? readHostsFile(options.file, options.platform)
  const hostEntry = hostEntryOf(hosts, host)
  const portal = selectPortal(hostEntry, named)
  const entry = portalEntryOf(hostEntry, portal)
  if (portal === undefined || entry === undefined) return undefined
  return {
    source: 'hosts-file',
    url: host,
    token: checkedToken(entry.token, `the portal ${portal} in ${options.file}`),
    portal,
    entry,
    file: options.file,
  }
}
