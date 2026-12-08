// The next steps of a report, computed by the engine from the report.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { nextStepList } from '@compadr/engine'
import { FAULT, type ReportFolder } from '../../dev/reports-api.ts'
import { NEXT_STEPS_API } from '../../src/overview/next-steps.ts'
import type { ConsoleRoute } from './route.ts'

function send(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify(body))
}

/** Answers `NEXT_STEPS_API/:id` with the steps of report `:id`. */
export async function serveNextSteps(
  reports: Pick<ReportFolder, 'get'>,
  path: string,
  request: IncomingMessage,
  response: ServerResponse,
  warn: (message: string) => void
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('allow', 'GET, HEAD')
    send(response, 405, { error: 'Method not allowed' })
    return
  }
  let id: string | undefined
  try {
    id = decodeURIComponent(path.slice(NEXT_STEPS_API.length + 1))
  } catch {
    id = undefined
  }
  try {
    const report =
      id === undefined || id === '' ? undefined : await reports.get(id)
    if (report === undefined) {
      send(response, 404, { error: 'No such report' })
      return
    }
    send(response, 200, nextStepList(report))
  } catch (error) {
    warn((error as Error).message)
    send(response, 500, { error: FAULT })
  }
}

export const nextStepsRoute: ConsoleRoute = {
  path: NEXT_STEPS_API,
  handle: ({ path, reports, request, response, warn }) =>
    serveNextSteps(reports, path, request, response, warn),
}
