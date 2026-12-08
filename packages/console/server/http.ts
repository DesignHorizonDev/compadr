// The HTTP server of the console: the routes of `routes/`, then the pages.
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { ConsoleDrafts, DraftActor } from './drafts.ts'
import {
  allowedHost,
  fromThisSite,
  SECURITY_HEADERS,
  withToken,
} from './guards.ts'
import { CONSOLE_ROUTES } from './routes/index.ts'
import { servePage } from './routes/pages.ts'
import { routeMatches, type ConsoleReports } from './routes/route.ts'

export {
  allowedHost,
  fromThisSite,
  sameOrigin,
  SECURITY_HEADERS,
  securityHeaders,
  tokenCookie,
  withToken,
} from './guards.ts'
export { pageFile } from './routes/pages.ts'
export type { ConsoleReports } from './routes/route.ts'

/**
 * Answers every request of the console: the report, draft and review
 * routes, then the pages. `knownHost` tells whether the server answers a
 * `Host` header.
 */
export function consoleHandler(
  pages: string,
  reports: ConsoleReports,
  warn: (message: string) => void,
  knownHost: (host: string | undefined) => boolean,
  drafts: ConsoleDrafts | null = null,
  /** The person who makes a request, when a portal knows it. */
  actorOf: (request: IncomingMessage) => DraftActor | undefined = () =>
    undefined
): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    // A portal in front of the console may have set its own headers.
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!response.hasHeader(name)) response.setHeader(name, value)
    }
    if (!knownHost(request.headers.host)) {
      response.statusCode = 403
      response.setHeader('content-type', 'text/plain; charset=utf-8')
      response.end('Unknown host')
      return
    }
    const { pathname: path, search } = new URL(
      request.url ?? '/',
      'http://localhost'
    )
    if (path === '/api' || path.startsWith('/api/')) {
      // An answer of the API describes the repositories at one moment.
      if (!response.hasHeader('cache-control')) {
        response.setHeader('cache-control', 'no-store')
      }
      if (!fromThisSite(request)) {
        response.statusCode = 403
        response.setHeader('content-type', 'application/json')
        response.end(
          JSON.stringify({
            error: 'The request does not come from the console',
          })
        )
        return
      }
    }
    const route = CONSOLE_ROUTES.find(candidate =>
      routeMatches(candidate, path)
    )
    if (route === undefined) {
      void servePage(pages, request, response)
      return
    }
    void route.handle({
      path,
      search,
      request,
      response,
      reports,
      drafts,
      warn,
      actor: () => actorOf(request),
    })
  }
}

export function consoleServer(
  pages: string,
  reports: ConsoleReports,
  warn: (message: string) => void,
  listen: string,
  drafts: ConsoleDrafts | null = null,
  /** Required on each request when set: the console is open to the network. */
  token?: string
): Server {
  const handle = consoleHandler(
    pages,
    reports,
    warn,
    host => allowedHost(host, listen),
    drafts
  )
  return createServer(token === undefined ? handle : withToken(token, handle))
}
