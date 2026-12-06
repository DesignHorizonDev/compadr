// The exchange of an OIDC token of GitHub Actions for a short token of the
// hosted service. connection.ts decides when it applies: a portal is named
// by --portal or COMPADR_PORTAL, the job may ask GitHub for an OIDC token,
// and no variable before it in the order gives a token. Without a named
// portal, nothing here runs and nothing is sent.
//
// The OIDC token is asked for just before the exchange, since the service
// takes only a recent one. Neither token is written to a file or printed:
// the short token stays in memory for the command that asked for it.
import {
  ConnectionError,
  isOidcExchange,
  resolveConnection,
  type Connection,
  type OidcExchange,
  type ResolveOptions,
} from './connection.ts'
import {
  ServiceAnswerError,
  ServiceUnreachableError,
  hostedService,
  type Refusal,
} from './hosted-service.ts'

type Fetch = typeof globalThis.fetch

const TIMEOUT_MS = 15_000

/** The form of a JWT: three parts in base64url. */
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

/**
 * The exchange gave no short token. `transient` is true when the same
 * command may work later: GitHub or the service did not answer, or the
 * service answered 429 or 5xx. `refusal` is the answer of the service, when
 * it refused the OIDC token. The message never quotes a token.
 */
export class OidcExchangeError extends ConnectionError {
  readonly transient: boolean
  readonly refusal: Refusal | undefined

  constructor(message: string, transient: boolean, refusal?: Refusal) {
    super(message)
    this.transient = transient
    this.refusal = refusal
  }
}

/** The OIDC token that GitHub Actions gives to the job, for one audience. */
export async function requestIdToken(
  request: OidcExchange['idTokenRequest'],
  audience: string,
  fetch: Fetch = globalThis.fetch
): Promise<string> {
  let address: URL
  try {
    address = new URL(request.url)
  } catch {
    throw new OidcExchangeError(
      'ACTIONS_ID_TOKEN_REQUEST_URL is not an address',
      false
    )
  }
  address.searchParams.set('audience', audience)
  let response: Response
  try {
    response = await fetch(address.href, {
      headers: {
        accept: 'application/json',
        authorization: `bearer ${request.token}`,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (error) {
    throw new OidcExchangeError(
      `GitHub Actions gave no OIDC token (${(error as Error).message}): try again later`,
      true
    )
  }
  if (!response.ok) {
    const transient = response.status === 429 || response.status >= 500
    throw new OidcExchangeError(
      `GitHub Actions gave no OIDC token (it answered ${response.status})${transient ? ': try again later' : ''}`,
      transient
    )
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = undefined
  }
  const value =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>).value
      : undefined
  if (typeof value !== 'string' || !JWT.test(value)) {
    throw new OidcExchangeError(
      'GitHub Actions gave an OIDC token in an unknown form',
      false
    )
  }
  return value
}

/** Whether the service may accept the same exchange later. */
function isTransient(refusal: Refusal): boolean {
  return refusal.status === 429 || refusal.status >= 500
}

/** The connection of step 3, once the service gave its short token. */
export async function exchangeOidc(
  exchange: OidcExchange,
  fetch?: Fetch,
  now: () => number = Date.now
): Promise<Connection> {
  const idToken = await requestIdToken(
    exchange.idTokenRequest,
    exchange.url,
    fetch
  )
  let answer
  try {
    answer = await hostedService({
      url: exchange.url,
      ...(fetch === undefined ? {} : { fetch }),
    }).exchangeOidc(idToken, exchange.portal)
  } catch (error) {
    if (error instanceof ServiceUnreachableError) {
      throw new OidcExchangeError(`${error.message}: try again later`, true)
    }
    if (error instanceof ServiceAnswerError) {
      throw new OidcExchangeError(error.message, false)
    }
    throw error
  }
  if (!answer.ok) {
    const { refusal } = answer
    const reason = refusal.reason ?? String(refusal.status)
    if (isTransient(refusal)) {
      const wait =
        refusal.retryAfter === undefined
          ? 'try again later'
          : `try again in ${refusal.retryAfter} second(s)`
      throw new OidcExchangeError(
        `the service cannot exchange the OIDC token now (${reason}: ${refusal.message}): ${wait}`,
        true,
        refusal
      )
    }
    throw new OidcExchangeError(
      `the service refused the OIDC token of the workflow (${reason}: ${refusal.message})`,
      false,
      refusal
    )
  }
  const { grant } = answer
  // A short token that has already expired would be refused at once.
  if (Date.parse(grant.expires_at) <= now()) {
    throw new OidcExchangeError(
      'the service gave a short token that has already expired: check the clock of the runner, then try again',
      false
    )
  }
  return {
    source: 'github-oidc',
    url: exchange.url,
    token: grant.token,
    portal: grant.portal,
    repository: grant.repository,
    expiresAt: grant.expires_at,
    ...(grant.portal_url === null ? {} : { portalUrl: grant.portal_url }),
  }
}

/**
 * The connection of a command: the order of connection.ts, with the
 * exchange of step 3 when the order gives it. The exchange throws
 * OidcExchangeError; the other errors are those of resolveConnection.
 */
export async function openConnection(
  options: ResolveOptions & { fetch?: Fetch }
): Promise<Connection | undefined> {
  const resolved = resolveConnection(options)
  if (resolved === undefined || !isOidcExchange(resolved)) return resolved
  return exchangeOidc(resolved, options.fetch)
}
