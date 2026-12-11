// The routes of src/assist.ts: the versions in plain language of the
// decisions, and the records that the assist service drafts from a branch.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { ProposeCommandError } from '@compadr/cli/drafts'
import {
  ASSIST_API,
  ESTIMATE_API,
  ESTIMATED_KINDS,
  KEPT_DRAFTS_API,
  type AssistEstimate,
  type EstimatedKind,
} from '../../src/assist.ts'
import { PlainExcludedError, PlainRequestError } from '../plain.ts'
import {
  DraftDecisionExcludedError,
  DraftDecisionExistsError,
  DraftDecisionRequestError,
} from '../draft-decision.ts'
import type { DraftActor } from '../drafts.ts'
import { sameOrigin } from '../guards.ts'
import { refusalOf } from '../refusal.ts'
import { readBody, refused, TooLargeError } from './drafts.ts'
import type { ConsoleReports, ConsoleRoute } from './route.ts'

/**
 * Answers for a call that the service did not serve. A failure is a 502. A
 * refusal of the service keeps its own status and says its kind, so that
 * the page tells one from the other: the server is not at fault, and
 * nothing is logged.
 */
function sendFailure(
  error: unknown,
  response: ServerResponse,
  send: (status: number, body: unknown) => void,
  warn: (message: string) => void
): void {
  const message = (error as Error).message
  const refusal = refusalOf(error)
  if (refusal === undefined) {
    warn(message)
    send(502, { error: message })
    return
  }
  const { status, ...fields } = refusal
  if (fields.retryAfter !== undefined) {
    response.setHeader('retry-after', String(fields.retryAfter))
  }
  send(status, { error: message, ...fields })
}

/** Answers the routes of src/assist.ts. */
async function serveAssist(
  reports: ConsoleReports,
  path: string,
  request: IncomingMessage,
  response: ServerResponse,
  warn: (message: string) => void,
  actor: DraftActor | undefined
): Promise<void> {
  const send = (status: number, body: unknown) => {
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.setHeader('cache-control', 'no-store')
    response.end(JSON.stringify(body))
  }
  const { plain, draftDecision } = reports
  if (plain === undefined && draftDecision === undefined) {
    send(404, { error: 'The console does not ask the assist service' })
    return
  }
  if (path === ASSIST_API) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('allow', 'GET, HEAD')
      send(405, { error: 'Method not allowed' })
    } else {
      send(200, {
        plain: plain !== undefined,
        draft: draftDecision !== undefined,
        // Whether the estimate route answers for one kind at least.
        estimates:
          plain?.estimate !== undefined ||
          draftDecision?.estimate !== undefined,
      })
    }
    return
  }
  if (path.startsWith(`${ESTIMATE_API}/`)) {
    await serveEstimate(
      reports,
      path.slice(ESTIMATE_API.length + 1),
      request,
      response,
      send,
      warn
    )
    return
  }
  if (path === KEPT_DRAFTS_API) {
    await serveKeptDrafts(draftDecision, request, response, send, warn)
    return
  }
  const drafting = /^\/([^/]+)\/draft$/.exec(path.slice(ASSIST_API.length))
  if (drafting !== null) {
    await serveDraftDecision(
      draftDecision,
      drafting[1]!,
      request,
      response,
      send,
      warn,
      actor
    )
    return
  }
  const match = /^\/([^/]+)\/plain\/(\d{1,4})$/.exec(
    path.slice(ASSIST_API.length)
  )
  if (match === null || plain === undefined) {
    send(404, { error: 'Not found' })
    return
  }
  let id: string
  try {
    id = decodeURIComponent(match[1]!)
  } catch {
    send(404, { error: 'Not found' })
    return
  }
  const decision = Number(match[2])
  const asks = request.method === 'POST'
  if (!asks && request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('allow', 'GET, HEAD, POST')
    send(405, { error: 'Method not allowed' })
    return
  }
  // A new version costs: only a page of the console asks for one.
  if (asks && !sameOrigin(request)) {
    send(403, { error: 'The request does not come from the console' })
    return
  }
  try {
    const version = asks
      ? await plain.read(id, decision)
      : await plain.cached(id, decision)
    if (version === undefined) {
      send(404, {
        error: asks
          ? `No report ${id} of a repository`
          : 'No version kept for this decision',
      })
    } else send(200, version)
  } catch (error) {
    const message = (error as Error).message
    if (error instanceof PlainExcludedError) {
      // The page shows no button for a record that never leaves.
      send(403, { error: message, excluded: true })
    } else if (error instanceof PlainRequestError) {
      send(400, { error: message })
    } else sendFailure(error, response, send, warn)
  }
}

/**
 * Answers what a call of kind `plain` or `draft` would cost. The console
 * builds the request as the call would, then asks the estimator that the
 * server in front of it gives. Nothing goes to the assist service.
 */
