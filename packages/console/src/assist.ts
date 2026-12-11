// The versions in plain language that the console server asks the assist
// service for, when it was started with COMPADR_ASSIST_URL and
// COMPADR_ASSIST_TOKEN:
//
// - `GET /api/assist` answers 200 when the server can ask the service;
// - `GET /api/assist/:id/plain/:n` gives the version already kept for
//   decision n of report `:id`, as the record is now, or 404, or 403 when
//   `assist.exclude` of compadr.yml keeps the record in the repository;
// - `POST /api/assist/:id/plain/:n` gives that version, and asks the service
//   for a new one when none is kept. The button gives the cost of a new
//   version;
// - `GET /api/assist/:id/draft` gives the outcome already kept for the change
//   of branch report `:id` at its commit, or 404, or 403 when
//   `assist.exclude` keeps every file of the change in the repository, or
//   409 when the draft of the branch holds a record for an earlier commit;
// - `POST /api/assist/:id/draft` gives that outcome, and otherwise sends the
//   change to the service, which suggests a record. The suggested record goes
//   into a new local draft that starts at the tip of the branch. A dialog
//   gives the cost of a suggested record before the call.
// - `GET /api/assist/drafts?report=:id` gives what `GET /api/assist/:id/draft`
//   gives, for every branch of repository report `:id` that changes the code
//   without proposing a record, in one answer. It reads no report of a
//   branch. A server older than this route answers 404, and the page then
//   asks once per branch.
//
// - `POST /api/assist/estimate/:kind` gives what a call of kind `plain` or
//   `draft` would cost, without calling the service, when the server in
//   front of the console can tell. The body names the report, and the
//   decision for `plain`: `{ "report": "<id>", "decision": n }` or
//   `{ "report": "<id>" }`. The answer is an `AssistEstimate`. A server
//   that cannot tell answers 404, and the page shows no cost.
//
// `GET /api/assist` says which of the two the server offers. A server
// without the service answers 404 on every route, and the pages show no
// button.
import {
  AssistSuggestionSchema,
  type AssistRequest,
  type PlainSuggestion,
} from '@compadr/format'
import { csrfHeaders } from './csrf.ts'
import { count } from './format.ts'

export const ASSIST_API = '/api/assist'
export const KEPT_DRAFTS_API = `${ASSIST_API}/drafts`
export const ESTIMATE_API = `${ASSIST_API}/estimate`

/** The kinds of calls that a page can ask an estimate for. */
export const ESTIMATED_KINDS = ['plain', 'draft'] as const
export type EstimatedKind = (typeof ESTIMATED_KINDS)[number]

/**
 * What a call would cost, as the server in front of the console tells it.
 * The console shows these values; it never computes nor compares them.
 */
export interface AssistEstimate {
  kind: string
  /** The credits that the call would cost, a whole number of zero or more. */
  credits: number
  /** Whether the answer would come from a result already kept. */
  replay: boolean
  /** The credits left for the month, or null without a cap. */
  remaining: number | null
  /**
   * Whether the credits left cover the call, as the server tells it. A
   * server that does not tell leaves the field out, and the page then
   * holds nothing back: the service decides when the call arrives.
   */
  sufficient?: boolean
}

/**
 * What the server answers to a person who is about to confirm a call:
 * - `known`: the cost, as the server tells it;
 * - `none`: this server gives no cost;
 * - `unavailable`: the cost cannot be read now;
 * - `excluded`: nothing of the call would leave the repository;
 * - `waiting`: something is in the way of the call, such as a draft that
 *   waits for review.
 * The last two carry the message of the server, and the call is not
 * offered.
 */
export type EstimateAnswer =
  | { state: 'known'; estimate: AssistEstimate }
  | { state: 'none' }
  | { state: 'unavailable' }
  | { state: 'excluded'; message: string }
  | { state: 'waiting'; message: string }

/**
 * Tells what the request that the console built would cost. The server in
 * front of the console gives it; `compadr-console` has none.
 */
export type AssistEstimator = (
  request: AssistRequest
) => Promise<AssistEstimate>

