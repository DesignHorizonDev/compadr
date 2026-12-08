import { createDriftReport } from '@compadr/engine'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import type { DriftReport } from '@compadr/format'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildInitCorrection, InitCommandError } from './drafts.ts'

let fixture: FixtureRepo
let report: DriftReport

beforeAll(async () => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/README.md': 'The records of the team.\n',
        'src/jobs/queue.ts': 'export const queue = []\n',
        'src/jobs/worker.ts': 'export function work() {}\n',
        'src/web/page.ts': 'export const page = 1\n',
      },
    },
  ])
  report = await createDriftReport(fixture.path, { generatorVersion: '0.0.0' })
})
afterAll(() => fixture.remove())

// The console builds the first record through @compadr/cli/drafts, as the
// command line does.
describe('buildInitCorrection', () => {
  it('writes a proposed template that cites the largest zone without decision', () => {
    const correction = buildInitCorrection(fixture.path, report, {
      kind: 'template',
      today: '2026-12-08',
    })
    expect(correction.branch).toBe(
      `compadr/init-${report.repository.commit.slice(0, 8)}`
    )
    expect([...correction.files.keys()]).toEqual([
      'docs/adr/0001-first-decision.md',
    ])
    const record = correction.files.get('docs/adr/0001-first-decision.md')!
    expect(record).toContain('# 1. First decision about `src/jobs`')
    expect(record).toContain('Date: 2026-12-08')
    expect(record).toContain('## Status\n\nProposed\n')
  })

  it('writes the first record of adr-tools, accepted', () => {
    const correction = buildInitCorrection(fixture.path, report, {
      kind: 'classic',
      today: '2026-12-08',
    })
    const record = correction.files.get(
      'docs/adr/0001-record-architecture-decisions.md'
    )!
    expect(record).toContain('## Status\n\nAccepted\n')
    expect(correction.title).toBe('docs(adr): record architecture decisions')
  })

  it('refuses a folder that holds a record', () => {
    const filled: DriftReport = {
      ...report,
      decisions: [{ ...({} as DriftReport['decisions'][number]), number: 1 }],
    }
    expect(() =>
      buildInitCorrection(fixture.path, filled, {
        kind: 'template',
        today: '2026-12-08',
      })
    ).toThrow(
      new InitCommandError(
        'docs/adr already holds 1 decision record, and Compadr writes the first record only in a folder without records'
      )
    )
  })
})
