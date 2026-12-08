// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DriftReport } from '@compadr/format'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { consoleDrafts } from './drafts.ts'

// Each test runs git several times on a fixture repository.
vi.setConfig({ testTimeout: 20_000 })

let fixture: FixtureRepo
let cacheDir: string
let main: string
let tip: string

beforeAll(() => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-mail.md':
          '# ADR 0001 — Mail sender\n\n- **Status:** Accepted\n',
        'src/mail.ts': 'export {}\n',
      },
    },
  ])
  fixture.git('config', 'user.name', 'Compadr')
  fixture.git('config', 'user.email', 'fixture@example.com')
  main = fixture.git('rev-parse', 'HEAD').trim()
  fixture.git('checkout', '-q', '-b', 'feat/receipts', 'main')
  writeFileSync(join(fixture.path, 'src/mail.ts'), 'export const a = 1\n')
  fixture.git('commit', '-q', '-am', 'receipts')
  tip = fixture.git('rev-parse', 'HEAD').trim()
  fixture.git('checkout', '-q', 'main')
  cacheDir = mkdtempSync(join(tmpdir(), 'compadr-propose-'))
})

afterAll(() => {
  fixture.remove()
  rmSync(cacheDir, { recursive: true, force: true })
})

/** The decisions that each correction received, and nothing written. */
async function propose(name: string, report?: DriftReport, adrDir?: string) {
  const drafts = consoleDrafts(
    [
      {
        id: 'repo',
        repository: fixture.path,
        ref: 'main',
        ...(adrDir === undefined ? {} : { adrDir }),
        commit: () => Promise.resolve(main),
      },
    ],
    { name: 'draft', cacheDir, generatorVersion: '0.0.0' }
  )
  let seen: DriftReport | undefined
  await expect(
    drafts.propose(
      'repo',
      { name, commit: tip, branch: 'feat/receipts', report },
      tipReport => {
        seen = tipReport
        return Promise.reject(new Error('stop'))
      }
    )
  ).rejects.toThrow('stop')
  return seen!
}

it('reuses the report of the branch at the commit where the draft starts', async () => {
  const computed = await propose('propose-a')
  expect(computed.repository.commit).toBe(tip)
  const known: DriftReport = {
    ...computed,
    repository: { ...computed.repository, ref: 'feat/receipts' },
    decisions: [],
  }
  const reused = await propose('propose-b', known)
  // A report computed again would list the decision of the repository.
  expect(computed.decisions).toHaveLength(1)
  expect(reused.decisions).toEqual([])
  expect(reused.repository.ref).not.toBe('feat/receipts')
})

it('computes the report when the one of the branch is for another commit', async () => {
  const computed = await propose('propose-c')
  const other: DriftReport = {
    ...computed,
    repository: { ...computed.repository, commit: main },
    decisions: [],
  }
  const seen = await propose('propose-d', other)
  expect(seen.repository.commit).toBe(tip)
  expect(seen.decisions).toHaveLength(1)
})

it('computes the report when the one of the branch reads another folder', async () => {
  const computed = await propose('propose-e', undefined, 'docs/adr')
  const other: DriftReport = {
    ...computed,
    repository: { ...computed.repository, adrDir: 'adr' },
    decisions: [],
  }
  const seen = await propose('propose-f', other, 'docs/adr')
  expect(seen.repository.adrDir).toBe('docs/adr')
  expect(seen.decisions).toHaveLength(1)
})
