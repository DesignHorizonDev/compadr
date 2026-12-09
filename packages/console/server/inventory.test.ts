import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { repositoryIds, repositoryReports } from './repository-reports.ts'

vi.setConfig({ testTimeout: 20_000 })

let fixture: FixtureRepo
let cacheDir: string
let id: string
let branchCommit: string

beforeAll(() => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'rfcs/0012-cache.md':
          '# RFC 12: cache\n\nStatus: Accepted\n\n## 1. Rule\n\nThe cache keeps one hour of answers.\n',
        'docs/install.md': '# Install\n\nRun the installer.\n',
        'src/cache.ts':
          '// RFC 12 sets the duration.\nexport const hour = 3600\n',
      },
    },
  ])
  fixture.git('config', 'user.name', 'Draft Author')
  fixture.git('config', 'user.email', 'draft@example.com')
  // A branch that adds a design and the code that cites it.
  fixture.git('checkout', '-q', '-b', 'feat/queue')
  mkdirSync(join(fixture.path, 'rfcs'), { recursive: true })
  writeFileSync(
    join(fixture.path, 'rfcs/0013-queue.md'),
    '# RFC 13: queue\n\nStatus: Accepted\n\n## 1. Rule\n\nThe queue keeps one hundred jobs.\n'
  )
  writeFileSync(
    join(fixture.path, 'src/queue.ts'),
    '// RFC 13 sets the size.\nexport const size = 100\n'
  )
  fixture.git('add', '--', 'rfcs/0013-queue.md', 'src/queue.ts')
  fixture.git('commit', '-q', '-m', 'queue')
  branchCommit = fixture.git('rev-parse', 'HEAD').trim()
  fixture.git('checkout', '-q', '-')
  cacheDir = mkdtempSync(join(tmpdir(), 'compadr-cache-'))
  id = repositoryIds([fixture.path])[0]!
})

afterAll(() => {
  fixture.remove()
  rmSync(cacheDir, { recursive: true, force: true })
})

const reportsOf = () =>
  repositoryReports(
    [
      {
        repository: fixture.path,
        ref: 'HEAD',
        generatorVersion: '0.0.0',
        cacheDir,
      },
    ],
    { drafts: { name: 'review', cacheDir } }
  )

describe('the inventory of a repository report', () => {
  it('lists the documents at the commit of the report, computed once', async () => {
    const reports = reportsOf()
    const report = await reports.get(id)
    const inventory = await reports.inventory(id)
    expect(inventory?.repository.commit).toBe(report?.repository.commit)
    expect(
      inventory?.documents.map(d => [d.path, d.class, d.citations.count])
    ).toEqual([
      ['rfcs/0012-cache.md', 'probable-decision', 1],
      ['docs/install.md', 'guide', 0],
    ])
    expect(await reports.inventory(id)).toBe(inventory)
    expect(await reports.inventory('nope')).toBeUndefined()
  })

  it('lists the documents at the commit of a branch report', async () => {
    const reports = reportsOf()
    const { changes } = await reports.reviews()
    const change = changes.find(c => c.branch === 'feat/queue')!
    const inventory = await reports.inventory(change.reportId)
    expect(inventory?.repository.commit).toBe(branchCommit)
    expect(inventory?.documents.map(d => [d.path, d.citations.count])).toEqual([
      ['rfcs/0012-cache.md', 1],
      ['rfcs/0013-queue.md', 1],
      ['docs/install.md', 0],
    ])
  })

  it('gives no inventory for the report of a draft', async () => {
    const reports = reportsOf()
    const draft = await reports.drafts!.init(id, { kind: 'template' })
    expect(draft.reportId).not.toBeNull()
    expect(reports.drafts!.isDraftReport(draft.reportId!)).toBe(true)
    expect(await reports.inventory(draft.reportId!)).toBeUndefined()
  })
})
