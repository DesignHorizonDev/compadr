// Sends an assist request to a service and reads its suggestion. The service
// itself is not part of this repository: this client only knows the contract
// of @compadr/format.
import {
  AssistEstimateSchema,
  AssistSuggestionSchema,
  type AssistEstimate,
  type AssistRequest,
  type AssistSuggestion,
} from '@compadr/format'

/** Anything that answers an assist request with a suggestion. */
export interface AssistClient {
  suggest(request: AssistRequest): Promise<AssistSuggestion>
}

/** The service refused the request, failed, or answered outside the contract. */
export class AssistServiceError extends Error {
  /** HTTP status of the answer, when there was one. */
  readonly status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'AssistServiceError'
    this.status = status
  }
}

/**
 * The customer has used the AI credits of its month, up to its cap: the
 * service answered 402 and called no model. The commands then answer
 * without the assist service, and say so.
 */
export class AssistCapReachedError extends AssistServiceError {}

/**
 * The hosted service refused the request of a person before it reached the
 * assist service: the token, the plan, the seat, the membership or the
 * repository. Nothing was sent to the model. The message gives the reason,
 * then the text of the service.
 */
export class AssistAccessError extends AssistServiceError {
  /** The reason that the service gives, such as `seat` or `repository`. */
  readonly reason: string

  constructor(message: string, reason: string, status: number | null) {
    super(message, status)
    this.name = 'AssistAccessError'
    this.reason = reason
  }
}

/**
 * Why the service answered 429:
 * - `requests`: more requests in a minute than the service takes;
 * - `failures`: the service refuses new requests until the next day;
 * - `provider`: the provider of the model is saturated.
 */
export type AssistLimit = 'requests' | 'failures' | 'provider'

/**
 * The service answered 429, and the request may be sent again later. For
 * the limits `requests` and `failures`, the service called no model.
 */
export class AssistRetryLaterError extends AssistServiceError {
  readonly limit: AssistLimit
  /** Seconds to wait before a new request, when the service gives them. */
  readonly retryAfter: number | null

  constructor(message: string, limit: AssistLimit, retryAfter: number | null) {
    super(message, 429)
    this.name = 'AssistRetryLaterError'
    this.limit = limit
    this.retryAfter = retryAfter
  }
}

export interface HttpAssistClientOptions {
  /** Address of the service, such as `https://assist.example.com`. */
  url: string
  /** Bearer token of the service. It is read from the environment, never from a file. */
  token: string
  /** Time allowed for one answer, in milliseconds (default: two minutes). */
  timeoutMs?: number
  /** Replaces the global `fetch` in the tests. */
  fetch?: typeof globalThis.fetch
  /** The clock that reads the instant of a 429; the tests give a fixed one. */
  now?: () => Date
  /**
   * Set when the requests go to the hosted service with the token of a
   * person. The client then names the repository in the
   * `Compadr-Repository` header, and reads the refusals of the service.
   */
  hosted?: HostedTarget
}

/** What a request to the hosted service carries besides the token. */
export interface HostedTarget {
  /**
   * `owner/name` of the repository on GitHub. The assist requests and the
   * outcomes need it; the routes of the use of the month do not read it.
   */
  repository?: string
}

/** The header that names the repository to the hosted service. */
export const REPOSITORY_HEADER = 'Compadr-Repository'

const REPOSITORY_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/

/**
 * Whether a value names a repository as GitHub does: an owner of 1 to 39
 * letters, digits or hyphens that does not start with a hyphen, a slash,
 * then a name of 1 to 100 letters, digits, dots, hyphens or underscores.
 */
export function isRepositoryName(value: string): boolean {
  if (!REPOSITORY_NAME.test(value)) return false
  const name = value.slice(value.indexOf('/') + 1)
  return name !== '.' && name !== '..'
}

/** An address on this machine, the only one reached over plain HTTP. */
const LOCAL_HTTP =
  /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/

/** Length of an error body quoted in a message, at most. */
const QUOTED_BODY = 300

/**
 * Size of an answer of the service, at most. A suggestion takes a few
 * kilobytes: a larger answer is refused before it fills the memory.
 */
export const MAX_ANSWER_BYTES = 4 * 1024 * 1024

