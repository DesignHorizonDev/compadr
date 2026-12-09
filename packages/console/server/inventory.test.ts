import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { repositoryIds, repositoryReports } from './repository-reports.ts'

vi.setConfig({ testTimeout: 20_000 })

let fixture: FixtureRepo
let cacheDir: string
let id: string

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
  cacheDir = mkdtempSync(join(tmpdir(), 'compadr-cache-'))
  id = repositoryIds([fixture.path])[0]!
})

afterAll(() => {
  fixture.remove()
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('the inventory of a repository report', () => {
  it('lists the documents at the commit of the report, computed once', async () => {
    const reports = repositoryReports([
      {
        repository: fixture.path,
        ref: 'HEAD',
        generatorVersion: '0.0.0',
        cacheDir,
      },
    ])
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
})
