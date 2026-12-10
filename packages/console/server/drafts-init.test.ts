// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { InitCommandError } from '@compadr/cli/drafts'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { consoleDrafts } from './drafts.ts'

// Each test runs git several times on a fixture repository.
vi.setConfig({ testTimeout: 20_000 })

let empty: FixtureRepo
let recorded: FixtureRepo
let cacheDir: string

beforeAll(() => {
  empty = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'src/mail.ts': '// ADR-0005\nexport {}\n',
        'docs/architecture/mail.md':
          '# Mail sender\n\nThe API sends mail through one queue.\n',
      },
    },
  ])
  recorded = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-mail.md':
          '# ADR 0001 — Mail sender\n\n- **Status:** Accepted\n',
        'src/mail.ts': 'export {}\n',
      },
    },
  ])
  for (const fixture of [empty, recorded]) {
    fixture.git('config', 'user.name', 'Compadr')
    fixture.git('config', 'user.email', 'fixture@example.com')
  }
  cacheDir = mkdtempSync(join(tmpdir(), 'compadr-init-'))
})

afterAll(() => {
  empty.remove()
  recorded.remove()
  rmSync(cacheDir, { recursive: true, force: true })
})

function draftsOf(fixture: FixtureRepo) {
  const commit = fixture.git('rev-parse', 'HEAD').trim()
  return consoleDrafts(
    [
      {
        id: 'repo',
        repository: fixture.path,
        ref: 'main',
        adrDir: 'docs/adr',
        commit: () => Promise.resolve(commit),
      },
    ],
    {
      name: 'draft',
      cacheDir,
      generatorVersion: '0.0.0',
      now: () => new Date(2026, 11, 8, 10),
    }
  )
}

it('writes the template of a first record in a draft, dated today', async () => {
  const drafts = draftsOf(empty)
  const state = await drafts.init('repo', { kind: 'template' })
  expect(state.commits).toHaveLength(1)
  const patch = await drafts.patch('repo', state.name)
  expect(patch?.patch).toContain('docs/adr/0001-first-decision.md')
  expect(patch?.patch).toContain('Date: 2026-12-08')
  expect(patch?.patch).toContain('Proposed')
})

it('refuses a folder that holds a record, and leaves no draft', async () => {
  const drafts = draftsOf(recorded)
  await expect(drafts.init('repo', { kind: 'classic' })).rejects.toThrow(
    InitCommandError
  )
  expect((await drafts.state('repo'))?.commits).toEqual([])
})

it('refuses a kind of record that it does not know', () => {
  const drafts = draftsOf(empty)
  expect(() =>
    drafts.init('repo', { kind: 'other' as 'classic', draft: 'x' })
  ).toThrow('kind must be template or classic')
})

it('starts a template from a document of the repository', async () => {
  const drafts = draftsOf(empty)
  const state = await drafts.init('repo', {
    kind: 'template',
    start: { document: 'docs/architecture/mail.md' },
    draft: 'from-document',
  })
  const patch = await drafts.patch('repo', state.name)
  expect(patch?.patch).toContain('docs/adr/0001-mail-sender.md')
  expect(patch?.patch).toContain('+The API sends mail through one queue.')
})

it('starts a template from a number that the code cites without a record', async () => {
  const drafts = draftsOf(empty)
  const state = await drafts.init('repo', {
    kind: 'template',
    start: { number: 5 },
    draft: 'from-number',
  })
  const patch = await drafts.patch('repo', state.name)
  expect(patch?.patch).toContain('docs/adr/0005-decision-cited-by-the-code.md')
  expect(patch?.patch).toContain('The code cites ADR-0005 in `src/mail.ts`.')
})

it('refuses a start that is not a document or a cited number', async () => {
  const drafts = draftsOf(empty)
  for (const start of [
    { document: '../outside.md' },
    { document: '/etc/hosts.md' },
    { document: 'src/mail.ts' },
    { number: 0 },
    { other: 'x' },
  ]) {
    // The server checks the request before it reads the repository.
    expect(() =>
      drafts.init('repo', { kind: 'template', start } as never)
    ).toThrow(/start/)
  }
  expect(() =>
    drafts.init('repo', {
      kind: 'classic',
      start: { number: 5 },
    })
  ).toThrow('only a template takes a start')
  await expect(
    drafts.init('repo', {
      kind: 'template',
      start: { document: 'docs/missing.md' },
    })
  ).rejects.toThrow('docs/missing.md is not a file of the repository')
  await expect(
    drafts.init('repo', {
      kind: 'template',
      start: { document: 'docs/adr/0001-first.md' },
    })
  ).rejects.toThrow(/folder of the records/)
  await expect(
    drafts.init('repo', { kind: 'template', start: { number: 6 } })
  ).rejects.toThrow(InitCommandError)
})
