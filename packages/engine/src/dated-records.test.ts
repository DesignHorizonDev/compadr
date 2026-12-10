import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NEXT_STEP_KINDS, type DriftReport } from '@compadr/format'
import { numberDatedRecords } from './decisions-folder.ts'
import { nextSteps } from './next-steps.ts'
import { citedDecisions } from './read-corpus.ts'
import { createDriftReport } from './report.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

const NOW = new Date('2026-12-10T00:00:00Z')

async function reportOf(fixture: FixtureRepo): Promise<DriftReport> {
  return createDriftReport(fixture.path, {
    name: 'fixture',
    generatorVersion: '0.0.0',
    now: NOW,
  })
}

describe('numberDatedRecords', () => {
  it('ranks the dated records by date, then by name, from 1', () => {
    const { byFile, byName } = numberDatedRecords([
      'docs/adr/20240302-queue.md',
      'docs/adr/20240110-pool.md',
      'docs/adr/2024-01-10-cache.md',
    ])
    expect([...byFile]).toEqual([
      ['docs/adr/2024-01-10-cache.md', 1],
      ['docs/adr/20240110-pool.md', 2],
      ['docs/adr/20240302-queue.md', 3],
    ])
    expect(byName.get('20240110-pool')).toBe(2)
  })

  it('gives the dated records the ranks after the highest number', () => {
    const { byFile } = numberDatedRecords([
      'docs/adr/0001-first.md',
      'docs/adr/0007-seventh.md',
      'docs/adr/20240110-pool.md',
    ])
    expect([...byFile]).toEqual([['docs/adr/20240110-pool.md', 8]])
  })

  it('moves the ranks after a record added with an older date', () => {
    const before = numberDatedRecords(['a/20240302-queue.md'])
    const after = numberDatedRecords([
      'a/20240302-queue.md',
      'a/20230101-older.md',
    ])
    expect(before.byName.get('20240302-queue')).toBe(1)
    expect(after.byName.get('20240302-queue')).toBe(2)
  })
})

describe('citedDecisions with records named by their date', () => {
  const names = new Map([
    ['20240110-pool', 1],
    ['20240302-queue', 2],
  ])

  it('reads the name of a record, once per line', () => {
    expect(
      citedDecisions('// @adr 20240110-pool, see 20240110-pool.md', names)
    ).toEqual([1])
  })

  it('reads ADR-n only for a number that no dated record carries', () => {
    expect(citedDecisions('ADR-2 and ADR-12', names)).toEqual([12])
  })

  it('leaves out a name that no record carries', () => {
    expect(citedDecisions('// @adr 20991231-unknown', names)).toEqual([])
  })
})

describe('a repository of records named by their date', () => {
  let fixture: FixtureRepo
  let report: DriftReport

  beforeAll(async () => {
    fixture = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/index.md': '# Architecture decisions\n',
          'docs/adr/template.md': '# Title\n\n- Status: draft\n',
          'docs/adr/20240110-pool-the-connections.md':
            '# Pool the connections\n\n- Status: accepted\n- Date: 2024-01-10\n\n## Decision\n\nThe pool lives in `server/pool.ts`.\n',
          'docs/adr/20240302-queue-the-jobs.md':
            '# Queue the jobs\n\n- Status: superseded by [2024-06-01-stream-the-jobs](2024-06-01-stream-the-jobs.md)\n- Date: 2024-03-02\n',
          'docs/adr/2024-06-01-stream-the-jobs.md':
            '# Stream the jobs\n\n- Status: accepted\n- Date: 2024-06-01\n',
          'server/pool.ts':
            'export function createPool() {}\n// @adr 20240110-pool-the-connections\n// ADR-2 is not a citation here.\n',
        },
      },
    ])
    report = await reportOf(fixture)
  })

  afterAll(() => fixture.remove())

  it('reads each record with its rank and its name', () => {
    expect(
      report.decisions.map(({ number, name, status }) => ({
        number,
        name,
        status,
      }))
    ).toEqual([
      { number: 1, name: '20240110-pool-the-connections', status: 'accepted' },
      { number: 2, name: '20240302-queue-the-jobs', status: 'superseded' },
      { number: 3, name: '2024-06-01-stream-the-jobs', status: 'accepted' },
    ])
  })

  it('reads a replacement written as a link to the file', () => {
    expect(report.decisions[1]!.supersededBy).toEqual([3])
  })

  it('reads a citation of the code by the name of the record', () => {
    expect(
      report.citations.map(({ file, line, decision }) => ({
        file,
        line,
        decision,
      }))
    ).toEqual([{ file: 'server/pool.ts', line: 2, decision: 1 }])
  })

  it('asks for no first decision', () => {
    expect(nextSteps(report).map(step => step.kind)).not.toContain(
      NEXT_STEP_KINDS.writeFirstDecision
    )
  })
})

// The identifier of a commit depends on the git settings of the machine,
// such as a signature: the comparison leaves it out.
function withoutCommits(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value).replace(/\b[0-9a-f]{40}\b/g, '<commit>')
  )
}

describe('a repository of numbered records', () => {
  let fixture: FixtureRepo

  beforeAll(() => {
    fixture = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/README.md':
            '| ADR | Status |\n|---|---|\n| 0001 | Accepted |\n',
          'docs/adr/template.md': '# ADR-00NN — Title\n',
          'docs/adr/0001-pool.md':
            '# ADR 0001 — Pool the connections\n\n- **Status:** Accepted\n- **Date:** 2026-01-10\n\n## Decision\n\nThe pool lives in `server/pool.ts` and uses `createPool`.\n',
          'docs/adr/0002-queue.md':
            '# ADR 0002 — Queue the jobs\n\n- **Status:** Superseded by ADR-0003\n\nSee `server/jobs`.\n',
          'docs/adr/0003-stream.md':
            '# ADR 0003 — Stream the jobs\n\n- **Status:** Accepted\n- Amends ADR-0001\n',
          'server/pool.ts':
            'export function createPool() {}\n// ADR-0001: one pool per process.\n',
          'server/jobs/queue.ts':
            '// ADR 2, ADR-0003\nexport const QUEUE = 1\n',
          'docs/guide.md': 'Read ADR 3 before adding a job.\n',
        },
      },
    ])
  })

  afterAll(() => fixture.remove())

  // The expected report was written by the engine before it read the records
  // named by their date: a numbered repository keeps the same report.
  it('gives the same report as before', async () => {
    const report = await reportOf(fixture)
    const expected: unknown = JSON.parse(
      readFileSync(
        new URL('./testing/numbered-report.json', import.meta.url),
        'utf8'
      )
    )
    expect(withoutCommits(report)).toStrictEqual(withoutCommits(expected))
  })
})
