// The routes of src/drafts.ts: the state of a draft, and the corrections
// that the pages add to it.
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  AcceptCommandError,
  AnchorCommandError,
  CheckedCommandError,
  DraftError,
  FeatureCommandError,
  InitCommandError,
  RulesCommandError,
} from '@compadr/cli/drafts'
import { AnchorEditError, FrontmatterEditError } from '@compadr/format'
import { FAULT } from '../../dev/reports-api.ts'
import {
  DRAFT_ACTIONS,
  DRAFTS_API,
  type AcceptDecisionRequest,
  type DraftActionName,
  type DraftActionRequests,
  type DraftState,
  type InitDraftRequest,
} from '../../src/drafts.ts'
import {
  DraftRequestError,
  type ConsoleDrafts,
  type DraftActor,
} from '../drafts.ts'
import { sameOrigin } from '../guards.ts'
import type { ConsoleRoute } from './route.ts'

/** Largest body of a request to the drafts. */
const MAX_BODY = 64 * 1024

/** A body larger than MAX_BODY: the answer is 413. */
export class TooLargeError extends DraftRequestError {}

export function readBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    request.on('data', (chunk: Buffer) => {
      if (tooLarge) return
      size += chunk.length
      if (size > MAX_BODY) {
        // The rest of the body is read and dropped, so that the answer
        // reaches the client before the connection closes.
        tooLarge = true
        chunks.length = 0
        fail(new TooLargeError('the request is too large'))
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (tooLarge) return
      try {
        done(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        fail(new DraftRequestError('the request is not JSON'))
      }
    })
    request.on('error', fail)
  })
}

type ErrorClass = abstract new (...args: never[]) => Error

/** How the server runs an action of DRAFT_ACTIONS. */
interface DraftActionHandler<A extends DraftActionName> {
  /** The request of the action, from the body of the HTTP request. */
  read(body: Record<string, unknown>): DraftActionRequests[A]
  run(
    drafts: ConsoleDrafts,
    reportId: string,
    request: DraftActionRequests[A],
    actor: DraftActor | undefined
  ): Promise<DraftState>
  /** The errors of a correction that the action cannot make: 400. */
  refusals: readonly ErrorClass[]
}

const HANDLERS: { [A in DraftActionName]: DraftActionHandler<A> } = {
  checks: {
    read: body => ({
      references: body.references as string[],
      by: typeof body.by === 'string' ? body.by : undefined,
      draft: body.draft as string | undefined,
    }),
    run: (drafts, id, request, actor) => drafts.check(id, request, actor),
    refusals: [CheckedCommandError],
  },
  anchors: {
    read: body => ({
      references: body.references as string[],
      withLines: body.withLines === true,
      draft: body.draft as string | undefined,
    }),
    run: (drafts, id, request, actor) => drafts.anchor(id, request, actor),
    refusals: [AnchorCommandError, AnchorEditError],
  },
  accepts: {
    read: body => ({
      decision: body.decision as number,
      draft: body.draft as string | undefined,
      recommendation:
        body.recommendation as AcceptDecisionRequest['recommendation'],
    }),
    run: (drafts, id, request, actor) => drafts.accept(id, request, actor),
    refusals: [AcceptCommandError, FrontmatterEditError],
  },
  rules: {
    read: body => ({
      feature: body.feature as string,
      draft: body.draft as string | undefined,
    }),
    run: (drafts, id, request, actor) =>
      drafts.validateRules(id, request, actor),
    refusals: [RulesCommandError],
  },
  features: {
    read: body => ({
      feature: body.feature as string,
      label: body.label as string,
      description: body.description as string,
      paths: body.paths as string[],
      main: (body.main ?? null) as number | null,
      draft: body.draft as string | undefined,
    }),
    run: (drafts, id, request, actor) => drafts.feature(id, request, actor),
    refusals: [FeatureCommandError],
  },
  init: {
    read: body => ({
      kind: body.kind as InitDraftRequest['kind'],
      // The drafts check the start field by field.
      start: body.start as InitDraftRequest['start'],
      draft: body.draft as string | undefined,
    }),
    run: (drafts, id, request, actor) => drafts.init(id, request, actor),
    refusals: [InitCommandError],
  },
}

const ACTION_NAMES = Object.keys(DRAFT_ACTIONS) as DraftActionName[]

function isAction(name: string | undefined): name is DraftActionName {
  return ACTION_NAMES.includes(name as DraftActionName)
}

/** Runs an action with the request read from the body. */
function runAction<A extends DraftActionName>(
  action: A,
  drafts: ConsoleDrafts,
  reportId: string,
  body: Record<string, unknown>,
  actor: DraftActor | undefined
): Promise<DraftState> {
  const handler: DraftActionHandler<A> = HANDLERS[action]
  return handler.run(drafts, reportId, handler.read(body), actor)
}

// The path of a draft, then the route of an action, if any.
const DRAFT_PATH = new RegExp(`^/([^/]+)(?:/(${ACTION_NAMES.join('|')}))?$`)

const REFUSALS: readonly ErrorClass[] = [
  DraftRequestError,
  DraftError,
  ...ACTION_NAMES.flatMap(name => HANDLERS[name].refusals),
]

/** Errors of a request that the draft cannot take, as opposed to a fault. */
export function refused(error: unknown): boolean {
  return REFUSALS.some(refusal => error instanceof refusal)
}

/** Answers the routes of src/drafts.ts. */
async function serveDrafts(
  drafts: ConsoleDrafts | null,
  path: string,
  search: URLSearchParams,
  request: IncomingMessage,
  response: ServerResponse,
  warn: (message: string) => void,
  actor: DraftActor | undefined
): Promise<void> {
  response.setHeader('content-type', 'application/json')
  const send = (status: number, body: unknown) => {
    response.statusCode = status
    response.end(JSON.stringify(body))
  }
  const match = DRAFT_PATH.exec(path.slice(DRAFTS_API.length))
  if (drafts === null || match === null) {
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
  const action = isAction(match[2]) ? match[2] : undefined
  const method = action === undefined ? 'GET' : 'POST'
  if (
    request.method !== method &&
    !(method === 'GET' && request.method === 'HEAD')
  ) {
    response.setHeader('allow', method === 'GET' ? 'GET, HEAD' : 'POST')
    send(405, { error: 'Method not allowed' })
    return
  }
  try {
    if (action === undefined) {
      const state = await drafts.state(id, search.get('draft') ?? undefined)
      if (state === undefined) send(404, { error: `No repository for ${id}` })
      else send(200, state)
      return
    }
    if (!sameOrigin(request)) {
      send(403, { error: 'The request does not come from the console' })
      return
    }
    const body = (await readBody(request)) as Record<string, unknown>
    if (typeof body !== 'object' || body === null) {
      throw new DraftRequestError('the request is not an object')
    }
    const state = await runAction(action, drafts, id, body, actor)
    send(200, state)
  } catch (error) {
    const message = (error as Error).message
    if (error instanceof TooLargeError) {
      response.setHeader('connection', 'close')
      send(413, { error: message })
    } else if (refused(error)) {
      send(400, { error: message })
    } else {
      warn(message)
      send(500, { error: FAULT })
    }
  }
}

export const draftsRoute: ConsoleRoute = {
  path: DRAFTS_API,
  handle: ({ drafts, path, search, request, response, warn, actor }) =>
    serveDrafts(
      drafts,
      path,
      new URLSearchParams(search),
      request,
      response,
      warn,
      actor()
    ),
}