async function serveEstimate(
  reports: ConsoleReports,
  kind: string,
  request: IncomingMessage,
  response: ServerResponse,
  send: (status: number, body: unknown) => void,
  warn: (message: string) => void
): Promise<void> {
  const known = (ESTIMATED_KINDS as readonly string[]).includes(kind)
    ? (kind as EstimatedKind)
    : undefined
  const estimate =
    known === 'plain'
      ? reports.plain?.estimate
      : known === 'draft'
        ? reports.draftDecision?.estimate
        : undefined
  if (estimate === undefined) {
    send(404, { error: 'The console gives no estimate for this kind' })
    return
  }
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST')
    send(405, { error: 'Method not allowed' })
    return
  }
  if (!sameOrigin(request)) {
    send(403, { error: 'The request does not come from the console' })
    return
  }
  let body: unknown
  try {
    body = await readBody(request)
  } catch (error) {
    send(error instanceof TooLargeError ? 413 : 400, {
      error: (error as Error).message,
    })
    return
  }
  const fields =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>)
      : {}
  const report = fields.report
  const decision = fields.decision
  if (typeof report !== 'string' || report === '') {
    send(400, { error: 'report must name a report' })
    return
  }
  if (
    kind === 'plain' &&
    !(
      typeof decision === 'number' &&
      Number.isInteger(decision) &&
      decision > 0
    )
  ) {
    send(400, { error: 'decision must be the number of a decision' })
    return
  }
  let estimated: AssistEstimate | undefined
  try {
    // The estimate of a draft takes the report only.
    estimated = await estimate(report, decision as number)
  } catch (error) {
    const message = (error as Error).message
    if (
      error instanceof PlainExcludedError ||
      error instanceof DraftDecisionExcludedError
    ) {
      send(403, { error: message, excluded: true })
    } else if (error instanceof DraftDecisionExistsError) {
      send(409, { error: message })
    } else if (
      error instanceof PlainRequestError ||
      error instanceof DraftDecisionRequestError
    ) {
      send(400, { error: message })
    } else {
      // The dialog says that the cost cannot be read, and still offers the
      // call.
      warn(message)
      send(503, { error: 'The estimate cannot be read' })
    }
    return
  }
  if (estimated === undefined) {
    send(404, {
      error:
        kind === 'plain'
          ? `No report ${report} of a repository`
          : `No branch ahead of the reference for the report ${report}`,
    })
  } else send(200, estimated)
}

/** Answers what is kept for every branch of a repository, at once. */
async function serveKeptDrafts(
  drafting: ConsoleReports['draftDecision'],
  request: IncomingMessage,
  response: ServerResponse,
  send: (status: number, body: unknown) => void,
  warn: (message: string) => void
): Promise<void> {
  if (drafting?.keptAll === undefined) {
    send(404, { error: 'The console does not draft decisions' })
    return
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('allow', 'GET, HEAD')
    send(405, { error: 'Method not allowed' })
    return
  }
  const id = new URL(request.url ?? '/', 'http://localhost').searchParams.get(
    'report'
  )
  if (id === null || id === '') {
    send(400, { error: 'The query names no report' })
    return
  }
  try {
    const branches = await drafting.keptAll(id)
    if (branches === undefined) {
      send(404, { error: `No report ${id} of a repository` })
    } else send(200, { branches })
  } catch (error) {
    const message = (error as Error).message
    warn(message)
    send(502, { error: message })
  }
}

/** Answers the draft of a decision from the change of a branch. */
async function serveDraftDecision(
  drafting: ConsoleReports['draftDecision'],
  encodedId: string,
  request: IncomingMessage,
  response: ServerResponse,
  send: (status: number, body: unknown) => void,
  warn: (message: string) => void,
  actor: DraftActor | undefined
): Promise<void> {
  let id: string
  try {
    id = decodeURIComponent(encodedId)
  } catch {
    send(404, { error: 'Not found' })
    return
  }
  if (drafting === undefined) {
    send(404, { error: 'The console does not draft decisions' })
    return
  }
  const asks = request.method === 'POST'
  if (!asks && request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('allow', 'GET, HEAD, POST')
    send(405, { error: 'Method not allowed' })
    return
  }
  // A new draft costs: only a page of the console asks for one.
  if (asks && !sameOrigin(request)) {
    send(403, { error: 'The request does not come from the console' })
    return
  }
  try {
    const outcome = asks
      ? await drafting.draft(id, actor)
      : await drafting.cached(id)
    if (outcome === undefined) {
      send(404, {
        error: asks
          ? `No branch ahead of the reference for the report ${id}`
          : 'No draft kept for this change',
      })
    } else send(200, outcome)
  } catch (error) {
    const message = (error as Error).message
    if (error instanceof DraftDecisionExcludedError) {
      // The page shows no button for a change that never leaves.
      send(403, { error: message, excluded: true })
    } else if (error instanceof DraftDecisionExistsError) {
      // Nor for a branch whose draft waits for review.
      send(409, { error: message })
    } else if (
      error instanceof DraftDecisionRequestError ||
      error instanceof ProposeCommandError ||
      refused(error)
    ) {
      send(400, { error: message })
    } else sendFailure(error, response, send, warn)
  }
}

export const assistRoute: ConsoleRoute = {
  path: ASSIST_API,
  handle: ({ reports, path, request, response, warn, actor }) =>
    serveAssist(reports, path, request, response, warn, actor()),
}
