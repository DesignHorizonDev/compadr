// The open pull requests of a repository, read with the GitHub CLI. They
// only name the pull request of a branch under review: without gh, without
// a GitHub remote or without network, the reviews show their branch alone.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ghEnvironment, programPath } from '@compadr/engine'
import type { PullRequestLink } from '../src/reviews.ts'

const exec = promisify(execFile)

export interface OpenPullRequest extends PullRequestLink {
  /** Branch of the pull request, as a branch name without its remote. */
  branch: string
}

/** Runs gh in the repository and returns its standard output. */
export type GhRunner = (repository: string, args: string[]) => Promise<string>

/**
 * The environment of gh: the variables that `ghEnvironment` keeps, without
 * prompt and without color. The secrets of the process stay out.
 */
export function ghCommandEnvironment(
  inherited: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  return ghEnvironment({ GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }, inherited)
}

export const runGh: GhRunner = async (repository, args) =>
  (
    await exec(programPath('gh'), args, {
      cwd: repository,
      timeout: 15_000,
      maxBuffer: 8 * 1024 * 1024,
      env: ghCommandEnvironment(),
    })
  ).stdout

interface GhPullRequest {
  number: number
  title: string
  url: string
  isDraft: boolean
  headRefName: string
}

/**
 * The open pull requests, or why gh could not list them. A failure is not an
 * empty list: a caller that keeps the list can keep the previous one.
 */
export type PullRequestListing =
  { ok: true; pullRequests: OpenPullRequest[] } | { ok: false; problem: string }

/**
 * What gh prints when no remote of the repository is on a GitHub host that
 * it knows. Such a repository has no pull request to read.
 */
const NO_GITHUB_REMOTE = [
  'none of the git remotes configured for this repository point to a known GitHub host',
  'no git remotes found',
] as const

/** Whether gh failed because the repository has no GitHub remote. */
export function noGitHubRemote(error: unknown): boolean {
  const stderr = (error as { stderr?: unknown } | null)?.stderr
  const text = `${typeof stderr === 'string' ? stderr : ''}\n${message(error)}`
  return NO_GITHUB_REMOTE.some(sentence => text.includes(sentence))
}

/**
 * Lists the open pull requests, and says when gh fails. A repository without
 * a GitHub remote has none: gh then fails, but the list is empty, not
 * unread. The problem is a
 * stable text that a page can show. The error itself, which can hold local
 * paths and the output of gh, goes to `warn` only.
 */
export async function listOpenPullRequests(
  repository: string,
  run: GhRunner = runGh,
  warn: (message: string) => void = () => {}
): Promise<PullRequestListing> {
  let output: string
  try {
    output = await run(repository, [
      'pr',
      'list',
      '--state',
      'open',
      '--limit',
      '100',
      '--json',
      'number,title,url,isDraft,headRefName',
    ])
  } catch (error) {
    if (noGitHubRemote(error)) return { ok: true, pullRequests: [] }
    warn(`gh pr list failed: ${message(error)}`)
    return { ok: false, problem: 'gh could not list the open pull requests' }
  }
  try {
    const pullRequests = (JSON.parse(output) as GhPullRequest[]).map(pr => ({
      number: pr.number,
      title: pr.title,
      url: pr.url,
      draft: pr.isDraft,
      branch: pr.headRefName,
    }))
    return { ok: true, pullRequests }
  } catch (error) {
    warn(`gh pr list gave an unreadable answer: ${message(error)}`)
    return {
      ok: false,
      problem: 'gh gave a list of pull requests that cannot be read',
    }
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The open pull requests, or none when gh cannot list them. */
export async function openPullRequests(
  repository: string,
  run: GhRunner = runGh
): Promise<OpenPullRequest[]> {
  const listing = await listOpenPullRequests(repository, run)
  return listing.ok ? listing.pullRequests : []
}

/**
 * Reads the open pull requests of a repository, and writes the reason of a
 * failure of gh with `warn`. Each page of the reviews reads them again: the
 * same reason is written once, until a reading succeeds or the reason
 * changes.
 */
export function pullRequestReader(
  warn: (message: string) => void,
  run: GhRunner = runGh
): (repository: string) => Promise<PullRequestListing> {
  const lastReason = new Map<string, string>()
  return async repository => {
    const reasons: string[] = []
    const listing = await listOpenPullRequests(repository, run, reason =>
      reasons.push(reason)
    )
    if (listing.ok) {
      lastReason.delete(repository)
      return listing
    }
    const reason = reasons.join('; ') || listing.problem
    if (lastReason.get(repository) !== reason) {
      lastReason.set(repository, reason)
      warn(`${repository}: ${reason}`)
    }
    return listing
  }
}
