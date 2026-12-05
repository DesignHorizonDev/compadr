// Update check: at most once a day, the command line asks the npm registry
// for the latest version of @compadr/cli, then prints one line when a newer
// version exists. The request carries no data of the repository: it is a
// GET of a fixed address. It never runs in CI, outside a terminal, for the
// commands that serve a protocol or a program, or when a variable turns it
// off.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

/** Address of the latest version of @compadr/cli on the npm registry. */
export const LATEST_URL = 'https://registry.npmjs.org/@compadr%2fcli/latest'

/** Time between two requests to the registry. */
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

/** Longest time that a command waits for the registry after its end. */
export const CHECK_TIMEOUT_MS = 1500

/**
 * Commands that never check on their own: mcp and console serve a protocol
 * or a long-lived program, portal promises no request, and update checks by
 * itself.
 */
const SILENT_COMMANDS = new Set(['mcp', 'console', 'portal', 'update'])

type Env = Record<string, string | undefined>

/** A variable that is set, other than to "0" or "false". */
function isOn(value: string | undefined): boolean {
  return (
    value !== undefined &&
    value !== '' &&
    value !== '0' &&
    value.toLowerCase() !== 'false'
  )
}

/** Whether the command line checks for a newer version on this run. */
export function checksForUpdate(
  argv: readonly string[],
  env: Env,
  interactive: boolean
): boolean {
  if (!interactive) return false
  if (
    isOn(env.CI) ||
    isOn(env.COMPADR_NO_UPDATE_CHECK) ||
    isOn(env.NO_UPDATE_NOTIFIER)
  ) {
    return false
  }
  const [command] = argv
  if (command !== undefined && SILENT_COMMANDS.has(command)) return false
  return !argv.some(
    (arg, index) =>
      arg === '--json' ||
      arg === '--format=json' ||
      (arg === '--format' && argv[index + 1] === 'json')
  )
}

/** The three numbers of a release version, or undefined for another text. */
function release(version: string): [number, number, number] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  return match
    ? [Number(match[1]), Number(match[2]), Number(match[3])]
    : undefined
}

/**
 * Whether `latest` is a newer release than `current`. A prerelease, on
 * either side, is never compared.
 */
export function isNewer(latest: string, current: string): boolean {
  const next = release(latest)
  const now = release(current)
  if (!next || !now) return false
  for (let i = 0; i < 3; i++) {
    if (next[i]! !== now[i]!) return next[i]! > now[i]!
  }
  return false
}

/** The line printed when a newer version exists. */
export function updateNotice(latest: string, current: string): string {
  return `Compadr ${latest} is available (installed: ${current}). Update with npm install --save-dev @compadr/cli@latest. COMPADR_NO_UPDATE_CHECK=1 turns off this check.`
}

interface CacheEntry {
  checkedAt: number
  latest: string
}

const CACHE_FILE = 'update-check.json'

/** Folder of the cache of the command line: $XDG_CACHE_HOME/compadr or ~/.cache/compadr. */
export function defaultCacheDir(env: Env): string {
  const xdg = env.XDG_CACHE_HOME
  return join(
    xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.cache'),
    'compadr'
  )
}

function readCache(cacheDir: string): CacheEntry | undefined {
  try {
    const entry = JSON.parse(
      readFileSync(join(cacheDir, CACHE_FILE), 'utf8')
    ) as Partial<CacheEntry>
    return typeof entry.checkedAt === 'number' &&
      typeof entry.latest === 'string'
      ? { checkedAt: entry.checkedAt, latest: entry.latest }
      : undefined
  } catch {
    return undefined
  }
}

export function writeCache(cacheDir: string, entry: CacheEntry): void {
  try {
    mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
    writeFileSync(join(cacheDir, CACHE_FILE), JSON.stringify(entry), {
      mode: 0o600,
    })
  } catch {
    // A cache that cannot be written only means another request tomorrow.
  }
}

/** Asks the registry for the latest version, or undefined on any failure. */
export type LatestVersionFetcher = (
  signal: AbortSignal
) => Promise<string | undefined>

export const fetchLatestVersion: LatestVersionFetcher = async signal => {
  try {
    const response = await fetch(LATEST_URL, {
      headers: { accept: 'application/json' },
      signal,
    })
    if (!response.ok) return undefined
    const body = (await response.json()) as { version?: unknown }
    return typeof body.version === 'string' ? body.version : undefined
  } catch {
    return undefined
  }
}

export interface UpdateCheckOptions {
  argv: readonly string[]
  current: string
  env: Env
  interactive: boolean
  cacheDir: string
  now: () => number
  fetchLatest: LatestVersionFetcher
  timeoutMs?: number
  err: (line: string) => void
}

/**
 * Runs a command, and asks the registry in parallel when the last answer is
 * older than a day. After the command, it waits for the registry at most
 * CHECK_TIMEOUT_MS from the start, then prints one line on the standard
 * error when a newer version exists. The exit code stays that of the
 * command.
 */
export async function withUpdateCheck(
  options: UpdateCheckOptions,
  run: () => Promise<number>
): Promise<number> {
  if (!checksForUpdate(options.argv, options.env, options.interactive)) {
    return run()
  }
  const cached = readCache(options.cacheDir)
  const startedAt = options.now()
  const fresh = cached && startedAt - cached.checkedAt < CHECK_INTERVAL_MS
  const pending: Promise<string | undefined> = fresh
    ? Promise.resolve(cached.latest)
    : options
        .fetchLatest(AbortSignal.timeout(options.timeoutMs ?? CHECK_TIMEOUT_MS))
        .then(latest => {
          const known = latest ?? cached?.latest
          // A failure counts as a request too: the next one waits a day,
          // so that a network that does not answer never delays each run.
          writeCache(options.cacheDir, {
            checkedAt: startedAt,
            latest: known ?? options.current,
          })
          return known
        })
  const code = await run()
  const latest = await pending
  if (latest !== undefined && isNewer(latest, options.current)) {
    options.err(updateNotice(latest, options.current))
  }
  return code
}

/**
 * `compadr update`: asks the registry now, whatever the time of the last
 * answer and the environment, and prints the result. It installs nothing:
 * the command line does not know whether it runs from a project, from a
 * global install or from npx.
 */
export async function checkNow(options: {
  current: string
  cacheDir: string
  now: () => number
  fetchLatest: LatestVersionFetcher
  timeoutMs?: number
  out: (line: string) => void
  err: (line: string) => void
}): Promise<number> {
  const latest = await options.fetchLatest(
    AbortSignal.timeout(options.timeoutMs ?? 10_000)
  )
  if (latest === undefined) {
    options.err(
      `compadr update: the npm registry did not answer (${LATEST_URL})`
    )
    return 1
  }
  writeCache(options.cacheDir, { checkedAt: options.now(), latest })
  if (isNewer(latest, options.current)) {
    options.out(
      `Compadr ${latest} is available (installed: ${options.current}).`
    )
    options.out('Update with: npm install --save-dev @compadr/cli@latest')
    options.out(
      'or, for a global install: npm install --global @compadr/cli@latest'
    )
  } else {
    options.out(`Compadr ${options.current} is the latest version.`)
  }
  return 0
}