// Control characters: C0, DEL and C1. A terminal reads ESC and the C1 codes
// as commands, and a line break would let a text start a line of its own,
// such as a GitHub workflow command (`::error::`).
// eslint-disable-next-line no-control-regex -- these characters are the point
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]+/g
// eslint-disable-next-line no-control-regex -- these characters are the point
const CONTROLS_BUT_BREAKS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

/** A text of the service on one line: each run of control characters becomes a space. */
export function oneLine(text: string): string {
  return text.replace(CONTROLS, ' ')
}

/** Each string of a value without control characters, line breaks and tabs kept. */
function withoutControls(value: unknown): unknown {
  if (typeof value === 'string')
    return value.replace(CONTROLS_BUT_BREAKS, '\ufffd')
  if (Array.isArray(value)) return value.map(withoutControls)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withoutControls(item)])
    )
  }
  return value
}

/** The body of an answer, refused beyond MAX_ANSWER_BYTES. */
async function readBody(response: Response): Promise<string> {
  const tooLarge = () =>
    new Error(`the answer is larger than ${MAX_ANSWER_BYTES} bytes`)
  const announced = Number(response.headers.get('content-length'))
  if (Number.isFinite(announced) && announced > MAX_ANSWER_BYTES) {
    await response.body?.cancel()
    throw tooLarge()
  }
  if (response.body === null) return ''
  const reader = (response.body as ReadableStream<Uint8Array>).getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel()
      throw tooLarge()
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** The reason of the 402 that the service gives at the cap, or null. */
function capOf(body: string): string | null {
  try {
    const answer = JSON.parse(body) as Record<string, unknown>
    return typeof answer.error === 'string' &&
      typeof answer.used === 'number' &&
      typeof answer.cap === 'number'
      ? oneLine(answer.error.slice(0, QUOTED_BODY))
      : null
  } catch {
    return null
  }
}

/**
 * The seconds of a Retry-After header: a number of seconds or an HTTP date.
 * Null without the header, or when it holds neither.
 */
export function retryAfterOf(
  header: string | null,
  now: Date = new Date()
): number | null {
  if (header === null) return null
  const value = header.trim()
  if (/^\d+$/.test(value)) return Number(value)
  const date = Date.parse(value)
  if (Number.isNaN(date)) return null
  return Math.max(0, Math.ceil((date - now.getTime()) / 1000))
}

/** A wait in words: "45 seconds", "3 minutes", "2 hours". */
function waitInWords(seconds: number): string {
  const plural = (n: number, unit: string) =>
    `${n} ${unit}${n === 1 ? '' : 's'}`
  if (seconds < 120) return plural(seconds, 'second')
  if (seconds < 7200) return plural(Math.ceil(seconds / 60), 'minute')
  return plural(Math.ceil(seconds / 3600), 'hour')
}

/**
 * The error of a 429. The service says which limit it applies by the fields
 * of its answer: `retryAfter` for the requests of a minute, `failures` and
 * `retryAt` for the failures of a day. Any other 429 comes from the provider
 * of the model, or from a proxy on the way.
 */
function retryLater(
  body: string,
  header: string | null,
  now: Date = new Date()
): AssistRetryLaterError {
  let answer: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(body)
    if (typeof parsed === 'object' && parsed !== null) {
      answer = parsed as Record<string, unknown>
    }
  } catch {
    // Not JSON: a 429 of a proxy or of the provider.
  }
  // The header first, then the fields of the body: `retryAfter` in seconds,
  // or `retryAt`, the instant when the requests are taken again.
  const seconds =
    retryAfterOf(header) ??
    (typeof answer.retryAfter === 'number' && answer.retryAfter >= 0
      ? Math.ceil(answer.retryAfter)
      : null) ??
    (typeof answer.retryAt === 'string'
      ? retryAfterOf(new Date(answer.retryAt).toUTCString(), now)
      : null)
  const wait = seconds === null ? 'later' : `in ${waitInWords(seconds)}`
  if (
    typeof answer.failures === 'number' &&
    typeof answer.retryAt === 'string'
  ) {
    return new AssistRetryLaterError(
      `the model gave no usable answer to ${answer.failures} requests today, the most that the assist service allows in a day. Nothing was sent to the model: ask again ${wait}`,
      'failures',
      seconds
    )
  }
  if (typeof answer.retryAfter === 'number') {
    return new AssistRetryLaterError(
      `the assist service takes fewer requests a minute. Nothing was sent to the model: ask again ${wait}`,
      'requests',
      seconds
    )
  }
  const said =
    typeof answer.error === 'string'
      ? answer.error
      : body.trim() === ''
        ? ''
        : body
  return new AssistRetryLaterError(
    `the provider of the model is saturated: ask again ${wait}${said === '' ? '' : ` (${oneLine(said.slice(0, QUOTED_BODY))})`}`,
    'provider',
    seconds
  )
}

