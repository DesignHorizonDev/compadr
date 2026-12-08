// The routes of src/drafts.ts: the state of a draft, and the corrections
// that the pages add to it.
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  AcceptCommandError,
  AnchorCommandError,
  CheckedCommandError,
  DraftError,
  RulesCommandError,
} from '@compadr/cli/drafts'
import { AnchorEditError, FrontmatterEditError } from '@compadr/format'
import { FAULT } from '../../dev/reports-api.ts'
import { DRAFTS_API, type AcceptDecisionRequest } from '../../src/drafts.ts'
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
class TooLargeError extends DraftRequestError {}

function readBody(request: IncomingMessage): Promise<unknown> {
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

/** Errors of a request that the draft cannot take, as opposed to a fault. */
export function refused(error: unknown): boolean {
  return (
    error instanceof DraftRequestError ||
    error instanceof DraftError ||
    error instanceof CheckedCommandError ||
    error instanceof AnchorCommandError ||
    error instanceof AcceptCommandError ||
    error instanceof RulesCommandError ||
    error instanceof AnchorEditError ||
    error instanceof FrontmatterEditError
  )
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
  const match = /^\/([^/]+)(?:\/(checks|anchors|accepts|rules))?$/.exec(
    path.slice(DRAFTS_API.length)
  )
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
  const action = match[2]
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
    const state =
      action === 'checks'
        ? await drafts.check(
            id,
            {
              references: body.references as string[],
              by: typeof body.by === 'string' ? body.by : undefined,
              draft: body.draft as string | undefined,
            },
            actor
          )
        : action === 'anchors'
          ? await drafts.anchor(
              id,
              {
                references: body.references as string[],
                withLines: body.withLines === true,
                draft: body.draft as string | undefined,
              },
              actor
            )
          : action === 'accepts'
            ? await drafts.accept(
                id,
                {
                  decision: body.decision as number,
                  draft: body.draft as string | undefined,
                  recommendation:
                    body.recommendation as AcceptDecisionRequest['recommendation'],
                },
                actor
              )
            : await drafts.validateRules(
                id,
                {
                  feature: body.feature as string,
                  draft: body.draft as string | undefined,
                },
                actor
              )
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
