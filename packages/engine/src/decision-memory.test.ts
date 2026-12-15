import { afterAll, describe, expect, it } from 'vitest'
import { assistInputHash, buildDraftRequest } from './assist.ts'
import { renderMemoryCard } from './generated.ts'
import { changeBetween } from './git.ts'
import { createDriftReport, readDecisionMemory } from './report.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

const TODAY = '2026-03-10'

const record = (
  number: number,
  title: string,
  body: string,
  options: { status?: string; feature?: string } = {}
) =>
  [
    ...(options.feature === undefined
      ? []
      : ['---', 'compadr:', `  feature: ${options.feature}`, '---']),
    `# ADR ${String(number).padStart(4, '0')} — ${title}`,
    '',
    `- **Status:** ${options.status ?? 'Accepted'}`,
    '',
    '## Decision',
    '',
    body,
    '',
  ].join('\n')

// A repository with declared features, zones of three linked files, a
// reference to a missing file, which gives a signal and changes the weights
// of the zones, a feature with paths, which the report audits, and settings
// of the assist service.
const BASE = {
  'compadr.yml': 'assist:\n  exclude:\n    - src/secret\n',
  'docs/adr/0001-invoices.md': record(
    1,
    'Invoices',
    'An invoice is sent on the day of the order. See `src/billing/invoice.ts`, `src/billing/totals.ts:1`, `src/billing/tax.ts` and `src/billing/gone.ts`.',
    { feature: 'billing' }
  ),
  'docs/adr/0002-refunds.md': record(
    2,
    'Refunds',
    'A refund covers the whole invoice. See `src/billing/refund.ts`.',
    { feature: 'billing' }
  ),
  'docs/adr/0003-paper.md': record(
    3,
    'Paper invoices',
    'Invoices are printed.',
    {
      status: 'Superseded by ADR 0001',
      feature: 'billing',
    }
  ),
  'docs/adr/0004-logs.md': record(
    4,
    'Logs',
    'The server logs in JSON, from `src/server/log.ts`.'
  ),
  'docs/adr/0005-queue.md': record(
    5,
    'Queue',
    'Jobs wait in `src/jobs/queue.ts`.',
    { status: 'Proposed' }
  ),
  'docs/adr/features.yml': [
    'billing:',
    '  label: Billing and invoices',
    '  main: 1',
    '  paths:',
    '    - src/billing',
    'search:',
    '  label: Search',
    '',
  ].join('\n'),
  'docs/guide.md': '# Guide\n\nThe totals live in src/billing.\n',
  'src/billing/invoice.ts': '// ADR-0001\nexport const invoice = 1\n',
  'src/billing/totals.ts': 'export const totals = 1\n',
  'src/billing/tax.ts': 'export const tax = 1\n',
  'src/billing/refund.ts': '// ADR-0002\nexport const refund = 1\n',
  'src/server/log.ts': 'export const log = 1\n',
  'src/jobs/queue.ts': 'export const queue = 1\n',
  'src/secret/key.ts': 'export const key = 1\n',
}

const CODE = { 'src/billing/totals.ts': 'export const totals = 2\n' }

// What a branch can change besides the code.
const BRANCHES: Record<string, Record<string, string | null>> = {
  'the code only': CODE,
  'a record': {
    ...CODE,
    'docs/adr/0002-refunds.md': record(
      2,
      'Partial refunds',
      'A refund covers one line of the invoice. See `src/billing/refund.ts` and `src/billing/totals.ts`.',
      { feature: 'billing' }
    ),
  },
  'the status of a record': {
    ...CODE,
    'docs/adr/0005-queue.md': record(
      5,
      'Queue',
      'Jobs wait in `src/jobs/queue.ts`.'
    ),
    'docs/adr/0004-logs.md': record(4, 'Logs', 'The server logs in JSON.', {
      status: 'Deprecated',
    }),
  },
  'a new record': {
    ...CODE,
    'docs/adr/0006-search.md': record(
      6,
      'Search index',
      'The index is rebuilt each night, from `src/jobs/queue.ts`.',
      { feature: 'search' }
    ),
  },
  'a removed record': { ...CODE, 'docs/adr/0005-queue.md': null },
  'the glossary': {
    ...CODE,
    'docs/adr/features.yml': [
      'billing:',
      '  label: Invoices',
      '  main: 2',
      'logs:',
      '  label: Logs',
      '  main: 4',
      '',
    ].join('\n'),
  },
  'compadr.yml': {
    ...CODE,
    'compadr.yml':
      'assist:\n  semantic: true\n  exclude:\n    - src/billing/tax.ts\n    - docs\n',
  },
  'the files of a zone': {
    ...CODE,
    'src/billing/tax.ts': null,
    'src/billing/invoice.ts': 'export const invoice = 2\n',
    'src/server/http.ts': '// ADR-0004\nexport const http = 1\n',
    'src/server/routes.ts': '// ADR-0004\nexport const routes = 1\n',
    'src/server/log.ts': '// ADR-0004\nexport const log = 2\n',
  },
}

const fixtures: FixtureRepo[] = []
afterAll(() => {
  for (const fixture of fixtures) fixture.remove()
})

