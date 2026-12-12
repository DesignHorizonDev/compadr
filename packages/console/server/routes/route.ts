// The contract of a route of the console server. Each module of this folder
// answers one group of routes, and `CONSOLE_ROUTES` lists them.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PlainSuggestion } from '@compadr/format'
import type { ReportFolder } from '../../dev/reports-api.ts'
import type { ReviewList } from '../../src/reviews.ts'
import type {
  AssistEstimate,
  DraftDecisionOutcome,
  KeptDraft,
} from '../../src/assist.ts'
import type { ConsoleDrafts, DraftActor } from '../drafts.ts'

/** The reports that the console serves, with the branches under review. */
export type ConsoleReports = ReportFolder & {
  /** The reviews of every repository, or of the one with this identifier. */
  reviews(repositoryId?: string): Promise<ReviewList & { problems: string[] }>
  /** False when `COMPADR_NO_HINTS` hides the mentions of the hosted portal. */
  hints?: false
  /**
   * The versions in plain language of the decisions of a report, when the
   * server can ask the assist service. Undefined for an unknown report.
   */
  plain?: {
    cached(id: string, decision: number): Promise<PlainSuggestion | undefined>
    read(id: string, decision: number): Promise<PlainSuggestion | undefined>
    /**
     * What `read` would cost, when the server can tell. Undefined for an
     * unknown report.
     */
    estimate?: (
      id: string,
      decision: number
    ) => Promise<AssistEstimate | undefined>
  }
  /**
   * The record that the service drafts from the change of a branch report,
   * when the server can ask the service and keeps drafts. Undefined for a
   * report that is not a branch ahead of the reference.
   */
  draftDecision?: {
    cached(id: string): Promise<DraftDecisionOutcome | undefined>
    /**
     * What `cached` gives for every branch of repository report `id` that
     * changes the code without proposing a record, in one read and without
     * the reports of the branches. Undefined for a report that is not a
     * repository. A server without it answers 404 on the route of the list.
     */
    keptAll?(id: string): Promise<KeptDraft[] | undefined>
    draft(
      id: string,
      actor?: DraftActor
    ): Promise<DraftDecisionOutcome | undefined>
    /**
     * What `draft` would cost, when the server can tell. Undefined for a
     * report that is not a branch ahead of the reference.
     */
    estimate?: (id: string) => Promise<AssistEstimate | undefined>
  }
}

/** What a route receives for one request. */
export interface RouteContext {
  /** The path of the request, without its query. */
  path: string
  /** The query of the request, with its leading `?`, or an empty text. */
  search: string
  request: IncomingMessage
  response: ServerResponse
  reports: ConsoleReports
  drafts: ConsoleDrafts | null
  warn: (message: string) => void
  /** The person who makes the request, when a portal knows it. */
  actor: () => DraftActor | undefined
}

/** A group of routes of the console server. */
export interface ConsoleRoute {
  /** The path of the route. The paths under it match too, unless `exact`. */
  path: string
  exact?: boolean
  handle(context: RouteContext): Promise<void>
}

/** Whether a route answers a path. */
export function routeMatches(route: ConsoleRoute, path: string): boolean {
  return (
    path === route.path || (!route.exact && path.startsWith(`${route.path}/`))
  )
}
