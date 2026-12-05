// The file of the connections of the command line to hosted portals,
// `hosts.json`. It holds a token per portal, so only its owner reads it: the
// folder is created with mode 700, the file with mode 600, and a file that
// the group or the other accounts can read is refused, as ssh does.
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { randomBytes } from 'node:crypto'

type Env = Record<string, string | undefined>

/** Name of the file in the configuration folder of Compadr. */
export const HOSTS_FILE = 'hosts.json'

/** What the file keeps about the connection to one portal. */
export interface PortalEntry {
  token: string
  login: string
  portal_url: string
  connected_at: string
  expires_at: string | null
}

/** The portals of one host, and the one that the commands use by default. */
export interface HostEntry {
  default_portal?: string
  portals: Record<string, PortalEntry>
}

/** Content of `hosts.json`, by address of the host. */
export interface HostsFile {
  hosts: Record<string, HostEntry>
}

export class HostsFileError extends Error {}

/**
 * Path of `hosts.json`: `%APPDATA%\compadr` on Windows, otherwise
 * `$XDG_CONFIG_HOME/compadr` or `~/.config/compadr`.
 */
export function hostsFilePath(
  env: Env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): string {
  if (platform === 'win32') {
    const appData = env.APPDATA
    const base =
      appData && isAbsolute(appData)
        ? appData
        : join(home, 'AppData', 'Roaming')
    return join(base, 'compadr', HOSTS_FILE)
  }
  // The XDG specification ignores a relative path.
  const xdg = env.XDG_CONFIG_HOME
  const base = xdg && isAbsolute(xdg) ? xdg : join(home, '.config')
  return join(base, 'compadr', HOSTS_FILE)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readEntry(value: unknown): PortalEntry | undefined {
  if (!isObject(value)) return undefined
  const { token, login, portal_url, connected_at, expires_at } = value
  if (
    typeof token !== 'string' ||
    typeof login !== 'string' ||
    typeof portal_url !== 'string' ||
    typeof connected_at !== 'string' ||
    (expires_at !== null && typeof expires_at !== 'string')
  ) {
    return undefined
  }
  return { token, login, portal_url, connected_at, expires_at }
}

/** The content of the file, checked field by field. */
function parseHosts(text: string, file: string): HostsFile {
  const broken = () =>
    new HostsFileError(
      `${file} cannot be read: remove it, then run compadr auth login again`
    )
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw broken()
  }
  if (!isObject(raw) || !isObject(raw.hosts)) throw broken()
  const hosts: Record<string, HostEntry> = {}
  for (const [host, value] of Object.entries(raw.hosts)) {
    if (!isObject(value) || !isObject(value.portals)) throw broken()
    const portals: Record<string, PortalEntry> = {}
    for (const [slug, entry] of Object.entries(value.portals)) {
      const read = readEntry(entry)
      if (read === undefined || !isPortalSlug(slug)) throw broken()
      portals[slug] = read
    }
    const fallback = value.default_portal
    if (fallback !== undefined && typeof fallback !== 'string') throw broken()
    hosts[host] = {
      ...(fallback === undefined ? {} : { default_portal: fallback }),
      portals,
    }
  }
  return { hosts }
}

/**
 * Reads the file, or an empty content when it does not exist. On POSIX, a
 * file that the group or the other accounts can read is refused, with the
 * command that fixes it.
 */
export function readHostsFile(
  file: string,
  platform: NodeJS.Platform = process.platform
): HostsFile {
  let mode: number
  try {
    const stats = statSync(file)
    if (!stats.isFile()) {
      throw new HostsFileError(`${file} is not a file`)
    }
    mode = stats.mode
  } catch (error) {
    if (error instanceof HostsFileError) throw error
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { hosts: {} }
    throw new HostsFileError(
      `${file} cannot be read: ${(error as Error).message}`
    )
  }
  if (platform !== 'win32' && (mode & 0o077) !== 0) {
    throw new HostsFileError(
      `${file} holds tokens and other accounts of this machine can read it: run chmod 600 ${file}`
    )
  }
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    throw new HostsFileError(
      `${file} cannot be read: ${(error as Error).message}`
    )
  }
  return parseHosts(text, file)
}

/**
 * Writes the file atomically: the content goes to a new file of mode 600 in
 * the same folder, which then replaces the old one. A reader never sees half
 * a file, and a failed write leaves the old file.
 */
export function writeHostsFile(file: string, content: HostsFile): void {
  const folder = dirname(file)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  // mkdir leaves the mode of a folder that already exists.
  chmodSync(folder, 0o700)
  const temporary = join(
    folder,
    `.${HOSTS_FILE}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  )
  try {
    writeFileSync(temporary, `${JSON.stringify(content, null, 2)}\n`, {
      mode: 0o600,
      flag: 'wx',
    })
    renameSync(temporary, file)
  } catch (error) {
    try {
      unlinkSync(temporary)
    } catch {
      // The temporary file was never created, or is already gone.
    }
    throw new HostsFileError(
      `${file} cannot be written: ${(error as Error).message}`
    )
  }
}

/** A name of portal that can be a key of the file and a line of output. */
export function isPortalSlug(portal: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(portal)
}

/** The portals of a host. Only the keys of the file count, never a name of Object. */
export function hostEntryOf(
  content: HostsFile,
  host: string
): HostEntry | undefined {
  return Object.hasOwn(content.hosts, host) ? content.hosts[host] : undefined
}

/** The connection to a portal, read the same way. */
export function portalEntryOf(
  entry: HostEntry | undefined,
  portal: string | undefined
): PortalEntry | undefined {
  if (entry === undefined || portal === undefined) return undefined
  return Object.hasOwn(entry.portals, portal)
    ? entry.portals[portal]
    : undefined
}

/**
 * The portal of a host that a command uses: the one named, otherwise the
 * default portal, otherwise the only portal of the host.
 */
export function selectPortal(
  entry: HostEntry | undefined,
  portal?: string
): string | undefined {
  if (entry === undefined) return undefined
  if (portal !== undefined) return portal
  if (portalEntryOf(entry, entry.default_portal) !== undefined) {
    return entry.default_portal
  }
  const slugs = Object.keys(entry.portals)
  return slugs.length === 1 ? slugs[0] : undefined
}

/** The content with the connection to a portal, which becomes the default. */
export function withPortal(
  content: HostsFile,
  host: string,
  portal: string,
  entry: PortalEntry
): HostsFile {
  const current = hostEntryOf(content, host) ?? { portals: {} }
  return {
    hosts: {
      ...content.hosts,
      [host]: {
        default_portal: portal,
        portals: { ...current.portals, [portal]: entry },
      },
    },
  }
}

/**
 * The content without the connection to a portal. When it was the default,
 * the only remaining portal becomes the default, if there is one.
 */
export function withoutPortal(
  content: HostsFile,
  host: string,
  portal: string
): HostsFile {
  const current = hostEntryOf(content, host)
  if (current === undefined) return content
  const portals = { ...current.portals }
  delete portals[portal]
  const hosts = { ...content.hosts }
  const remaining = Object.keys(portals)
  if (remaining.length === 0) {
    delete hosts[host]
    return { hosts }
  }
  const fallback =
    current.default_portal !== undefined && current.default_portal !== portal
      ? current.default_portal
      : remaining.length === 1
        ? remaining[0]
        : undefined
  hosts[host] = {
    ...(fallback === undefined ? {} : { default_portal: fallback }),
    portals,
  }
  return { hosts }
}
