import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from './main.ts'
import {
  CHECK_INTERVAL_MS,
  checksForUpdate,
  defaultCacheDir,
  isNewer,
  updateNotice,
  withUpdateCheck,
  type LatestVersionFetcher,
  type UpdateCheckOptions,
} from './update-check.ts'

const NOW = 1_800_000_000_000

function cacheDir(): string {
  return mkdtempSync(join(tmpdir(), 'compadr-update-'))
}

function registry(latest: string | undefined) {
  const calls: AbortSignal[] = []
  const fetchLatest: LatestVersionFetcher = signal => {
    calls.push(signal)
    return Promise.resolve(latest)
  }
  return { calls, fetchLatest }
}

async function runChecked(
  overrides: Partial<UpdateCheckOptions>,
  code = 0
): Promise<{ code: number; err: string[] }> {
  const err: string[] = []
  const result = await withUpdateCheck(
    {
      argv: ['drift', '.'],
      current: '0.4.4',
      env: {},
      interactive: true,
      cacheDir: cacheDir(),
      now: () => NOW,
      fetchLatest: registry(undefined).fetchLatest,
      err: line => err.push(line),
      ...overrides,
    },
    () => Promise.resolve(code)
  )
  return { code: result, err }
}

describe('isNewer', () => {
  it('compares the three numbers of a release', () => {
    expect(isNewer('0.5.0', '0.4.4')).toBe(true)
    expect(isNewer('0.4.10', '0.4.9')).toBe(true)
    expect(isNewer('1.0.0', '0.9.9')).toBe(true)
    expect(isNewer('0.4.4', '0.4.4')).toBe(false)
    expect(isNewer('0.4.3', '0.4.4')).toBe(false)
  })

  it('never compares a prerelease', () => {
    expect(isNewer('0.5.0-beta.1', '0.4.4')).toBe(false)
    expect(isNewer('0.5.0', '0.5.0-beta.1')).toBe(false)
    expect(isNewer('latest', '0.4.4')).toBe(false)
  })
})

describe('checksForUpdate', () => {
  it('checks on a terminal', () => {
    expect(checksForUpdate(['drift', '.'], {}, true)).toBe(true)
    expect(checksForUpdate([], {}, true)).toBe(true)
  })

  it('never checks outside a terminal or in CI', () => {
    expect(checksForUpdate(['drift', '.'], {}, false)).toBe(false)
    expect(checksForUpdate(['drift', '.'], { CI: 'true' }, true)).toBe(false)
  })

  it('checks when CI is set to false', () => {
    expect(checksForUpdate(['drift', '.'], { CI: 'false' }, true)).toBe(true)
  })

  it('never checks when a variable turns it off', () => {
    expect(
      checksForUpdate(['drift', '.'], { COMPADR_NO_UPDATE_CHECK: '1' }, true)
    ).toBe(false)
    expect(
      checksForUpdate(['drift', '.'], { NO_UPDATE_NOTIFIER: '1' }, true)
    ).toBe(false)
  })

  it('never checks for mcp, console, portal and update', () => {
    expect(checksForUpdate(['mcp', '.'], {}, true)).toBe(false)
    expect(checksForUpdate(['console', '.'], {}, true)).toBe(false)
    expect(checksForUpdate(['portal'], {}, true)).toBe(false)
    expect(checksForUpdate(['update'], {}, true)).toBe(false)
  })

  it('never checks with a JSON output', () => {
    expect(checksForUpdate(['x', '--json'], {}, true)).toBe(false)
    expect(checksForUpdate(['x', '--format', 'json'], {}, true)).toBe(false)
    expect(checksForUpdate(['x', '--format=json'], {}, true)).toBe(false)
  })
})

