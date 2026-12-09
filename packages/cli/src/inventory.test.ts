import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { InventorySchema } from '@compadr/format'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { main } from './main.ts'

let fixture: FixtureRepo
let empty: FixtureRepo

const numbered = (n: number) =>
  Array.from(
    { length: n },
    (_, i) => `## ${i + 1}. Part ${i + 1}\n\nThe service must keep it.\n`
  ).join('\n')

beforeAll(() => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'README.md': '# Shop\n\nHow to run the shop.\n',
        'CONTRIBUTING.md': '# Contributing\n',
        'docs/appendix-h.md': `# Appendix H: Sync\n\nStatus: Approved\n\n${numbered(3)}`,
        'docs/exploration-01.md': '# Exploration 01\n\nStatus: proposed\n',
        'CHANGELOG.md': '# Changelog\n',
        'server/sync/queue.ts':
          '// Appendix H §2 and Appendix H §7.\n// See docs/old.md\nexport {}\n',
      },
    },
  ])
  empty = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: { 'README.md': '# Shop\n', 'src/app.ts': 'export {}\n' },
    },
  ])
})

afterAll(() => {
  fixture.remove()
  empty.remove()
})

async function run(argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, {
    out: line => out.push(line),
    err: line => err.push(line),
  })
  return { code, out, err }
}

const nameOf = (repo: FixtureRepo) =>
  repo.path.slice(repo.path.lastIndexOf('/') + 1)

describe('compadr inventory', () => {
  it('lists the probable decisions and the drafts, and counts the rest', async () => {
    const status = fixture.git('status', '--porcelain', '--ignored')
    const { code, out, err } = await run(['inventory', fixture.path])
    expect(fixture.git('status', '--porcelain', '--ignored')).toBe(status)
    expect(code).toBe(0)
    expect(err).toEqual([])
    const commit = fixture.git('rev-parse', 'HEAD').trim().slice(0, 8)
    expect(out).toEqual([
      `Documents of ${nameOf(fixture)} outside docs/adr (commit ${commit}): 4, and 1 release note counted apart.`,
      '',
      'Probable decisions (1)',
      '  docs/appendix-h.md  (status: Approved; cited 2 times in 1 code file (server/sync), sections §2 §7)',
      '',
      'Drafts (1)',
      '  docs/exploration-01.md  (status: proposed)',
      '',
      'Guides (1)',
      '  compadr inventory --all lists them.',
      '',
      'Working rules (1)',
      '  compadr inventory --all lists them.',
      '',
      'Broken citations (2)',
      '  server/sync/queue.ts:1  Appendix H §7: docs/appendix-h.md has no heading with this number',
      '  server/sync/queue.ts:2  docs/old.md: no file of the repository has this path',
    ])
  })

  it('lists every class with --all', async () => {
    const { out } = await run(['inventory', fixture.path, '--all'])
    expect(out).toContain('  README.md')
    expect(out).toContain('  CONTRIBUTING.md')
  })

  it('writes the inventory as JSON', async () => {
    const { code, out } = await run(['inventory', fixture.path, '--json'])
    expect(code).toBe(0)
    const inventory = InventorySchema.parse(JSON.parse(out.join('\n')))
    expect(inventory.documents.map(d => d.class)).toEqual([
      'probable-decision',
      'draft',
      'guide',
      'working-rules',
    ])
    expect(inventory.brokenCitations).toHaveLength(2)
  })

  it('says when no document looks like it holds decisions', async () => {
    const { code, out } = await run(['inventory', empty.path])
    expect(code).toBe(0)
    expect(out.at(-1)).toBe(
      'No document looks like it holds decisions. To write a first record, run compadr init.'
    )
  })

  it('needs one repository', async () => {
    const { code, err } = await run(['inventory'])
    expect(code).toBe(2)
    expect(err[0]).toBe(
      'compadr inventory: inventory needs exactly one repository'
    )
  })
})
