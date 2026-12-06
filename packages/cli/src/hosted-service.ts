// Client of the routes of the hosted service under /v1/cli. Each function
// sends one request and reads its answer; the commands of `compadr auth`
// decide what to print. A network failure throws ServiceUnreachableError, so
// that a command can say that nothing was checked.

import { isRepositoryName } from '@compadr/assist'
import { ConnectionError } from './connection.ts'
import { isPortalSlug } from './hosts.ts'

type Fetch = typeof globalThis.fetch

/** Prefix of the tokens that the service gives to a person. */
export const PERSON_TOKEN_PREFIX = 'cmpd_u_'

/** Prefix of the tokens of a CI that an administrator creates in the portal. */
export const CI_TOKEN_PREFIX = 'cmpd_ci_'

/** Prefix of the short tokens that the service gives for an OIDC token of GitHub Actions. */
export const OIDC_TOKEN_PREFIX = 'cmpd_oidc_'

const TIMEOUT_MS = 15_000

/** The service did not answer: network failure, timeout or redirect. */
export class ServiceUnreachableError extends Error {}

/** The service answered with a body that the contract does not allow. */
export class ServiceAnswerError extends Error {}

/** The code that a person confirms in the browser, and how to wait for it. */
export interface DeviceCode {
  device_code: string
  user_code: string
  verification_uri: string
  verification_uri_complete: string | null
  expires_in: number
  interval: number
}

/** What the service gives once the person confirmed the code. */
export interface TokenGrant {
  token: string
  portal: string
  portal_url: string
  login: string
  expires_at: string | null
}

export type TokenPoll =
  | { state: 'authorization_pending' }
  | { state: 'slow_down' }
  | { state: 'expired_token' }
  | { state: 'access_denied' }
  /** No answer, 429 or 5xx: ask again later, after retryAfter seconds if given. */
  | { state: 'retry'; reason: string; retryAfter?: number }
  | { state: 'granted'; grant: TokenGrant }

/** A refusal of the service: its status, its reason and its text. */
export interface Refusal {
  status: number
  reason?: string
  message: string
  /** Seconds to wait, from Retry-After, on 429. */
  retryAfter?: number
}

/** What the service gives for an OIDC token of GitHub Actions. */
export interface OidcGrant {
  token: string
  portal: string
  portal_url: string | null
  /** The only repository that the token serves, as owner/name. */
  repository: string
  expires_at: string
}

/** What `GET /v1/cli/whoami` gives: the known fields and any other one. */
export type Identity = Record<string, unknown> & {
  portal?: string
  portal_url?: string
  login?: string
  expires_at?: string
}

