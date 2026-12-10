// What the person can do on the pages of this console. A portal in front of
// the console answers the route itself, before it hands a request over.
import type { ServerResponse } from 'node:http'
import {
  CAPABILITIES_API,
  COMMAND_KINDS,
  type Action,
  type Capabilities,
} from '../../src/capabilities.ts'
import type { ConsoleDrafts } from '../drafts.ts'
import type { ConsoleReports, ConsoleRoute } from './route.ts'

/** The capabilities of a local console, from what its server holds. */
export function localCapabilities(
  reports: ConsoleReports,
  drafts: ConsoleDrafts | null
): Capabilities {
  const actions: Action[] = []
  // The corrections go to the local draft. The draft is published by a
  // command, never by a button of the console.
  if (drafts !== null) {
    actions.push(
      'draft:checks',
      'draft:anchors',
      'draft:accepts',
      'draft:rules',
      'draft:init',
      'draft:features'
    )
  }
  if (reports.plain !== undefined) actions.push('assist:plain')
  if (reports.draftDecision !== undefined) actions.push('assist:draft')
  return {
    version: 1,
    mode: 'local',
    role: null,
    actions,
    commands: [...COMMAND_KINDS],
    maxCost: {},
    ...(reports.hints === false ? { hints: false } : {}),
  }
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(body))
}

export const capabilitiesRoute: ConsoleRoute = {
  path: CAPABILITIES_API,
  exact: true,
  handle({ request, response, reports, drafts }) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('allow', 'GET, HEAD')
      send(response, 405, { error: 'Method not allowed' })
    } else {
      send(response, 200, localCapabilities(reports, drafts))
    }
    return Promise.resolve()
  },
}
