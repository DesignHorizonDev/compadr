import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  DEFAULT_DECISIONS_DIR,
  ignoredFiles,
  resolveDecisionsFolder,
} from './decisions-folder.ts'
import { createDriftReport } from './report.ts'
import { nextSteps } from './next-steps.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

function source(files: Record<string, string>) {
  const read: string[] = []
  return {
    read,
    repo: {
      files: new Set(Object.keys(files)),
      read: (path: string) => {
        read.push(path)
        return Promise.resolve(files[path]!)
      },
    },
  }
}

describe('resolveDecisionsFolder', () => {
  it('keeps docs/adr without a setting or a usual folder', async () => {
    const { repo } = source({ 'src/main.ts': '' })
    expect(await resolveDecisionsFolder(repo)).toMatchObject({
      dir: DEFAULT_DECISIONS_DIR,
      source: 'default',
      configFile: null,
      config: { decisionsDir: null, problems: [] },
      notes: [],
    })
  })

  it('finds the first usual folder that holds a record', async () => {
    const { repo } = source({
      'docs/adr/template.md': '',
      'docs/decisions/0001-use-queues.md': '',
      'decisions/0001-other.md': '',
    })
    const folder = await resolveDecisionsFolder(repo)
    expect(folder.dir).toBe('docs/decisions')
    expect(folder.source).toBe('detected')
  })

  it('reads decisions.dir of the compadr.yml at the root', async () => {
    const { repo } = source({
      'compadr.yml': 'decisions:\n  dir: architecture/records\n',
      'docs/adr/0001-old.md': '',
    })
    const folder = await resolveDecisionsFolder(repo)
    expect(folder).toMatchObject({
      dir: 'architecture/records',
      source: 'config',
      configFile: 'compadr.yml',
      notes: [],
    })
  })

  it('lets the folder of the command win, and notes the difference', async () => {
    const { repo } = source({
      'compadr.yml': 'decisions:\n  dir: architecture/records\n',
    })
    const folder = await resolveDecisionsFolder(repo, './adr/')
    expect(folder.dir).toBe('adr')
    expect(folder.source).toBe('option')
    expect(folder.notes).toEqual([
      'compadr.yml: decisions.dir names architecture/records, but the records are read in adr, as the command asks',
    ])
  })

  it('reads the file at the root and not the one of the folder', async () => {
    const { repo, read } = source({
      'compadr.yml': 'rules:\n  policy: required\n',
      'docs/adr/compadr.yml': 'rules:\n  policy: derived\n',
      'docs/adr/0001-a.md': '',
    })
    const folder = await resolveDecisionsFolder(repo)
    expect(folder.config.rulePolicy).toBe('required')
    expect(folder.configFile).toBe('compadr.yml')
    expect(read).toEqual(['compadr.yml'])
    expect(folder.notes).toEqual([
      'compadr.yml exists at the root and in docs/adr: the file at the root applies, and docs/adr/compadr.yml is not read',
    ])
  })

  it('still reads the compadr.yml of the folder, without its decisions.dir', async () => {
    const { repo } = source({
      'docs/adr/compadr.yml':
        'decisions:\n  dir: elsewhere\nrules:\n  policy: derived\n',
      'docs/adr/0001-a.md': '',
    })
    const folder = await resolveDecisionsFolder(repo)
    expect(folder).toMatchObject({
      dir: 'docs/adr',
      configFile: 'docs/adr/compadr.yml',
      config: { rulePolicy: 'derived', decisionsDir: null, problems: [] },
      notes: [
        'docs/adr/compadr.yml: decisions.dir is read only in the compadr.yml at the root of the repository',
      ],
    })
  })
})

describe('ignoredFiles', () => {
  it('lists the files that are neither records nor files of Compadr', () => {
    const files = new Set([
      'docs/adr/0001-a.md',
      'docs/adr/README.md',
      'docs/adr/compadr.yml',
      'docs/adr/features.yml',
      'docs/adr/INDEX.md',
      'docs/adr/MAP.md',
      'docs/adr/template.md',
      'docs/adr/img/flow.png',
      'docs/guide.md',
    ])
    expect(ignoredFiles(files, 'docs/adr')).toEqual({
      count: 2,
      files: ['docs/adr/img/flow.png', 'docs/adr/template.md'],
    })
  })

  it('names the first files only', () => {
    const files = new Set(
      Array.from(
        { length: 60 },
        (_, i) => `adr/notes-${String(i).padStart(2, '0')}.txt`
      )
    )
    const ignored = ignoredFiles(files, 'adr')
    expect(ignored.count).toBe(60)
    expect(ignored.files).toHaveLength(50)
    expect(ignored.files[0]).toBe('adr/notes-00.txt')
  })
})

const RECORD = `# 1. Keep the jobs in a queue

Date: 2026-03-02

## Status

Accepted

## Decision

The queue lives in \`src/jobs/queue.ts\`.
`

describe('the report of a repository whose records are elsewhere', () => {
  let fixture: FixtureRepo
  beforeAll(() => {
    fixture = createFixtureRepo([
      {
        date: '2026-03-02T09:00:00Z',
        files: {
          'compadr.yml': 'decisions:\n  dir: architecture/records\n',
          'architecture/records/0001-queue.md': RECORD,
          'architecture/records/diagram.svg': '<svg/>',
          'src/jobs/queue.ts': 'export const queue = []\n',
        },
      },
    ])
  })
  afterAll(() => fixture.remove())

  it('reads the folder that compadr.yml names', async () => {
    const report = await createDriftReport(fixture.path, {
      generatorVersion: '0.0.0',
    })
    expect(report.repository.adrDir).toBe('architecture/records')
    expect(report.decisions.map(d => d.number)).toEqual([1])
    expect(report.decisionsFolder).toEqual({
      source: 'config',
      configFile: 'compadr.yml',
      ignored: { count: 1, files: ['architecture/records/diagram.svg'] },
      notes: [],
    })
  })

  it('names the folder and its origin in the first step of an empty folder', async () => {
    const report = await createDriftReport(fixture.path, {
      generatorVersion: '0.0.0',
      adrDir: 'docs/adr',
    })
    expect(report.decisions).toEqual([])
    expect(nextSteps(report)[0]!.data).toEqual({
      decisionsDir: 'docs/adr',
      decisionsDirSource: 'option',
      ignoredFiles: 0,
    })
  })
})
