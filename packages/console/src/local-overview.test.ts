import type { DriftReport, Zone } from '@compadr/format'
import { describe, expect, it } from 'vitest'
import { driftRows, indexReport } from './drift/signals.ts'
import {
  localOverview,
  repositoryReportIds,
  UNREADABLE,
  withLocalOverview,
} from './local-overview.ts'
import { summarize, type ReportSource } from './reports.ts'
import { fakePortal } from './testing/portal.ts'
import { makeDecision, makeDriftReport, makeReport } from './testing/report.ts'

const zone = (path: string, coverage: Zone['coverage']): Zone => ({
  path,
  own: false,
  files: 4,
  linkedFiles: coverage === 'none' ? 0 : 2,
  crossChecked: 0,
  weight: 0,
  decisions: [],
  folderCited: [],
  coverage,
})

function source(reports: Record<string, DriftReport | Error>): ReportSource {
  return {
    list: () =>
      Promise.resolve(
        Object.entries(reports).map(([id, report]) =>
          report instanceof Error
            ? {
                id,
                repository: { name: id, ref: 'main', commit: 'c' },
                generatedAt: '',
              }
            : summarize(id, report)
        )
      ),
    get: id => {
      const report = reports[id]!
      return report instanceof Error
        ? Promise.reject(report)
        : Promise.resolve(report)
    },
  }
}

describe('localOverview', () => {
  it('counts the decisions, the signals and the covered zones of each repository', async () => {
    const drift = makeDriftReport()
    const small = makeReport(
      { name: 'mail-worker' },
      {
        decisions: [
          makeDecision(1),
          makeDecision(2, { status: 'proposed', rawStatus: 'Proposed' }),
        ],
        zones: [
          zone('src', 'strong'),
          zone('lib', 'partial'),
          zone('bin', 'none'),
        ],
      }
    )
    const overview = await localOverview(
      source({ billing: drift, mail: small })
    ).overview()
    expect(overview.refreshIntervalSeconds).toBe(0)
    expect(overview.problems).toEqual([])
    const mail = overview.repositories.find(r => r.reportId === 'mail')!
    expect(mail).toMatchObject({
      name: 'mail-worker',
      ref: 'main',
      decisions: { total: 2, inForce: 1, proposed: 1, accepted: 1 },
      signals: { broken: 0, review: 0, order: 0 },
      zones: { total: 3, covered: 2 },
      refreshedAt: null,
      refreshError: null,
    })
    const billing = overview.repositories.find(r => r.reportId === 'billing')!
    const levels = drift.signals.map(s => s.level)
    expect(billing.signals).toEqual({
      broken: levels.filter(l => l === 'broken').length,
      review: levels.filter(l => l === 'review').length,
      order: levels.filter(l => l === 'order').length,
    })
    expect(billing.zones).toBeNull()
  })

  it('reads each repository once, from the report of its followed reference', async () => {
    const overview = await localOverview(
      source({
        billing: makeReport({ ref: 'main' }),
        'billing--draft.console': makeReport({ ref: 'compadr/console' }),
        'billing--feat-mail': makeReport({ ref: 'refs/heads/feat/mail' }),
        // Two repositories with the same folder name keep their own line.
        'billing-2': makeReport({ ref: 'main' }),
      })
    ).overview()
    expect(overview.repositories.map(r => r.reportId)).toEqual([
      'billing',
      'billing-2',
    ])
  })

  it('lists the repositories that the server could not read as problems', async () => {
    const reports: ReportSource = {
      ...source({ billing: makeReport(), broken: new Error('no report') }),
      listing: () =>
        Promise.resolve({
          reports: [summarize('billing', makeReport())],
          unreadable: ['mail'],
        }),
    }
    const overview = await localOverview(reports).overview()
    expect(overview.repositories.map(r => r.reportId)).toEqual(['billing'])
    expect(overview.problems).toEqual([
      { reportId: 'mail', message: UNREADABLE },
    ])
  })

  it('lists a report that cannot be read as a problem', async () => {
    const overview = await localOverview(
      source({ broken: new Error('no report') })
    ).overview()
    expect(overview.repositories).toEqual([])
    expect(overview.problems).toEqual([
      { reportId: 'broken', message: 'no report' },
    ])
  })

  it('gives the drift signals of every repository as the queue', async () => {
    const drift = makeDriftReport()
    const { rows } = await localOverview(source({ billing: drift })).queue()
    const expected = driftRows(indexReport(drift))
    expect(rows).toHaveLength(expected.length)
    expect(rows[0]).toEqual({
      reportId: 'billing',
      repository: 'billing-api',
      signalId: expected[0]!.signal.id,
      level: expected[0]!.signal.level,
      title: expected[0]!.title,
      target: expected[0]!.target,
      note: expected[0]!.note,
      decision: expected[0]!.signal.decision,
      decisionTitle: expected[0]!.decision?.title ?? null,
      area: expected[0]!.area,
      citedAt: expected[0]!.citedAt,
    })
  })
})

describe('withLocalOverview', () => {
  it('replaces the overview and the queue, and keeps the other routes', async () => {
    const local = withLocalOverview(
      fakePortal(),
      source({ billing: makeReport() })
    )
    expect((await local.overview())?.repositories).toHaveLength(1)
    await expect(local.license()).resolves.toBeNull()
  })
})

describe('repositoryReportIds', () => {
  it('keeps the reports of the repositories, without their drafts and branches', () => {
    expect(
      repositoryReportIds(['shop', 'shop--draft.x', 'shop--fix', 'shop-2'])
    ).toEqual(['shop', 'shop-2'])
  })
})