/**
 * The address of the service without its final slashes. The token and the
 * texts of the decisions travel with each request: only a service on this
 * machine may be reached without TLS.
 */
function serviceUrl(address: string): string {
  const url = address.replace(/\/+$/, '')
  if (!/^https:\/\//.test(url) && !LOCAL_HTTP.test(url)) {
    throw new AssistServiceError(
      `the address of the assist service must start with https://, or http:// on localhost (${address})`
    )
  }
  return url
}

/**
 * The token of the service, checked before it goes into a header. fetch
 * refuses a header value with a line break, and quotes the whole value in
 * its error: a token pasted on two lines would then reach the output and a
 * comment of a pull request. The error here never quotes the token.
 */
function serviceToken(token: string): string {
  const value = token.trim()
  if (value === '') {
    throw new AssistServiceError(
      'the token of the assist service is empty: set COMPADR_ASSIST_TOKEN'
    )
  }
  if (!/^[\x21-\x7e]+$/.test(value)) {
    throw new AssistServiceError(
      'the token of the assist service holds a space, a line break or a character outside ASCII: set COMPADR_ASSIST_TOKEN again, on one line'
    )
  }
  return value
}

/**
 * The headers of a request to the hosted service. A route that needs the
 * repository never leaves without a valid one: the request is refused here,
 * and nothing is sent.
 */
function hostedHeaders(
  hosted: HostedTarget | undefined,
  needsRepository: boolean
): Record<string, string> {
  if (hosted === undefined) return {}
  const { repository } = hosted
  if (repository === undefined) {
    if (!needsRepository) return {}
    throw new AssistAccessError(
      'repository: the hosted service needs the repository as owner/name. Nothing was sent: add --repository owner/name',
      'repository',
      null
    )
  }
  if (!isRepositoryName(repository)) {
    throw new AssistAccessError(
      `repository: ${oneLine(repository.slice(0, 200))} is not a repository as owner/name. Nothing was sent`,
      'repository',
      null
    )
  }
  return { [REPOSITORY_HEADER]: repository }
}

/** Statuses of the refusals that concern the access of a person. */
const ACCESS_STATUSES = new Set([400, 401, 403])

/**
 * The error of a refusal of the hosted service, or null when the body is not
 * one. A refusal is JSON with a reason in `error` (or `reason`) and a text
 * for the person in `message`: the error gives both, and nothing else from
 * the body.
 */
function hostedRefusal(
  status: number,
  body: string
): AssistServiceError | null {
  let answer: unknown
  try {
    answer = JSON.parse(body)
  } catch {
    return null
  }
  if (typeof answer !== 'object' || answer === null) return null
  const fields = answer as Record<string, unknown>
  // The routes of the connection name the reason `reason`, the others `error`.
  const error = typeof fields.error === 'string' ? fields.error : fields.reason
  const { message } = fields
  if (typeof error !== 'string' || typeof message !== 'string') return null
  const reason = oneLine(error.slice(0, 100))
  const text = oneLine(message.slice(0, QUOTED_BODY)).trim()
  const said = `${reason}: ${text === '' ? `the hosted service answered ${status}` : text}`
  if (!ACCESS_STATUSES.has(status)) return new AssistServiceError(said, status)
  return new AssistAccessError(
    reason === 'token'
      ? `${said.replace(/\.+$/, '')}. Run compadr auth login`
      : said,
    reason,
    status
  )
}

/**
 * A client that posts each request to `<url>/v1/assist/<kind>` as JSON and
 * reads the suggestion against its schema. A suggestion of another kind than
 * the request is an error.
 */
