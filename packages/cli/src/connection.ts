// Where the command line finds the address of a service and its token, in
// one order for every command:
//
// 1. COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN, which name an assist
//    service directly (a self-hosted portal, a local test);
// 2. COMPADR_TOKEN, with https://app.compadr.io or COMPADR_HOST;
// 3. hosts.json, written by `compadr auth login`: the default portal of the
//    host, or the portal named by --portal.
//
// Reading the order sends nothing. Only the commands that ask the service
// for something use its result.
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
  'assist-variables' | 'token-variable' | 'hosts-file'

/** The words that name a source for a person. */
export function sourceLabel(source: ConnectionSource, file?: string): string {
  if (source === 'assist-variables') {
    return 'COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN'
  }
  if (source === 'token-variable') return 'COMPADR_TOKEN'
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
}

export interface ResolveOptions {
  env: Env
  /** Path of hosts.json. */
  file: string
  platform?: NodeJS.Platform
  /** Portal named by --portal. */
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

function isSet(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== ''
}

/**
 * The connection that the order gives, or undefined when no step gives
 * one. A file of hosts.json that cannot be read, or whose mode is too
 * open, throws HostsFileError. With `assist`, only one of
 * COMPADR_ASSIST_URL and COMPADR_ASSIST_TOKEN throws ConnectionError.
 */
export function resolveConnection(
  options: ResolveOptions
): Connection | undefined {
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
  checkedPortal(options.portal)
  if (isSet(env.COMPADR_TOKEN)) {
    return {
      source: 'token-variable',
      url: host,
      token: checkedToken(env.COMPADR_TOKEN, 'COMPADR_TOKEN'),
    }
  }
  const hosts = options.hosts ?? readHostsFile(options.file, options.platform)
  const hostEntry = hostEntryOf(hosts, host)
  const portal = selectPortal(hostEntry, checkedPortal(options.portal))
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
