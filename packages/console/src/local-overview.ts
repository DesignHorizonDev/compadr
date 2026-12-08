// The overview of a console without portal, read from the reports that the
// console serves: one line per repository, and the drift queue of all of
// them. The counts come from the reports alone.
import type { DriftReport } from '@compadr/format'
import {
  DRIFT_LEVELS,
  driftRows,
  indexReport,
  type DriftLevel,
} from './drift/signals.ts'
import type {
  DriftQueue,
  PortalOverview,
  PortalSource,
  QueueRow,
  RepositoryOverview,
} from './portal.ts'
import type { ReportSource } from './reports.ts'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The line of a repository, from the report of its followed reference. */
export function repositoryOverview(
  reportId: string,
  report: DriftReport
): RepositoryOverview {
  const count = (status: string) =>
    report.decisions.filter(d => d.status === status).length
  const signals = Object.fromEntries(
    DRIFT_LEVELS.map(level => [
      level,
      report.signals.filter(s => s.level === level).length,
    ])
  ) as Record<DriftLevel, number>
  const zones = report.zones ?? null
  return {
    reportId,
    name: report.repository.name,
    ref: report.repository.ref,
    commit: report.repository.commit,
    generatedAt: report.generatedAt,
    decisions: {
      total: report.decisions.length,
      inForce: count('accepted'),
      proposed: count('proposed'),
      accepted: count('accepted'),
    },
    signals,
    zones:
      zones === null
        ? null
        : {
            total: zones.length,
            covered: zones.filter(
              z => z.coverage === 'strong' || z.coverage === 'partial'
            ).length,
          },
    refreshedAt: null,
    refreshError: null,
  }
}

/** The drift signals of a report, as rows of the queue. */
export function queueRows(reportId: string, report: DriftReport): QueueRow[] {
  return driftRows(indexReport(report)).map(row => ({
    reportId,
    repository: report.repository.name,
    signalId: row.signal.id,
    level: row.signal.level,
    title: row.title,
    target: row.target,
    note: row.note,
    decision: row.signal.decision,
    decisionTitle: row.decision?.title ?? null,
    area: row.area,
    citedAt: row.citedAt,
  }))
}

/** The text of a repository whose report the server could not compute. */
export const UNREADABLE =
  'The server could not compute the report. Its log gives the reason.'

/**
 * The reports of the repositories in a list: a report whose identifier
 * continues the identifier of another report, after `--`, is the report of
 * a draft or of a branch of that repository.
 */
export function repositoryReportIds(ids: readonly string[]): string[] {
  return ids.filter(id => !ids.some(other => id.startsWith(`${other}--`)))
}

/**
 * The overview and the queue of the reports of a console without portal:
 * one line for each repository, from the report of its followed reference.
 */
export function localOverview(reports: ReportSource): {
  overview: () => Promise<PortalOverview>
  queue: () => Promise<DriftQueue>
} {
  async function read() {
    const listing = reports.listing
      ? await reports.listing()
      : { reports: await reports.list(), unreadable: [] }
    const ids = repositoryReportIds(listing.reports.map(r => r.id))
    const found = await Promise.all(
      ids.map(id =>
        reports.get(id).then(
          report => ({ id, report, problem: null }),
          (error: unknown) => ({
            id,
            report: null,
            problem: errorMessage(error),
          })
        )
      )
    )
    return {
      found,
      unreadable: listing.unreadable.map(id => ({
        reportId: id,
        message: UNREADABLE,
      })),
    }
  }
  return {
    async overview() {
      const { found, unreadable } = await read()
      return {
        repositories: found.flatMap(({ id, report }) =>
          report === null ? [] : [repositoryOverview(id, report)]
        ),
        problems: [
          ...unreadable,
          ...found.flatMap(({ id, problem }) =>
            problem === null ? [] : [{ reportId: id, message: problem }]
          ),
        ],
        refreshIntervalSeconds: 0,
      }
    },
    async queue() {
      const { found } = await read()
      return {
        rows: found.flatMap(({ id, report }) =>
          report === null ? [] : queueRows(id, report)
        ),
      }
    },
  }
}

/**
 * The source of the portal with the overview and the queue of the local
 * reports. Every other route answers as the server answers it.
 */
export function withLocalOverview(
  portal: PortalSource,
  reports: ReportSource
): PortalSource {
  const local = localOverview(reports)
  return { ...portal, overview: local.overview, queue: local.queue }
}