/** What the server offers, as `GET /api/assist` says it. */
export interface AssistAvailability {
  plain: boolean
  /** Whether the server drafts a record from the change of a branch. */
  draft: boolean
  /**
   * Whether the server gives the cost of a call. Absent from the answer of
   * an older server: the estimate route then tells, by a 404.
   */
  estimates?: boolean
}

/**
 * Why the service refused a call that the server sent it:
 * - `cap`: the credits of the month are used;
 * - `rate`: more requests in a minute than the service takes;
 * - `failures`: the service refuses new requests until the next day;
 * - `provider`: the provider of the model is saturated.
 */
export const ASSIST_REFUSALS = ['cap', 'rate', 'failures', 'provider'] as const
export type AssistRefusal = (typeof ASSIST_REFUSALS)[number]

/**
 * The service refused the call, and the server relayed its answer: nothing
 * is broken. The message is the one of the service.
 */
export class AssistRefusedError extends Error {
  readonly refusal: AssistRefusal
  /** Seconds to wait before a new request, when the service gives them. */
  readonly retryAfter: number | null

  constructor(
    message: string,
    refusal: AssistRefusal,
    retryAfter: number | null
  ) {
    super(message)
    this.name = 'AssistRefusedError'
    this.refusal = refusal
    this.retryAfter = retryAfter
  }
}

/** The record that the service drafted from the change of a branch. */
export interface DraftDecisionOutcome {
  model: string
  promptVersion: string
  /**
   * The hash of the request, which the suggestion carries: it names the
   * suggestion in an outcome. Absent from an outcome kept before.
   */
  inputHash?: string
  /** Whether the draft was published through the drafts of the server. */
  followed?: boolean
  /** When the service answered. */
  createdAt: string
  /** The commit of the branch that the change ends at. */
  commit: string
  /** The files of the change that stayed in the repository. */
  excluded: string[]
  /** What the guard says of the answer of the service. */
  problems: {
    level: 'error' | 'notice'
    code: string
    item: string
    message: string
  }[]
  result:
    | {
        kind: 'drafted'
        /** Name of the local draft that holds the record. */
        draft: string
        /** Report of the draft, on the report routes. */
        reportId: string | null
        number: number
        path: string
        title: string
        /** What a person checks in the record before publishing it. */
        notes: string[]
      }
    | {
        kind: 'not-needed'
        /** Why the change needs no new record, as the service says. */
        reason: string
      }
}

/**
 * What `GET /api/assist/drafts` gives for one branch: the outcome kept,
 * nothing kept, a change whose files never leave, a draft that waits for
 * review, or the error of its read.
 */
export type KeptDraft = { reportId: string } & (
  | { state: 'kept'; outcome: DraftDecisionOutcome }
  | { state: 'none' }
  | { state: 'excluded' }
  | { state: 'waiting'; reason: string }
  | { state: 'error'; error: string }
)

/** What the page shows for a branch before a person asks for a draft. */
export type KeptOutcome =
  DraftDecisionOutcome | null | 'excluded' | { waiting: string }

/** The value that `cached` gives for a state of the list. */
export function keptOutcome(kept: KeptDraft): KeptOutcome {
  switch (kept.state) {
    case 'kept':
      return kept.outcome
    case 'none':
      return null
    case 'excluded':
      return 'excluded'
    case 'waiting':
      return { waiting: kept.reason }
    case 'error':
      throw new Error(kept.error)
  }
}

export interface DraftDecisionSource {
  /** Whether the server drafts records from the change of a branch. */
  available(): Promise<boolean>
  /**
   * The outcome kept for a branch report, null without one, `excluded` when
   * every file of the change stays in the repository, or `waiting` with the
   * reason when the draft of the branch waits for review.
   */
  cached(reportId: string): Promise<KeptOutcome>
  /**
   * What `cached` gives for every branch of repository report
   * `baseReportId`, in one read, by branch report. Null when the server
   * does not offer the list: the page then asks `cached` for each branch.
   */
  keptAll?(baseReportId: string): Promise<Map<string, KeptDraft> | null>
  /** The outcome kept, or a new suggested record, which costs. */
  draft(reportId: string): Promise<DraftDecisionOutcome>
  /**
   * What a draft would cost, read when a person asks for one and before
   * the call. A source without it gives no cost.
   */
  quote?: (reportId: string) => Promise<EstimateAnswer>
}

