import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  createFixtureRepo,
  type FixtureCommit,
  type FixtureRepo,
} from '@compadr/engine/testing'
import { locateInstalledWasm } from '@compadr/engine'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { KEPT_REPORTS, ReportCache } from './report-cache.ts'

const unavailable = () => {
  throw new Error('grammars unavailable')
}

describe('ReportCache', () => {
  let fixture: FixtureRepo | undefined
  afterAll(() => fixture?.remove())

  it('keeps no failed computation and reuses a report of the same commit', async () => {
    fixture = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/0001-a.md':
            '# 1. A\n\nStatus: accepted\n\nSee `src/a.ts:1`.\n',
          'src/a.ts': 'export function a() {}\n',
        },
      },
    ])
    // The grammars load for the reference that cites a line: the first
    // computation fails there, the next one finds them.
    let fail = true
    const cache = new ReportCache({
      repository: fixture.path,
      ref: 'HEAD',
      generatorVersion: '0.0.0',
      locateWasm: file => {
        if (fail) throw new Error('grammars unavailable')
        return locateInstalledWasm(file)
      },
    })
    await expect(cache.get()).rejects.toThrow('grammars unavailable')
    fail = false
    const report = await cache.get()
    expect(report.repository.ref).toBe('HEAD')
    expect(report.decisions).toHaveLength(1)
    expect(await cache.get()).toBe(report)
  })
})

describe('ReportCache on disk', () => {
  const fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-a.md':
          '# 1. A\n\nStatus: accepted\n\nSee `src/a.ts:1`.\n',
        'src/a.ts': 'export function a() {}\n',
      },
    },
  ])
  const cacheDir = mkdtempSync(join(tmpdir(), 'compadr-cache-'))
  afterAll(() => {
    fixture.remove()
    rmSync(cacheDir, { recursive: true, force: true })
  })
  const options = {
    repository: fixture.path,
    ref: 'HEAD',
    generatorVersion: '0.0.0',
    cacheDir,
  }
  const files = () =>
    readdirSync(cacheDir, { recursive: true, encoding: 'utf8' })
      .filter(name => name.endsWith('.json'))
      .map(name => join(cacheDir, name))

  it('reads the report of a commit already computed, without computing it', async () => {
    const first = await new ReportCache(options).get()
    expect(files()).toHaveLength(1)
    // The grammars are needed for the reference that cites a line: a second
    // server can answer only from the disk.
    const second = await new ReportCache({
      ...options,
      ref: 'main',
      locateWasm: unavailable,
    }).get()
    expect(second).toEqual({
      ...first,
      repository: { ...first.repository, ref: 'main' },
    })
  })

  it('computes again a report that does not match the schema', async () => {
    writeFileSync(files()[0]!, '{"schemaVersion":')
    const cache = new ReportCache({ ...options, locateWasm: unavailable })
    await expect(cache.get()).rejects.toThrow('grammars unavailable')
    const report = await new ReportCache(options).get()
    expect(report.decisions).toHaveLength(1)
  })

  it('does not read a report of another generator version', async () => {
    const cache = new ReportCache({
      ...options,
      generatorVersion: '0.0.1',
      locateWasm: unavailable,
    })
    await expect(cache.get()).rejects.toThrow('grammars unavailable')
  })

  it('removes old files of another key and old temporary files', async () => {
    const [kept] = files()
    const folder = join(kept!, '..')
    for (let i = 0; i < KEPT_REPORTS + 2; i++) {
      const old = join(folder, `${String(i).padStart(40, '0')}-x.json`)
      writeFileSync(old, '{}')
      utimesSync(old, new Date(2020, 0, 1 + i), new Date(2020, 0, 1 + i))
    }
    const stale = join(folder, 'old.json.1.tmp')
    const writing = join(folder, 'new.json.2.tmp')
    writeFileSync(stale, '{')
    writeFileSync(writing, '{')
    utimesSync(stale, new Date(2020, 0, 1), new Date(2020, 0, 1))
    await new ReportCache({ ...options, generatorVersion: '0.0.2' }).get()
    // A server of the version 0.0.0 may still run: its recent report stays.
    const left = files()
    expect(left).toHaveLength(2)
    expect(left).toContain(kept)
    // Another server may still be writing a recent temporary file.
    expect(readdirSync(folder).filter(name => name.endsWith('.tmp'))).toEqual([
      'new.json.2.tmp',
    ])
  })
})

