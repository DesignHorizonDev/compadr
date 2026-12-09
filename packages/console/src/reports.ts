// Where the console gets its drift reports. The contract is two read-only
// routes: `GET /api/reports` lists the reports, and `GET /api/reports/:id`
// returns one of them. A third route is optional: `GET
// /api/reports/:id/findings` returns the findings of the last semantic check
// kept for the report, or 404. Their commit may differ from that of the
// report: the console says so. `GET /api/reports/:id/recommendations/:n`, as
// optional, returns the recommendation of the assist service on the proposed
// decision n, or 404. `GET /api/reports/:id/consolidations/:n`, as optional,
// returns the rules in force that the service consolidated along the chain of
// decision n, or 404. `GET /api/reports/:id/decision-files/:n`, as optional,
// returns the whole file of decision n at the commit of the report, or 404.
// `GET /api/reports/:id/decision-search?q=`, as optional, returns the numbers
// of the decisions whose whole file holds the text, or 404.
// The development server implements them from a folder
// (dev/reports-api.ts); the portal will implement the same routes.
import {
  AssistSuggestionSchema,
  DriftReportSchema,
  SemanticFindingsSchema,
  type AcceptSuggestion,
  type ConsolidateSuggestion,
  type DriftReport,
  type SemanticFindings,
} from '@compadr/format'

export const REPORTS_API = '/api/reports'

/** The longest text that the search in the files of decisions accepts. */
export const SEARCH_LENGTH = 200

/** What the list route returns for each report. */
export interface ReportSummary {
  id: string
  repository: { name: string; ref: string; commit: string }
  generatedAt: string
}

export interface ReportList {
  reports: ReportSummary[]
  /**
   * The repositories whose report the server could not compute, by report
   * identifier. The reason stays in the log of the server.
   */
  unreadable?: string[]
  /**
   * The reports of the followed references of the repositories, by
   * identifier: the other reports are those of drafts or branches. Without
   * it, every listed report is the report of a repository.
   */
  repositories?: string[]
}

/** The whole file of a decision, at the commit of its report. */
export interface DecisionFile {
  /** The path of the file in the repository. */
  path: string
  /** The commit that the text was read at. */
  commit: string
  /** The text of the file, as git holds it. */
  text: string
}

function isDecisionFile(value: unknown): value is DecisionFile {
  if (typeof value !== 'object' || value === null) return false
  const file = value as Record<string, unknown>
  return (
    typeof file.path === 'string' &&
    typeof file.commit === 'string' &&
    typeof file.text === 'string'
  )
}

export interface ReportSource {
  list(): Promise<ReportSummary[]>
  /** The list with the repositories that the server could not read. */
  listing?(): Promise<Required<ReportList>>
  get(id: string): Promise<DriftReport>
  /** The findings of a semantic check on the report, or null when there are none. */
  findings?(id: string): Promise<SemanticFindings | null>
  /** The recommendation on a proposed decision, or null when there is none. */
  recommendation?(
    id: string,
    decision: number
  ): Promise<AcceptSuggestion | null>
  /** The whole file of a decision, or null when the server does not serve it. */
  decisionFile?(id: string, decision: number): Promise<DecisionFile | null>
  /**
   * The numbers of the decisions whose whole file holds `text`, or null when
   * the server does not search the files.
   */
  searchDecisions?(id: string, text: string): Promise<number[] | null>
  /**
   * Has the server compute a report without sending it: a `HEAD` request,
   * which ends once the report is ready.
   */
  prepare?: (id: string) => Promise<void>
  /** The rules consolidated along the chain of a decision, or null when there are none. */
  consolidation?(
    id: string,
    decision: number
  ): Promise<ConsolidateSuggestion | null>
}

export function summarize(id: string, report: DriftReport): ReportSummary {
  const { name, ref, commit } = report.repository
  return {
    id,
    repository: { name, ref, commit },
    generatedAt: report.generatedAt,
  }
}

/** Reads the reports over HTTP. The report itself is checked against the schema. */
export function httpReportSource(
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): ReportSource {
  async function getJson(url: string): Promise<unknown> {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
    })
    if (!response.ok) {
      // The routes explain an error in an `error` field, when they can.
      const reason = await response
        .json()
        .then(body => (body as { error?: unknown }).error)
        .catch(() => undefined)
      throw new Error(
        typeof reason === 'string'
          ? `${url} answered ${response.status}: ${reason}`
          : `${url} answered ${response.status}`
      )
    }
    return response.json()
  }

  async function listing(): Promise<Required<ReportList>> {
    const body = (await getJson(REPORTS_API)) as ReportList
    return {
      reports: body.reports,
      unreadable: body.unreadable ?? [],
      repositories: body.repositories ?? body.reports.map(r => r.id),
    }
  }

  return {
    async list() {
      return (await listing()).reports
    },
    listing,
    async get(id) {
      return DriftReportSchema.parse(
        await getJson(`${REPORTS_API}/${encodeURIComponent(id)}`)
      )
    },
    async prepare(id) {
      const url = `${REPORTS_API}/${encodeURIComponent(id)}`
      const response = await fetch(url, { method: 'HEAD' })
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
    },
    async findings(id) {
      const url = `${REPORTS_API}/${encodeURIComponent(id)}/findings`
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
      })
      // A server without the route, or a report without findings.
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      return SemanticFindingsSchema.parse(await response.json())
    },
    async recommendation(id, decision) {
      const url = `${REPORTS_API}/${encodeURIComponent(id)}/recommendations/${decision}`
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
      })
      // A server without the route, or a decision without a recommendation.
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      const suggestion = AssistSuggestionSchema.parse(await response.json())
      if (suggestion.kind !== 'accept') {
        throw new Error(`${url} holds no accept suggestion`)
      }
      return suggestion
    },
    async consolidation(id, decision) {
      const url = `${REPORTS_API}/${encodeURIComponent(id)}/consolidations/${decision}`
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
      })
      // A server without the route, or a decision without a consolidation.
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      const suggestion = AssistSuggestionSchema.parse(await response.json())
      if (suggestion.kind !== 'consolidate') {
        throw new Error(`${url} holds no consolidate suggestion`)
      }
      return suggestion
    },
    async searchDecisions(id, text) {
      const url = `${REPORTS_API}/${encodeURIComponent(id)}/decision-search?q=${encodeURIComponent(text)}`
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
      })
      // A server without the route, or a report it does not search.
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      const body: unknown = await response.json()
      if (!isSearchResult(body)) {
        throw new Error(`${url} holds no list of decisions`)
      }
      return body.decisions
    },
    async decisionFile(id, decision) {
      const url = `${REPORTS_API}/${encodeURIComponent(id)}/decision-files/${decision}`
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
      })
      // A server without the route, or a report without its repository.
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      const file: unknown = await response.json()
      if (!isDecisionFile(file)) {
        throw new Error(`${url} holds no decision file`)
      }
      return file
    },
  }
}

function isSearchResult(value: unknown): value is { decisions: number[] } {
  if (typeof value !== 'object' || value === null) return false
  const { decisions } = value as { decisions?: unknown }
  return (
    Array.isArray(decisions) &&
    decisions.every(n => typeof n === 'number' && Number.isInteger(n))
  )
}
