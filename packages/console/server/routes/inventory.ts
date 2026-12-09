// The inventory of the documents of the repository of a report, computed by
// the engine at the commit of the report.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { FAULT, type ReportFolder } from '../../dev/reports-api.ts'
import { INVENTORY_API } from '../../src/documents/inventory.ts'
import type { ConsoleRoute } from './route.ts'

function send(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify(body))
}

/** Answers `INVENTORY_API/:id` with the inventory of report `:id`. */
export async function serveInventory(
  reports: Pick<ReportFolder, 'get' | 'inventory'>,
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
    id = decodeURIComponent(path.slice(INVENTORY_API.length + 1))
  } catch {
    id = undefined
  }
  try {
    const report =
      id === undefined || id === '' ? undefined : await reports.get(id)
    if (id === undefined || report === undefined) {
      send(response, 404, { error: 'No such report' })
      return
    }
    const inventory = await reports.inventory?.(id)
    if (inventory === undefined) {
      send(response, 404, { error: 'No inventory for this report' })
      return
    }
    send(response, 200, inventory)
  } catch (error) {
    warn((error as Error).message)
    send(response, 500, { error: FAULT })
  }
}

export const inventoryRoute: ConsoleRoute = {
  path: INVENTORY_API,
  handle: ({ path, reports, request, response, warn }) =>
    serveInventory(reports, path, request, response, warn),
}