describe('ReportCache on disk, by reference', () => {
  const COMMITS = KEPT_REPORTS + 2
  const fixture = createFixtureRepo(
    Array.from({ length: COMMITS }, (_, i): FixtureCommit => ({
      date: `2026-01-${String(10 + i)}T09:00:00Z`,
      files:
        i === 0 ? { 'docs/adr/0001-a.md': '# 1. A\n\nStatus: accepted\n' } : {},
    }))
  )
  const commits = fixture
    .git('rev-list', '--reverse', 'main')
    .trim()
    .split('\n')
  const cacheDir = mkdtempSync(join(tmpdir(), 'compadr-cache-'))
  afterEach(() => {
    vi.useRealTimers()
  })
  afterAll(() => {
    fixture.remove()
    rmSync(cacheDir, { recursive: true, force: true })
  })
  const options = {
    repository: fixture.path,
    generatorVersion: '0.0.0',
    cacheDir,
  }
  const reported = () =>
    readdirSync(cacheDir, { recursive: true, encoding: 'utf8' })
      .filter(name => name.endsWith('.json'))
      .map(name => basename(name).split('-')[0])
  const at = async (branch: string, commit: string) => {
    fixture.git('update-ref', `refs/heads/${branch}`, commit)
    return new ReportCache({ ...options, ref: branch }).get()
  }
  // The files written until now look old to the next write, and the
  // references were checked long ago.
  const hoursLater = (hours: number) => {
    vi.useFakeTimers({
      toFake: ['Date'],
      now: Date.now() + hours * 60 * 60 * 1000,
    })
  }

  it('keeps the reports of the reference while a branch moves', async () => {
    await new ReportCache({ ...options, ref: 'main' }).get()
    for (const commit of commits.slice(0, COMMITS - 2)) {
      await at('moving', commit)
    }
    hoursLater(1)
    await at('moving', commits[COMMITS - 2]!)
    // The branch keeps its last reports, and the reference keeps its own.
    expect(reported().sort()).toEqual(
      [
        ...commits.slice(COMMITS - 1 - KEPT_REPORTS, COMMITS - 1),
        commits.at(-1),
      ].sort()
    )
  })

  it('removes the reports of a branch that no longer exists', async () => {
    fixture.git('update-ref', '-d', 'refs/heads/moving')
    // The report of the next branch is computed, so that it is written.
    for (const name of readdirSync(cacheDir, {
      recursive: true,
      encoding: 'utf8',
    })) {
      if (basename(name).startsWith(`${commits[1]}-`)) {
        rmSync(join(cacheDir, name))
      }
    }
    hoursLater(2)
    await at('next', commits[1]!)
    expect(reported().sort()).toEqual([commits[1], commits.at(-1)].sort())
  })

  it('keeps a report that a reference read from the disk, once its writer goes', async () => {
    await at('writer', commits[2]!)
    // Another reference on the same commit reads the report from the disk.
    fixture.git('update-ref', 'refs/heads/followed', commits[2]!)
    await new ReportCache({
      ...options,
      ref: 'followed',
      locateWasm: unavailable,
    }).get()
    fixture.git('update-ref', '-d', 'refs/heads/writer')
    hoursLater(3)
    await at('another', commits[3]!)
    expect(reported()).toContain(commits[2])
  })

  it('lists the reports of two references written at once', async () => {
    hoursLater(4)
    await Promise.all([at('p', commits[4]!), at('q', commits[5]!)])
    const [list] = readdirSync(cacheDir, {
      recursive: true,
      encoding: 'utf8',
    }).filter(name => name.endsWith('.refs'))
    const references = JSON.parse(
      readFileSync(join(cacheDir, list!), 'utf8')
    ) as Record<string, string[]>
    expect(references.p).toEqual([commits[4]])
    expect(references.q).toEqual([commits[5]])
  })

  it('takes over a lock that a stopped server left', async () => {
    const [list] = readdirSync(cacheDir, {
      recursive: true,
      encoding: 'utf8',
    }).filter(name => name.endsWith('.refs'))
    const lock = join(cacheDir, `${list!}.lock`)
    writeFileSync(lock, '1')
    utimesSync(lock, new Date(2020, 0, 1), new Date(2020, 0, 1))
    await at('late', commits[0]!)
    expect(reported()).toContain(commits[0])
    expect(readdirSync(join(lock, '..'))).not.toContain(basename(lock))
  })
})
