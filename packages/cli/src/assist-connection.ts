// Where the commands that ask the assist service send their requests. They
// follow the order of connection.ts: COMPADR_ASSIST_URL and
// COMPADR_ASSIST_TOKEN name a service directly, and the requests go there as
// before. COMPADR_TOKEN and hosts.json name the hosted service: the requests
// then carry the token of the person and the repository as owner/name.
//
// Finding the service sends nothing. A command asks it only when a person or
// an agent asks for the AI, and compadr.yml allows it.
import {
  isRepositoryName,
  NO_ASSIST_SERVICE,
  type AssistTarget,
} from '@compadr/assist'
import {
  ConnectionError,
  resolveConnection,
  type ConnectionSource,
} from './connection.ts'
import { HostsFileError } from './hosts.ts'
import type { CommandRunner } from './publish.ts'

type Env = Record<string, string | undefined>

function isSet(value: string | undefined): boolean {
  return value !== undefined && value.trim() !== ''
}

/** What the hosted service needs to know the repository, said to a person. */
export const REPOSITORY_HINT = 'add --repository owner/name'

/** --repository, refused when it does not name a repository as owner/name. */
export function checkedRepository(
  repository: string | undefined
): string | undefined {
  if (repository !== undefined && !isRepositoryName(repository)) {
    throw new ConnectionError(
      `--repository ${repository} is not a repository of GitHub as owner/name`
    )
  }
  return repository
}

/**
 * `owner/name` of a remote of github.com, over https, `git@` or `ssh://`,
 * with or without `.git`; null for any other host or form.
 */
export function repositoryOfRemote(url: string): string | null {
  const match =
    /^(?:https:\/\/(?:[^@/\s]+@)?github\.com(?::443)?\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(
      url.trim()
    )
  const repository = match?.[1]
  return repository !== undefined && isRepositoryName(repository)
    ? repository
    : null
}

/** The URL of the origin remote of a repository, or null without one. */
export async function originRemote(
  repository: string,
  run: CommandRunner
): Promise<string | null> {
  const url = (
    await run('git', [
      '-C',
      repository,
      'config',
      '--get',
      'remote.origin.url',
    ]).catch(() => '')
  ).trim()
  return url === '' ? null : url
}

export interface AssistAccessOptions {
  env: Env
  /** Path of hosts.json. */
  file: string
  platform?: NodeJS.Platform
  /** Portal named by --portal. */
  portal?: string
  /** Repository named by --repository, already checked. */
  repository?: string
  /** Folder of the analysed repository, whose origin names the repository. */
  analysed: string
  run: CommandRunner
}

export type AssistAccess =
  | {
      ok: true
      source: ConnectionSource
      target: Required<Pick<AssistTarget, 'url' | 'token'>> &
        Pick<AssistTarget, 'hosted'>
    }
  /**
   * Nothing can be sent, and why. `configured` is false when no step of the
   * order names a service.
   */
  | { ok: false; configured: boolean; reason: string }

/**
 * The service of the assist requests, from the order of the connection. A
 * hosts.json that cannot be read, a --portal that is not connected and a
 * repository that cannot be named give a reason, and nothing is sent.
 */
export async function assistAccess(
  options: AssistAccessOptions
): Promise<AssistAccess> {
  // A service named by half of its variables is not replaced by another
  // one: the request goes nowhere.
  const directUrl = isSet(options.env.COMPADR_ASSIST_URL)
  if (directUrl !== isSet(options.env.COMPADR_ASSIST_TOKEN)) {
    return {
      ok: false,
      configured: true,
      reason: directUrl
        ? 'the token of the assist service is missing (COMPADR_ASSIST_TOKEN)'
        : 'COMPADR_ASSIST_TOKEN is set without COMPADR_ASSIST_URL: set both, or neither',
    }
  }
  let connection
  try {
    connection = resolveConnection({
      env: options.env,
      file: options.file,
      platform: options.platform,
      portal: options.portal,
      assist: true,
    })
  } catch (error) {
    if (error instanceof ConnectionError || error instanceof HostsFileError) {
      return { ok: false, configured: true, reason: error.message }
    }
    throw error
  }
  if (connection === undefined) {
    return {
      ok: false,
      configured: options.portal !== undefined,
      reason:
        options.portal === undefined
          ? NO_ASSIST_SERVICE
          : `the portal ${options.portal} is not connected: run compadr auth login --portal ${options.portal}`,
    }
  }
  const { source, url, token } = connection
  if (source === 'assist-variables') {
    return { ok: true, source, target: { url, token } }
  }
  let repository = options.repository
  if (repository === undefined) {
    const remote = await originRemote(options.analysed, options.run)
    repository =
      remote === null ? undefined : (repositoryOfRemote(remote) ?? undefined)
    if (repository === undefined) {
      return {
        ok: false,
        configured: true,
        reason: `the hosted service needs the repository as owner/name, and ${remote === null ? 'the repository has no origin remote' : 'its origin remote is not a repository of github.com'}: ${REPOSITORY_HINT}`,
      }
    }
  }
  return { ok: true, source, target: { url, token, hosted: { repository } } }
}

/** The options of a semantic check or a draft, from the access. */
export function assistTargetOf(access: AssistAccess): AssistTarget {
  return access.ok ? access.target : { unavailable: access.reason }
}