export interface PlainSource {
  /** Whether the server can ask the service. */
  available(): Promise<boolean>
  /**
   * The version kept for a decision, null without one, or `excluded` for a
   * record that never leaves the repository.
   */
  cached(
    reportId: string,
    decision: number
  ): Promise<PlainSuggestion | null | 'excluded'>
  /** The version kept, or a new one. */
  read(reportId: string, decision: number): Promise<PlainSuggestion>
  /**
   * What a new version would cost, or null when the server cannot tell. A
   * source without it shows no cost.
   */
  estimate?: (
    reportId: string,
    decision: number
  ) => Promise<AssistEstimate | null>
}

function isEstimate(value: unknown): value is AssistEstimate {
  if (typeof value !== 'object' || value === null) return false
  const estimate = value as Record<string, unknown>
  return (
    typeof estimate.kind === 'string' &&
    typeof estimate.credits === 'number' &&
    Number.isInteger(estimate.credits) &&
    estimate.credits >= 0 &&
    typeof estimate.replay === 'boolean' &&
    (estimate.remaining === null ||
      (typeof estimate.remaining === 'number' &&
        Number.isInteger(estimate.remaining))) &&
    (estimate.sufficient === undefined ||
      typeof estimate.sufficient === 'boolean')
  )
}

/**
 * What a call of `kind` would cost, as the server tells it. Null when the
 * server cannot tell, or when its answer is not an estimate: the page then
 * shows no cost, and keeps its button.
 */
export async function fetchEstimate(
  kind: EstimatedKind,
  body: { report: string; decision?: number },
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): Promise<AssistEstimate | null> {
  const response = await fetch(`${ESTIMATE_API}/${kind}`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...csrfHeaders(),
    },
    body: JSON.stringify(body),
  }).catch(() => null)
  if (response?.ok !== true) return null
  const value: unknown = await response.json().catch(() => null)
  return isEstimate(value) ? value : null
}

/**
 * The answer of the server about the cost of a call of `kind`, for a
 * person who is about to confirm it. A server that says it gives no cost
 * is not asked for one.
 */
export async function fetchEstimateAnswer(
  kind: EstimatedKind,
  body: { report: string; decision?: number },
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): Promise<EstimateAnswer> {
  const { estimates } = await assistAvailability(fetch)
  if (estimates === false) return { state: 'none' }
  const url = `${ESTIMATE_API}/${kind}`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...csrfHeaders(),
    },
    body: JSON.stringify(body),
  }).catch(() => null)
  if (response === null) return { state: 'unavailable' }
  if (response.status === 403 || response.status === 409) {
    const answer = (await response.json().catch(() => ({}))) as {
      error?: unknown
      excluded?: unknown
    }
    const message =
      typeof answer.error === 'string'
        ? answer.error
        : `${url} answered ${response.status}`
    if (response.status === 409) return { state: 'waiting', message }
    // Another 403 refuses the request itself, not the call.
    return answer.excluded === true
      ? { state: 'excluded', message }
      : { state: 'unavailable' }
  }
  // A server older than `estimates` has no estimate route when it gives no
  // cost. One that says it gives costs answers 404 for a report that it
  // cannot read.
  if (response.status === 404 && estimates === undefined) {
    return { state: 'none' }
  }
  if (!response.ok) return { state: 'unavailable' }
  const value: unknown = await response.json().catch(() => null)
  return isEstimate(value)
    ? { state: 'known', estimate: value }
    : { state: 'unavailable' }
}

/** The cost that a button shows, from the values of the server only. */
export function estimateCost(estimate: AssistEstimate): string {
  return estimate.replay ? 'already kept' : count(estimate.credits, 'credit')
}

/** The credits left, as the server tells them, or nothing without a cap. */
export function estimateRemaining(estimate: AssistEstimate): string | null {
  return estimate.remaining === null
    ? null
    : `${count(estimate.remaining, 'credit')} left`
}

function plainOf(value: unknown, url: string): PlainSuggestion {
  const suggestion = AssistSuggestionSchema.parse(value)
  if (suggestion.kind !== 'plain') {
    throw new Error(`${url} holds no plain suggestion`)
  }
  return suggestion
}