function repositoryOf(
  base: Record<string, string>,
  change: Record<string, string | null>
) {
  const fixture = createFixtureRepo([
    { date: '2026-03-01T10:00:00Z', files: base },
    { date: '2026-03-02T10:00:00Z', files: change },
  ])
  fixtures.push(fixture)
  const [head, from] = fixture.git('rev-list', '-2', 'HEAD').trim().split('\n')
  return { path: fixture.path, from: from!, head: head! }
}

/** The request from the drift report and the one from the memory, at `head`. */
async function requestsOf(repository: {
  path: string
  from: string
  head: string
}) {
  const options = { ref: repository.head, name: 'shop' }
  const [report, memory, diff] = await Promise.all([
    createDriftReport(repository.path, {
      ...options,
      generatorVersion: '0.0.0',
    }),
    readDecisionMemory(repository.path, options),
    changeBetween(repository.path, repository.from, repository.head),
  ])
  return {
    report,
    memory,
    fromReport: buildDraftRequest(report, diff, {}, TODAY),
    fromMemory: buildDraftRequest(memory, diff, {}, TODAY),
  }
}

describe('readDecisionMemory', () => {
  for (const [name, change] of Object.entries(BRANCHES)) {
    it(`gives the draft request of the report when the branch changes ${name}`, async () => {
      const { report, memory, fromReport, fromMemory } = await requestsOf(
        repositoryOf(BASE, change)
      )
      // Character for character: the service knows a request by its hash.
      expect(JSON.stringify(fromMemory)).toBe(JSON.stringify(fromReport))
      expect(assistInputHash(fromMemory)).toBe(assistInputHash(fromReport))
      expect(memory.assist).toEqual(report.assist)
      expect(memory.repository).toEqual(report.repository)
      expect(memory.decisions).toEqual(report.decisions)
    })
  }

  it('reads what the request depends on', async () => {
    const { report, fromReport } = await requestsOf(repositoryOf(BASE, CODE))
    // The fixture exercises each part of the memory card, and the steps of
    // the report that the memory leaves out.
    expect(fromReport.memoryCard).toContain('Billing and invoices')
    expect(fromReport.memoryCard).toContain('`src/billing`')
    expect(fromReport.memoryCard).toContain('0004 Logs')
    expect(fromReport.nextNumber).toBe(6)
    expect(fromReport.diff).toContain('totals = 2')
    expect(report.signals.length).toBeGreaterThan(0)
    expect(report.features?.some(f => f.audit !== undefined)).toBe(true)
    expect(report.assist?.exclude).toEqual(['src/secret'])
  })

  it('leaves the weights of the zones and the audit out', async () => {
    const { report, memory } = await requestsOf(repositoryOf(BASE, CODE))
    expect(memory.zones?.map(zone => zone.path)).toEqual(
      report.zones?.map(zone => zone.path)
    )
    expect(memory.zones?.[0]).not.toHaveProperty('weight')
    expect(memory.features?.map(f => Object.keys(f).sort())).toEqual(
      report
        .features!.filter(f => f.source === 'declared')
        .map(() => ['decisions', 'label', 'main', 'source'])
    )
  })

  it('gives the same request for records named by their date', async () => {
    const dated = (title: string, body: string) =>
      [
        `# ${title}`,
        '',
        '- Status: accepted',
        '',
        '## Decision',
        '',
        body,
        '',
      ].join('\n')
    const { fromReport, fromMemory } = await requestsOf(
      repositoryOf(
        {
          'docs/adr/20240110-pool.md': dated(
            'Use a pool',
            'Connections come from `src/db/pool.ts`.'
          ),
          'docs/adr/20240302-queue.md': dated(
            'Use a queue',
            'See [20240110-pool](20240110-pool.md) and `src/db/queue.ts`.'
          ),
          'src/db/pool.ts': '// 20240110-pool\nexport const pool = 1\n',
          'src/db/queue.ts': 'export const queue = 1\n',
        },
        {
          'src/db/queue.ts': 'export const queue = 2\n',
          'docs/adr/20240401-cache.md': dated(
            'Use a cache',
            'Reads go through `src/db/pool.ts`.'
          ),
        }
      )
    )
    expect(fromReport.nextNumber).toBe(4)
    expect(JSON.stringify(fromMemory)).toBe(JSON.stringify(fromReport))
  })

  it('gives the same request for a repository without a record', async () => {
    const { report, memory, fromReport, fromMemory } = await requestsOf(
      repositoryOf(
        {
          'package.json': '{ "name": "shop" }\n',
          'docs/notes.md': '# Notes\n\nSee Appendix H.\n',
          'src/billing/invoice.ts': 'export const invoice = 1\n',
          'src/search/index.ts': 'export const index = 1\n',
        },
        { 'src/search/index.ts': 'export const index = 2\n' }
      )
    )
    // The report counts the documents; the memory leaves the inventory out.
    expect(report.inventory).toBeDefined()
    expect(memory.features).toEqual([])
    expect(fromReport.nextNumber).toBe(1)
    expect(JSON.stringify(fromMemory)).toBe(JSON.stringify(fromReport))
  })

  it('gives the memory card of the report', async () => {
    const { report, memory } = await requestsOf(repositoryOf(BASE, CODE))
    expect(renderMemoryCard(memory)).toBe(renderMemoryCard(report))
  })
})