export function httpAssistClient(
  options: HttpAssistClientOptions
): AssistClient {
  const url = serviceUrl(options.url)
  const send = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? 120_000
  const now = options.now ?? (() => new Date())
  return {
    async suggest(request) {
      const token = serviceToken(options.token)
      const extra = hostedHeaders(options.hosted, true)
      let response: Response
      try {
        response = await send(`${url}/v1/assist/${request.kind}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${token}`,
            ...extra,
          },
          body: JSON.stringify(request),
          // A redirect would carry the change and the decisions to another
          // address: the service answers at its own address or not at all.
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (error) {
        throw new AssistServiceError(
          `the assist service did not answer: ${oneLine((error as Error).message)}`
        )
      }
      let body: string
      try {
        // The time limit also covers the body: a service may send its
        // headers and then stop.
        body = await readBody(response)
      } catch (error) {
        throw new AssistServiceError(
          `the answer of the assist service could not be read: ${oneLine((error as Error).message)}`,
          response.status
        )
      }
      // Only the 402 of the cap names the credits used and the cap: a 402 of
      // a proxy or a gateway stays an error of the service.
      const cap = response.status === 402 ? capOf(body) : null
      if (cap !== null) {
        throw new AssistCapReachedError(
          `${cap.replace(/\.+$/, '')}. Nothing was sent to the model: an administrator may raise the cap`,
          402
        )
      }
      if (response.status === 429) {
        throw retryLater(body, response.headers.get('retry-after'), now())
      }
      if (!response.ok) {
        const refused =
          options.hosted === undefined
            ? null
            : hostedRefusal(response.status, body)
        if (refused !== null) throw refused
        throw new AssistServiceError(
          `the assist service answered ${response.status}: ${oneLine(body.slice(0, QUOTED_BODY))}`,
          response.status
        )
      }
      let json: unknown
      try {
        json = JSON.parse(body)
      } catch {
        throw new AssistServiceError(
          'the assist service answered with something other than JSON',
          response.status
        )
      }
      const parsed = AssistSuggestionSchema.safeParse(json)
      if (!parsed.success) {
        throw new AssistServiceError(
          `the suggestion of the assist service does not follow the contract: ${oneLine(parsed.error.issues[0]?.message ?? '')}`,
          response.status
        )
      }
      if (parsed.data.kind !== request.kind) {
        throw new AssistServiceError(
          `the assist service answered a ${parsed.data.kind} suggestion to a ${request.kind} request`,
          response.status
        )
      }
      // The texts of a suggestion reach a terminal, a file and a comment:
      // no control character comes with them. The walk follows the depth of
      // the schema, not the depth of the answer.
      return withoutControls(parsed.data) as AssistSuggestion
    },
  }
}

/** Tells what an assist request would cost, before anything is sent to a model. */
export interface AssistEstimateClient {
  /**
   * The estimate of a request, or null when the service gives no estimate.
   * It rejects when the service refuses the request or fails.
   */
  estimate(request: AssistRequest): Promise<AssistEstimate | null>
}

/**
 * A client of `POST <url>/v1/assist/<kind>/estimate`, with the address, the
 * token and the headers of the assist client. The service reads the request
 * and calls no model. A service without the route answers 404, which the
 * client gives as null: the caller then knows no cost.
 */
export function httpAssistEstimates(
  options: HttpAssistClientOptions
): AssistEstimateClient {
  const url = serviceUrl(options.url)
  const send = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? 30_000
  const now = options.now ?? (() => new Date())
  return {
    async estimate(request) {
      const token = serviceToken(options.token)
      const extra = hostedHeaders(options.hosted, true)
      let response: Response
      let body: string
      try {
        response = await send(`${url}/v1/assist/${request.kind}/estimate`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${token}`,
            ...extra,
          },
          body: JSON.stringify(request),
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        })
        body = await readBody(response)
      } catch (error) {
        throw new AssistServiceError(
          `the assist service did not answer: ${oneLine((error as Error).message)}`
        )
      }
      if (response.status === 404) return null
      if (response.status === 429) {
        throw retryLater(body, response.headers.get('retry-after'), now())
      }
      if (!response.ok) {
        const refused =
          options.hosted === undefined
            ? null
            : hostedRefusal(response.status, body)
        if (refused !== null) throw refused
        throw new AssistServiceError(
          `the assist service answered ${response.status} to the estimate: ${oneLine(body.slice(0, QUOTED_BODY))}`,
          response.status
        )
      }
      let json: unknown = null
      try {
        json = JSON.parse(body)
      } catch {
        // Read below as an answer outside the contract.
      }
      const parsed = AssistEstimateSchema.safeParse(json)
      if (!parsed.success) {
        throw new AssistServiceError(
          'the estimate that the assist service gives does not follow the contract',
          response.status
        )
      }
      // Only the fields of the contract are kept.
      const { kind, credits, replay, remaining, sufficient, maxCredits } =
        parsed.data
      return {
        kind: oneLine(kind),
        credits,
        replay,
        remaining,
        ...(sufficient === undefined ? {} : { sufficient }),
        ...(maxCredits === undefined ? {} : { maxCredits }),
      }
    },
  }
}

/** What the customer used of its AI credits during a month, in UTC. */
export interface AssistUsage {
  /** YYYY-MM. */
  month: string
  /** Credits included each month, from the license. */
  included: number
  /** The cap in force. */
  cap: number
  /**
   * Whether an administrator set the cap; otherwise it is the included volume,
   * and the credits of the packs where the service counts packs.
   */
  capSet: boolean
  used: number
  byKind: Record<string, number>
  byRepository: Record<string, number>
  /**
   * Whether the service records the outcomes of the suggestions of the
   * customer. Absent when the service records none.
   */
  outcomes?: boolean
  /**
   * Credits that the prepaid packs of the customer hold now. Absent when the
   * service counts no packs.
   */
  packBalance?: number
  /**
   * The credits of the month by GitHub login, the largest first, for the
   * administrators. The line with `login: null` holds the calls that named
   * no person. Absent when the service does not count by login.
   */
  byLogin?: { login: string | null; credits: number }[]
}

/** The use of the month and the cap of a customer, on the assist service. */
export interface AssistUsageClient {
  usage(): Promise<AssistUsage>
  /** Sets the cap; null removes the cap that an administrator set. */
  setCap(cap: number | null): Promise<AssistUsage>
  /**
   * Turns the outcome signal of the customer on or off. A client written
   * before the signal may leave it out.
   */
  setOutcomes?(on: boolean): Promise<AssistUsage>
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const isCounts = (value: unknown): value is Record<string, number> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(isCount)

/**
 * A GitHub login: letters, digits, hyphens and, for the managed users of an
 * enterprise (`name_shortcode`), underscores, 100 characters at most.
 */
const GITHUB_LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/

/**
 * The credits by login, without the entries outside the contract: a login
 * that is not a GitHub login or null, or a count that is not a count. An
 * answer without the list gives no field.
 */
function byLoginOf(value: unknown): Pick<AssistUsage, 'byLogin'> {
  if (!Array.isArray(value)) return {}
  const byLogin = (value as unknown[]).flatMap(entry => {
    const { login, credits } = (entry ?? {}) as Record<string, unknown>
    return (login === null ||
      (typeof login === 'string' && GITHUB_LOGIN.test(login))) &&
      isCount(credits)
      ? [{ login, credits }]
      : []
  })
  return { byLogin }
}

function usageOf(value: unknown): AssistUsage | null {
  const u = value as Partial<AssistUsage> | null
  return typeof u === 'object' &&
    u !== null &&
    typeof u.month === 'string' &&
    /^\d{4}-\d{2}$/.test(u.month) &&
    isCount(u.included) &&
    isCount(u.cap) &&
    typeof u.capSet === 'boolean' &&
    isCount(u.used) &&
    isCounts(u.byKind) &&
    isCounts(u.byRepository)
    ? {
        month: u.month,
        included: u.included,
        cap: u.cap,
        capSet: u.capSet,
        used: u.used,
        byKind: u.byKind,
        byRepository: u.byRepository,
        ...(typeof u.outcomes === 'boolean' ? { outcomes: u.outcomes } : {}),
        ...(isCount(u.packBalance) ? { packBalance: u.packBalance } : {}),
        ...byLoginOf(u.byLogin),
      }
    : null
}

/**
 * A client of `GET /v1/usage` and `PUT /v1/usage/cap`, with the token of the
 * customer. The same rules as the assist client hold for the address.
 */
export function httpAssistUsage(
  options: HttpAssistClientOptions
): AssistUsageClient {
  const url = serviceUrl(options.url)
  const send = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? 30_000
  async function call(path: string, init: RequestInit): Promise<AssistUsage> {
    const token = serviceToken(options.token)
    const extra = hostedHeaders(options.hosted, false)
    let response: Response
    let body: string
    try {
      response = await send(`${url}${path}`, {
        ...init,
        redirect: 'error',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          ...(init.body === undefined
            ? {}
            : { 'content-type': 'application/json' }),
          ...extra,
        },
        signal: AbortSignal.timeout(timeoutMs),
      })
      body = await readBody(response)
    } catch (error) {
      throw new AssistServiceError(
        `the assist service did not answer: ${oneLine((error as Error).message)}`
      )
    }
    let json: unknown = null
    try {
      json = JSON.parse(body)
    } catch {
      // Read below as an answer outside the contract.
    }
    if (!response.ok) {
      const refused =
        options.hosted === undefined
          ? null
          : hostedRefusal(response.status, body)
      if (refused !== null) throw refused
      const reason = (json as { error?: unknown } | null)?.error
      throw new AssistServiceError(
        `the assist service answered ${response.status}: ${oneLine(typeof reason === 'string' ? reason.slice(0, QUOTED_BODY) : body.slice(0, QUOTED_BODY))}`,
        response.status
      )
    }
    const usage = usageOf(json)
    if (usage === null) {
      throw new AssistServiceError(
        'the use of the month that the assist service gives does not follow the contract',
        response.status
      )
    }
    return usage
  }
  return {
    usage: () => call('/v1/usage', { method: 'GET' }),
    setCap: cap =>
      call('/v1/usage/cap', { method: 'PUT', body: JSON.stringify({ cap }) }),
    setOutcomes: on =>
      call('/v1/usage/outcomes', {
        method: 'PUT',
        body: JSON.stringify({ outcomes: on }),
      }),
  }
}

/**
 * What a person did with a suggestion: `shown` (a person saw it),
 * `followed` (a person kept it, such as a draft published) or `dismissed`
 * (a person set it aside, such as a draft discarded). The outcome names the
 * suggestion by the hash of its request, and holds none of its text.
 */
export interface SuggestionOutcome {
  /** The hash that the suggestion carries in its provenance. */
  inputHash: string
  kind: AssistRequest['kind']
  /** Empty for the whole suggestion, or a name and a position such as `finding:2`. */
  item?: string
  outcome: 'shown' | 'followed' | 'dismissed'
}

/** Sends the outcomes of the suggestions to the assist service. */
export interface AssistOutcomeClient {
  /**
   * Sends one outcome. It resolves when the service recorded it, when the
   * administrator turned the signal off, and when the service records no
   * outcome; it rejects when the service fails.
   */
  report(outcome: SuggestionOutcome): Promise<void>
}

/**
 * A client of `POST /v1/outcome`, with the token of the customer. The same
 * rules as the assist client hold for the address. A service that records
 * no outcome answers 404, which the client takes as nothing to do.
 */
export function httpAssistOutcomes(
  options: HttpAssistClientOptions
): AssistOutcomeClient {
  const url = serviceUrl(options.url)
  const send = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? 10_000
  return {
    async report(outcome) {
      const token = serviceToken(options.token)
      const extra = hostedHeaders(options.hosted, true)
      let response: Response
      let body: string
      try {
        response = await send(`${url}/v1/outcome`, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${token}`,
            ...extra,
          },
          body: JSON.stringify({ item: '', ...outcome }),
          signal: AbortSignal.timeout(timeoutMs),
        })
        body = await readBody(response)
      } catch (error) {
        throw new AssistServiceError(
          `the assist service did not answer: ${oneLine((error as Error).message)}`
        )
      }
      if (response.ok || response.status === 404) return
      const refused =
        options.hosted === undefined
          ? null
          : hostedRefusal(response.status, body)
      if (refused !== null) throw refused
      throw new AssistServiceError(
        `the assist service answered ${response.status} to an outcome`,
        response.status
      )
    },
  }
}