async function failure(response: Response, url: string): Promise<Error> {
  const body = await response
    .json()
    .then(value =>
      typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : {}
    )
    .catch((): Record<string, unknown> => ({}))
  const message =
    typeof body.error === 'string'
      ? body.error
      : `${url} answered ${response.status}`
  const refusal = ASSIST_REFUSALS.find(known => known === body.refusal)
  if (refusal === undefined) return new Error(message)
  const retryAfter = body.retryAfter
  return new AssistRefusedError(
    message,
    refusal,
    typeof retryAfter === 'number' && retryAfter >= 0 ? retryAfter : null
  )
}

/** What the server offers, or nothing when it does not ask the service. */
export async function assistAvailability(
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): Promise<AssistAvailability> {
  const response = await fetch(ASSIST_API, {
    headers: { accept: 'application/json' },
  }).catch(() => null)
  if (response?.ok !== true) return { plain: false, draft: false }
  const body = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >
  // A server older than the drafting of decisions answers { plain: true }.
  return {
    plain: body.plain !== false,
    draft: body.draft === true,
    ...(typeof body.estimates === 'boolean' && { estimates: body.estimates }),
  }
}

export function httpDraftDecisionSource(
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): DraftDecisionSource {
  const route = (id: string) => `${ASSIST_API}/${encodeURIComponent(id)}/draft`
  return {
    async available() {
      return (await assistAvailability(fetch)).draft
    },
    async cached(id) {
      const url = route(id)
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
      })
      if (response.status === 404) return null
      if (response.status === 403) return 'excluded'
      if (response.status === 409) {
        return { waiting: (await failure(response, url)).message }
      }
      if (!response.ok) throw await failure(response, url)
      return (await response.json()) as DraftDecisionOutcome
    },
    async keptAll(baseReportId) {
      const url = `${KEPT_DRAFTS_API}?report=${encodeURIComponent(baseReportId)}`
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
      })
      // A server older than the list.
      if (response.status === 404) return null
      if (!response.ok) throw await failure(response, url)
      const { branches } = (await response.json()) as { branches: KeptDraft[] }
      return new Map(branches.map(kept => [kept.reportId, kept]))
    },
    async draft(id) {
      const url = route(id)
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...csrfHeaders(),
        },
        body: '{}',
      })
      if (!response.ok) throw await failure(response, url)
      return (await response.json()) as DraftDecisionOutcome
    },
    quote: id => fetchEstimateAnswer('draft', { report: id }, fetch),
  }
}

export function httpPlainSource(
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): PlainSource {
  const route = (id: string, decision: number) =>
    `${ASSIST_API}/${encodeURIComponent(id)}/plain/${decision}`
  return {
    async available() {
      return (await assistAvailability(fetch)).plain
    },
    async cached(id, decision) {
      const url = route(id, decision)
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
      })
      if (response.status === 404) return null
      if (response.status === 403) return 'excluded'
      if (!response.ok) throw await failure(response, url)
      return plainOf(await response.json(), url)
    },
    async read(id, decision) {
      const url = route(id, decision)
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...csrfHeaders(),
        },
        body: '{}',
      })
      if (!response.ok) throw await failure(response, url)
      return plainOf(await response.json(), url)
    },
    estimate: (id, decision) =>
      fetchEstimate('plain', { report: id, decision }, fetch),
  }
}

/**
 * The same source, calling `after` once each request to the service ends,
 * answered or not: the page then reads the credits again.
 */
export function plainCalling(
  source: PlainSource,
  after: () => void
): PlainSource {
  return {
    available: () => source.available(),
    cached: (id, decision) => source.cached(id, decision),
    read: (id, decision) => source.read(id, decision).finally(after),
    ...(source.estimate === undefined ? {} : { estimate: source.estimate }),
  }
}

/** `plainCalling` for the drafting of records. */
export function draftingCalling(
  source: DraftDecisionSource,
  after: () => void
): DraftDecisionSource {
  return {
    available: () => source.available(),
    cached: id => source.cached(id),
    draft: id => source.draft(id).finally(after),
    ...(source.keptAll === undefined
      ? {}
      : { keptAll: (id: string) => source.keptAll!(id) }),
    ...(source.quote === undefined ? {} : { quote: source.quote }),
  }
}
