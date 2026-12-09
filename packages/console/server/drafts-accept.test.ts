// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDriftReport } from '@compadr/engine'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { consoleDrafts } from './drafts.ts'

// Each test runs git several times on a fixture repository. Under the load of
// the whole suite, a test can take more than the default 5 seconds.
vi.setConfig({ testTimeout: 20_000 })

let fixture: FixtureRepo
let cacheDir: string

beforeAll(() => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-queue.md':
          '# 1. Keep the jobs in a queue\n\n## Status\n\nAccepted\n',
        'docs/adr/0002-retry.md':
          '# 2. Retry the jobs\n\n## Status\n\nProposed\n',
        'docs/adr/0003-timeouts.md':
          '# 3. Time out the jobs\n\n## Status\n\nProposed\n',
        'src/queue.ts': '// ADR-0002\nexport const queue = []\n',
      },
    },
  ])
  fixture.git('config', 'user.name', 'Console Author')
  fixture.git('config', 'user.email', 'console@example.com')
  cacheDir = mkdtempSync(join(tmpdir(), 'compadr-cache-'))
})

afterAll(() => {
  fixture.remove()
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('the acceptance of a decision in a draft', () => {
  it('does not wait for a report of the tip that is still being computed', async () => {
    const commit = fixture.git('rev-parse', 'HEAD').trim()
    // The reports of the tips wait until the test releases them.
    let release = () => {}
    const gate = new Promise<void>(done => (release = done))
    const computed: string[] = []
    const drafts = consoleDrafts(
      [
        {
          id: 'app',
          repository: fixture.path,
          ref: 'HEAD',
          commit: () => Promise.resolve(commit),
        },
      ],
      {
        name: 'console',
        cacheDir,
        generatorVersion: '0.0.0',
        now: () => new Date('2026-12-09T10:00:00'),
        createReport: async (path, options) => {
          computed.push(options.ref ?? 'HEAD')
          await gate
          return createDriftReport(path, options)
        },
      }
    )

    // The first acceptance computes no report of the tip.
    await drafts.accept('app', { decision: 2 })
    expect(computed).toEqual([])

    // The page reads the report of the new tip, which takes its time.
    const report = drafts.report('app--draft.console')
    await vi.waitFor(() => expect(computed).toHaveLength(1))

    // A second acceptance meanwhile reads the records, and does not wait.
    const second = await drafts.accept('app', { decision: 3 })
    expect(second.commits.map(c => c.subject)).toEqual([
      'docs(adr): accept ADR 0002',
      'docs(adr): accept ADR 0003',
    ])
    expect(computed).toHaveLength(1)

    release()
    const first = await report
    expect(first?.decisions.map(d => [d.number, d.status])).toEqual([
      [1, 'accepted'],
      [2, 'accepted'],
      [3, 'proposed'],
    ])
  })
})
