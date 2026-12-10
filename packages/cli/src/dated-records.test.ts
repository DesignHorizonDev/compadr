import { createDriftReport } from '@compadr/engine'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import type { DraftSuggestion, DriftReport } from '@compadr/format'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildAcceptCorrection } from './accept-command.ts'
import { buildProposeCorrection } from './propose-command.ts'

// The tests run git on a fixture repository.
vi.setConfig({ testTimeout: 20_000 })

let fixture: FixtureRepo
let report: DriftReport

beforeAll(async () => {
  fixture = createFixtureRepo([
    {
      date: '2024-03-02T09:00:00Z',
      files: {
        'docs/adr/20240110-pool-the-connections.md':
          '# Pool the connections\n\n## Status\n\nAccepted\n\n## Decision\n\nOne pool.\n',
        'docs/adr/20240302-queue-the-jobs.md':
          '# Queue the jobs\n\n## Status\n\nProposed\n\n## Decision\n\nOne queue.\n',
        'src/queue.ts': '// @adr 20240302-queue-the-jobs\nexport {}\n',
      },
    },
  ])
  report = await createDriftReport(fixture.path, { generatorVersion: '0.0.0' })
})
afterAll(() => fixture.remove())

describe('the commands on records named by their date', () => {
  it('accepts a dated record under its name', async () => {
    const correction = await buildAcceptCorrection(
      fixture.path,
      report,
      { decision: 2, date: '2024-03-10' },
      file => Promise.resolve(fixture.git('show', `HEAD:${file}`))
    )
    expect(correction.title).toBe('docs(adr): accept 20240302-queue-the-jobs')
    expect(correction.body).toBe(
      `A person accepts 20240302-queue-the-jobs, proposed until commit ${report.repository.commit.slice(0, 8)}. 1 file of the code already cited it.`
    )
  })

  it('proposes a record named by the date of the day', () => {
    const suggestion = {
      kind: 'draft',
      provenance: { model: 'model-1', promptVersion: 'draft-1' },
      notNeeded: null,
      title: 'Cache the reports',
      rule: 'The server caches each report for one hour.',
      amends: [],
      supersedes: [],
      context: 'Reports are slow.',
      decision: [],
      consequences: 'Reports load faster.',
      codeRefs: [],
    } as unknown as DraftSuggestion
    const { correction, record } = buildProposeCorrection(
      fixture.path,
      report,
      suggestion,
      { base: null, head: report.repository.commit },
      null,
      '2024-04-05'
    )
    expect(record.path).toBe('docs/adr/20240405-cache-the-reports.md')
    expect(record.name).toBe('20240405-cache-the-reports')
    expect(correction.title).toBe(
      'docs(adr): propose 20240405-cache-the-reports'
    )
    expect(correction.body).toContain(
      'The assist service drafted 20240405-cache-the-reports from a diff'
    )
    expect(record.notes).toContain(
      `The record 20240405-cache-the-reports takes the date of the day, after the last record of ${report.repository.ref}: a pull request still open may use the same name.`
    )
  })
})