export interface HostedService {
  requestDevice(machine: string): Promise<DeviceCode>
  pollToken(deviceCode: string): Promise<TokenPoll>
  whoami(
    token: string
  ): Promise<{ ok: true; identity: Identity } | { ok: false; refusal: Refusal }>
  revoke(token: string): Promise<{ ok: true } | { ok: false; refusal: Refusal }>
  exchangeOidc(
    idToken: string,
    portal: string
  ): Promise<{ ok: true; grant: OidcGrant } | { ok: false; refusal: Refusal }>
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

/**
 * The text of a refusal: the `message` of the body, or the status alone. The
 * reason is in `reason`, or in `error` on the routes that name it so.
 */
async function refusal(response: Response): Promise<Refusal> {
  const body = await readJson(response)
  const reason = !isObject(body)
    ? undefined
    : typeof body.reason === 'string'
      ? body.reason
      : typeof body.error === 'string'
        ? body.error
        : undefined
  const message =
    isObject(body) && typeof body.message === 'string' && body.message !== ''
      ? body.message
      : `the service answered ${response.status}`
  const header = response.headers.get('retry-after')
  const seconds = header === null ? NaN : Number(header)
  return {
    status: response.status,
    ...(reason === undefined ? {} : { reason }),
    message,
    ...(Number.isFinite(seconds) && seconds >= 0
      ? { retryAfter: seconds }
      : {}),
  }
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback
}

/**
 * A client of the routes of one host. The token goes in the Authorization
 * header only, never in an address, and a redirect is refused: the token
 * reaches the host it was given for, or nothing.
 */
export function hostedService(options: {
  url: string
  fetch?: Fetch
  timeoutMs?: number
}): HostedService {
  const send = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS

  async function request(
    method: string,
    path: string,
    body?: unknown,
    token?: string
  ): Promise<Response> {
    // A request that names a token never leaves without a valid one.
    if (token !== undefined && !/^[\x21-\x7e]+$/.test(token)) {
      throw new ConnectionError(
        'the token holds a space, a line break or a character outside ASCII, or is empty'
      )
    }
    const headers: Record<string, string> = { accept: 'application/json' }
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (token !== undefined) headers.authorization = `Bearer ${token}`
    try {
      return await send(`${options.url}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw new ServiceUnreachableError(
        `${options.url} did not answer (${(error as Error).message})`
      )
    }
  }

  return {
    async requestDevice(machine) {
      const response = await request('POST', '/v1/cli/device', { machine })
      if (!response.ok) {
        throw new ServiceAnswerError((await refusal(response)).message)
      }
      const body = await readJson(response)
      if (
        !isObject(body) ||
        typeof body.device_code !== 'string' ||
        typeof body.user_code !== 'string' ||
        typeof body.verification_uri !== 'string'
      ) {
        throw new ServiceAnswerError(
          'the service gave no code to confirm in the browser'
        )
      }
      return {
        device_code: body.device_code,
        user_code: body.user_code,
        verification_uri: body.verification_uri,
        verification_uri_complete:
          typeof body.verification_uri_complete === 'string'
            ? body.verification_uri_complete
            : null,
        expires_in: positiveNumber(body.expires_in, 600),
        interval: positiveNumber(body.interval, 5),
      }
    },

    async pollToken(deviceCode) {
      let response: Response
      try {
        response = await request('POST', '/v1/cli/token', {
          device_code: deviceCode,
        })
      } catch (error) {
        if (!(error instanceof ServiceUnreachableError)) throw error
        return { state: 'retry', reason: error.message }
      }
      if (response.status === 429 || response.status >= 500) {
        const refused = await refusal(response)
        return {
          state: 'retry',
          reason: refused.message,
          ...(refused.retryAfter === undefined
            ? {}
            : { retryAfter: refused.retryAfter }),
        }
      }
      const body = await readJson(response)
      if (response.status === 400 && isObject(body)) {
        const error = body.error
        if (
          error === 'authorization_pending' ||
          error === 'slow_down' ||
          error === 'expired_token' ||
          error === 'access_denied'
        ) {
          return { state: error }
        }
      }
      if (!response.ok) {
        const message =
          isObject(body) && typeof body.message === 'string'
            ? body.message
            : `the service answered ${response.status}`
        throw new ServiceAnswerError(message)
      }
      if (
        !isObject(body) ||
        typeof body.token !== 'string' ||
        typeof body.portal !== 'string' ||
        typeof body.portal_url !== 'string' ||
        typeof body.login !== 'string'
      ) {
        throw new ServiceAnswerError('the service gave no token')
      }
      return {
        state: 'granted',
        grant: {
          token: body.token,
          portal: body.portal,
          portal_url: body.portal_url,
          login: body.login,
          expires_at:
            typeof body.expires_at === 'string' ? body.expires_at : null,
        },
      }
    },

    async whoami(token) {
      const response = await request('GET', '/v1/cli/whoami', undefined, token)
      if (!response.ok) return { ok: false, refusal: await refusal(response) }
      const body = await readJson(response)
      if (!isObject(body)) {
        throw new ServiceAnswerError('the service gave no identity')
      }
      return { ok: true, identity: body }
    },

    async revoke(token) {
      const response = await request(
        'DELETE',
        '/v1/cli/token',
        undefined,
        token
      )
      if (response.ok) return { ok: true }
      return { ok: false, refusal: await refusal(response) }
    },

    async exchangeOidc(idToken, portal) {
      // The OIDC token goes in the body only, never in an address or a
      // message: a refusal carries the text of the service.
      const response = await request('POST', '/v1/cli/oidc', {
        token: idToken,
        portal,
      })
      if (!response.ok) return { ok: false, refusal: await refusal(response) }
      const body = await readJson(response)
      if (
        !isObject(body) ||
        typeof body.token !== 'string' ||
        !body.token.startsWith(OIDC_TOKEN_PREFIX) ||
        !/^[\x21-\x7e]+$/.test(body.token) ||
        typeof body.portal !== 'string' ||
        !isPortalSlug(body.portal) ||
        typeof body.repository !== 'string' ||
        !isRepositoryName(body.repository) ||
        typeof body.expires_at !== 'string' ||
        Number.isNaN(Date.parse(body.expires_at))
      ) {
        throw new ServiceAnswerError(
          'the service gave no short token for the OIDC token, or one in an unknown format'
        )
      }
      return {
        ok: true,
        grant: {
          token: body.token,
          portal: body.portal,
          portal_url:
            typeof body.portal_url === 'string' ? body.portal_url : null,
          repository: body.repository,
          expires_at: body.expires_at,
        },
      }
    },
  }
}
