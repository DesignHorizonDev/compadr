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

  it('starts a template from a document, with its text under the context', () => {
    const correction = buildInitCorrection(fixture.path, report, {
      kind: 'template',
      today: '2026-12-08',
      start: {
        kind: 'document',
        path: 'docs/architecture/auth.md',
        text: '# 3. Authentication of the API\n\nTokens expire after an hour.\n\n## Sessions\n\nThe web keeps no session.\n\n```md\n# not a heading\n```\n',
      },
    })
    const file = 'docs/adr/0001-authentication-of-the-api.md'
    expect([...correction.files.keys()]).toEqual([file])
    const record = correction.files.get(file)!
    expect(record).toContain('# 1. Authentication of the API\n')
    expect(record).toContain('## Status\n\nProposed\n')
    expect(record).toContain(
      'This record starts from `docs/architecture/auth.md`.'
    )
    expect(record).toContain('Tokens expire after an hour.')
    // The headings of the document go two levels down, and a fence keeps
    // its text.
    expect(record).toContain('#### Sessions')
    expect(record).toContain('```md\n# not a heading\n```')
    expect(record.match(/^## /gm)).toHaveLength(4)
    expect(correction.body).toContain('copies `docs/architecture/auth.md`')
  })

  it('names the record after the file of a document without a heading', () => {
    const correction = buildInitCorrection(fixture.path, report, {
      kind: 'template',
      today: '2026-12-08',
      start: {
        kind: 'document',
        path: 'docs/Storage_choice.md',
        text: 'S3.\n',
      },
    })
    expect([...correction.files.keys()]).toEqual([
      'docs/adr/0001-storage-choice.md',
    ])
  })

  it('starts a template from a number that the code cites without a record', () => {
    const cited: DriftReport = {
      ...report,
      signals: [
        ...report.signals,
        ...['src/web/page.ts', 'src/jobs/queue.ts', 'src/web/page.ts'].map(
          (file, line) => ({
            type: 'unknown-decision-cited' as const,
            level: 'broken' as const,
            id: `unknown-decision-cited:0005:${file}:${line + 1}`,
            decision: 5,
            file,
            line: line + 1,
          })
        ),
      ],
    }
    const correction = buildInitCorrection(fixture.path, cited, {
      kind: 'template',
      today: '2026-12-08',
      start: { kind: 'number', number: 5 },
    })
    const file = 'docs/adr/0005-decision-cited-by-the-code.md'
    expect([...correction.files.keys()]).toEqual([file])
    const record = correction.files.get(file)!
    expect(record).toContain('# 5. Decision cited by the code\n')
    expect(record).toContain(
      'The code cites ADR-0005 in `src/jobs/queue.ts`, `src/web/page.ts`.'
    )
    expect(() =>
      buildInitCorrection(fixture.path, cited, {
        kind: 'template',
        today: '2026-12-08',
        start: { kind: 'number', number: 6 },
      })
    ).toThrow(InitCommandError)
  })
})