describe('withUpdateCheck', () => {
  it('prints one line after the command when a newer version exists', async () => {
    const { code, err } = await runChecked(
      { fetchLatest: registry('0.5.0').fetchLatest },
      3
    )
    expect(code).toBe(3)
    expect(err).toEqual([updateNotice('0.5.0', '0.4.4')])
    expect(err[0]).toBe(
      'Compadr 0.5.0 is available (installed: 0.4.4). Update with npm install --save-dev @compadr/cli@latest. COMPADR_NO_UPDATE_CHECK=1 turns off this check.'
    )
  })

  it('prints nothing when the version is the latest', async () => {
    const { err } = await runChecked({
      fetchLatest: registry('0.4.4').fetchLatest,
    })
    expect(err).toEqual([])
  })

  it('prints nothing when the registry does not answer', async () => {
    const { err } = await runChecked({
      fetchLatest: registry(undefined).fetchLatest,
    })
    expect(err).toEqual([])
  })

  it('asks the registry at most once a day', async () => {
    const folder = cacheDir()
    const first = registry('0.5.0')
    await runChecked({ cacheDir: folder, fetchLatest: first.fetchLatest })
    expect(first.calls).toHaveLength(1)
    expect(
      JSON.parse(readFileSync(join(folder, 'update-check.json'), 'utf8'))
    ).toEqual({ checkedAt: NOW, latest: '0.5.0' })

    const second = registry('0.6.0')
    const { err } = await runChecked({
      cacheDir: folder,
      now: () => NOW + CHECK_INTERVAL_MS - 1,
      fetchLatest: second.fetchLatest,
    })
    expect(second.calls).toHaveLength(0)
    expect(err).toEqual([updateNotice('0.5.0', '0.4.4')])

    const third = registry('0.6.0')
    const next = await runChecked({
      cacheDir: folder,
      now: () => NOW + CHECK_INTERVAL_MS,
      fetchLatest: third.fetchLatest,
    })
    expect(third.calls).toHaveLength(1)
    expect(next.err).toEqual([updateNotice('0.6.0', '0.4.4')])
  })

  it('keeps the last answer when the registry fails', async () => {
    const folder = cacheDir()
    writeFileSync(
      join(folder, 'update-check.json'),
      JSON.stringify({
        checkedAt: NOW - 2 * CHECK_INTERVAL_MS,
        latest: '0.5.0',
      })
    )
    const { err } = await runChecked({
      cacheDir: folder,
      fetchLatest: registry(undefined).fetchLatest,
    })
    expect(err).toEqual([updateNotice('0.5.0', '0.4.4')])
    expect(
      JSON.parse(readFileSync(join(folder, 'update-check.json'), 'utf8'))
    ).toEqual({ checkedAt: NOW, latest: '0.5.0' })
  })

  it('waits a day after a registry that does not answer', async () => {
    const folder = cacheDir()
    const first = registry(undefined)
    await runChecked({ cacheDir: folder, fetchLatest: first.fetchLatest })
    expect(first.calls).toHaveLength(1)
    const second = registry('0.5.0')
    const { err } = await runChecked({
      cacheDir: folder,
      now: () => NOW + CHECK_INTERVAL_MS - 1,
      fetchLatest: second.fetchLatest,
    })
    expect(second.calls).toHaveLength(0)
    expect(err).toEqual([])
  })

  it('ignores a cache file that it cannot read', async () => {
    const folder = cacheDir()
    writeFileSync(join(folder, 'update-check.json'), 'not json')
    const remote = registry('0.4.4')
    const { err } = await runChecked({
      cacheDir: folder,
      fetchLatest: remote.fetchLatest,
    })
    expect(remote.calls).toHaveLength(1)
    expect(err).toEqual([])
  })

  it('does not wait longer than its timeout for the registry', async () => {
    const started = Date.now()
    const { code, err } = await runChecked({
      timeoutMs: 50,
      fetchLatest: signal =>
        new Promise(done =>
          signal.addEventListener('abort', () => done(undefined))
        ),
    })
    expect(code).toBe(0)
    expect(err).toEqual([])
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('never asks the registry when the check is off', async () => {
    const remote = registry('0.5.0')
    const { err } = await runChecked({
      env: { CI: 'true' },
      fetchLatest: remote.fetchLatest,
    })
    expect(remote.calls).toHaveLength(0)
    expect(err).toEqual([])
  })
})

describe('defaultCacheDir', () => {
  it('uses an absolute XDG_CACHE_HOME', () => {
    expect(defaultCacheDir({ XDG_CACHE_HOME: '/var/cache' })).toBe(
      '/var/cache/compadr'
    )
  })

  it('ignores a relative XDG_CACHE_HOME', () => {
    expect(defaultCacheDir({ XDG_CACHE_HOME: 'cache' })).toMatch(
      /\.cache[\\/]compadr$/
    )
  })
})

describe('compadr update', () => {
  async function run(latest: string | undefined) {
    const out: string[] = []
    const err: string[] = []
    const folder = cacheDir()
    const code = await main(
      ['update'],
      { out: line => out.push(line), err: line => err.push(line) },
      {
        env: { XDG_CACHE_HOME: folder, CI: 'true' },
        now: () => NOW,
        fetchLatest: registry(latest).fetchLatest,
      }
    )
    return { code, out, err, folder }
  }

  it('prints the command that installs a newer version, even in CI', async () => {
    const { code, out, folder } = await run('99.0.0')
    expect(code).toBe(0)
    expect(out[0]).toMatch(/^Compadr 99\.0\.0 is available \(installed: /)
    expect(out[1]).toBe(
      'Update with: npm install --save-dev @compadr/cli@latest'
    )
    expect(
      JSON.parse(
        readFileSync(join(folder, 'compadr', 'update-check.json'), 'utf8')
      )
    ).toEqual({ checkedAt: NOW, latest: '99.0.0' })
  })

  it('says when the version is the latest', async () => {
    const { code, out } = await run('0.0.1')
    expect(code).toBe(0)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatch(/^Compadr .+ is the latest version\.$/)
  })

  it('fails when the registry does not answer', async () => {
    const { code, out, err } = await run(undefined)
    expect(code).toBe(1)
    expect(out).toEqual([])
    expect(err[0]).toMatch(/^compadr update: the npm registry did not answer/)
  })

  it('shows its help', async () => {
    const out: string[] = []
    const code = await main(['update', '--help'], {
      out: line => out.push(line),
      err: () => {},
    })
    expect(code).toBe(0)
    expect(out.join('\n')).toContain('carries no data of the repository')
  })
})
