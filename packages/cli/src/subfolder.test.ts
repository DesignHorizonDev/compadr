import { basename, join } from 'node:path'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { main } from './main.ts'

// The commands run git on a fixture repository.
vi.setConfig({ testTimeout: 20_000 })

let fixture: FixtureRepo
let subfolder: string

beforeAll(() => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-billing.md': [
          '# 1. Billing',
          '',
          'Status: Accepted',
          '',
          '## Decision',
          '',
          'Charges go through `server/billing/charge.ts`.',
          '',
        ].join('\n'),
        'server/billing/charge.ts': '// ADR-0001\nexport {}\n',
        'web/app.ts': 'export {}\n',
      },
    },
  ])
  subfolder = join(fixture.path, 'web')
})

afterAll(() => fixture.remove())

async function run(argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, {
    out: line => out.push(line),
    err: line => err.push(line),
  })
  return { code, out, err: err.join('\n') }
}

describe('a command on a folder inside the repository', () => {
  it('reads the whole repository from its root', async () => {
    const root = await run(['coverage', fixture.path])
    const inside = await run(['coverage', subfolder])
    expect(inside.code).toBe(0)
    expect(inside.out).toEqual(root.out)
    expect(inside.out).toContain(
      '  strong   server/billing  1/1 files, 1 cross-checked  ADR-0001'
    )
  })

  it('reads the file paths from the root', async () => {
    const { code, out } = await run([
      'decisions',
      subfolder,
      'server/billing/charge.ts',
    ])
    expect(code).toBe(0)
    expect(out.join('\n')).toContain('ADR-0001  Billing')
  })

  it('names the repository, not the subfolder, in the plan of features', async () => {
    const { code, out } = await run(['features', subfolder])
    expect(code).toBe(0)
    expect(out[0]).toMatch(
      new RegExp(`^# Features of ${basename(fixture.path)} at [0-9a-f]{8},`)
    )
  })

  it('checks the records of the root', async () => {
    const { code, err } = await run(['check', subfolder])
    expect(code).toBe(0)
    expect(err).not.toContain('no decision record')
  })
})
