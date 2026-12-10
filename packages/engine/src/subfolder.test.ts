import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createInventory } from './inventory.ts'
import { createDriftReport, readDecisionRecords } from './report.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

// A command that names a folder inside the repository reads the whole
// repository from its root, as if it named the root.

let fixture: FixtureRepo
let subfolder: string

beforeAll(() => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'compadr.yml': 'decisions:\n  dir: architecture/decisions\n',
        'architecture/decisions/0001-pool.md':
          '# ADR 0001: Pool\n\n## Status\n\nAccepted\n\n## Decision\n\nUse `packages/api/src/pool.ts`.\n',
        'packages/api/src/pool.ts': '// ADR-0001\nexport const pool = 1\n',
        'packages/web/src/page.ts': 'export const page = 1\n',
      },
    },
  ])
  subfolder = join(fixture.path, 'packages', 'web')
})
afterAll(() => fixture.remove())

const options = {
  generatorVersion: '0.0.0',
  now: new Date('2026-01-11T00:00:00Z'),
}

describe('a repository named by a folder inside it', () => {
  it('gives the report of the root, with the folder of compadr.yml', async () => {
    const fromRoot = await createDriftReport(fixture.path, options)
    const fromSubfolder = await createDriftReport(subfolder, options)
    expect(fromSubfolder).toEqual(fromRoot)
    expect(fromSubfolder.repository.adrDir).toBe('architecture/decisions')
    expect(fromSubfolder.decisions.map(d => d.file)).toEqual([
      'architecture/decisions/0001-pool.md',
    ])
    expect(fromSubfolder.citations.map(c => c.file)).toEqual([
      'packages/api/src/pool.ts',
    ])
    expect(fromSubfolder.repository.name).toBe(
      fixture.path.slice(fixture.path.lastIndexOf('/') + 1)
    )
  })

  it('reads --adr-dir from the root', async () => {
    const report = await createDriftReport(subfolder, {
      ...options,
      adrDir: 'architecture/decisions',
    })
    expect(report.decisions).toHaveLength(1)
  })

  it('reads the records and the inventory from the root', async () => {
    const records = await readDecisionRecords(subfolder)
    expect(records.decisions.map(d => d.number)).toEqual([1])
    const inventory = await createInventory(subfolder, options)
    const root = await createInventory(fixture.path, options)
    expect(inventory).toEqual(root)
  })
})

describe('a bare repository', () => {
  it('gives the report of its working tree', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'compadr-bare-'))
    const bare = join(parent, 'repository.git')
    try {
      execFileSync('git', ['clone', '-q', '--bare', fixture.path, bare])
      const named = { ...options, name: 'repository' }
      const fromBare = await createDriftReport(bare, named)
      const fromTree = await createDriftReport(fixture.path, named)
      expect(fromBare).toEqual(fromTree)
      expect(fromBare.decisions).toHaveLength(1)
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })
})
