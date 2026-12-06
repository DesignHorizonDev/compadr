// `compadr credits` and `compadr credits cap`: the AI credits of the month,
// read and capped through the service of the assist requests. The command
// sends the token only, and no data of a repository.
import {
  AssistAccessError,
  AssistServiceError,
  httpAssistUsage,
  NO_ASSIST_SERVICE,
  type AssistUsage,
  type AssistUsageClient,
  type HostedTarget,
} from '@compadr/assist'
import { namedPortal, notConnectedReason, sourceLabel } from './connection.ts'
import { OidcExchangeError, openConnection } from './github-oidc.ts'

type Env = Record<string, string | undefined>

/** Builds the client of the use of the month from an address and a token. */
export type UsageClientFactory = (
  url: string,
  token: string,
  /** Set when the requests go to the hosted service with the token of a person. */
  hosted?: HostedTarget
) => AssistUsageClient

export interface CreditsContext {
  env: Env
  /** Path of hosts.json. */
  file: string
  platform?: NodeJS.Platform
  client?: UsageClientFactory
  fetch?: typeof globalThis.fetch
  out: (line: string) => void
  err: (line: string) => void
}

export interface CreditsOptions {
  portal?: string
  json: boolean
  /** With `credits cap`: the new cap, or null to remove it. */
  cap?: number | null
}

/** The reasons of a person who may not read or set the credits. */
const NOT_ADMINISTRATOR = new Set(['admin', 'seat'])

const httpUsage: UsageClientFactory = (url, token, hosted) =>
  httpAssistUsage({ url, token, ...(hosted === undefined ? {} : { hosted }) })

function usageLines(usage: AssistUsage): string[] {
  const credits = (n: number) => `${n} credit${n === 1 ? '' : 's'}`
  return [
    `Month: ${usage.month}`,
    `Used: ${credits(usage.used)}`,
    `Included each month: ${credits(usage.included)}`,
    ...(usage.packBalance === undefined
      ? []
      : [`Prepaid packs: ${credits(usage.packBalance)}`]),
    `Cap: ${credits(usage.cap)}${usage.capSet ? ' (set by an administrator)' : ''}`,
    `Left: ${credits(Math.max(0, usage.cap - usage.used))}`,
  ]
}

export async function creditsCommand(
  context: CreditsContext,
  options: CreditsOptions
): Promise<number> {
  const { out, err } = context
  let connection
  try {
    connection = await openConnection({
      env: context.env,
      file: context.file,
      platform: context.platform,
      portal: options.portal,
      assist: true,
      ...(context.fetch === undefined ? {} : { fetch: context.fetch }),
    })
  } catch (error) {
    if (!(error instanceof OidcExchangeError)) throw error
    err(`compadr credits: ${error.message}`)
    return 1
  }
  if (connection === undefined) {
    // The order reached hosts.json, so the named portal is already valid.
    const portal = namedPortal(context.env, options.portal)
    err(
      portal === undefined
        ? `compadr credits: ${NO_ASSIST_SERVICE}`
        : `compadr credits: ${notConnectedReason(context.env, portal)}`
    )
    return 1
  }
  const client = (context.client ?? httpUsage)(
    connection.url,
    connection.token,
    ...(connection.source === 'assist-variables' ? [] : [{}])
  )
  let usage: AssistUsage
  try {
    usage =
      options.cap === undefined
        ? await client.usage()
        : await client.setCap(options.cap)
  } catch (error) {
    if (!(error instanceof AssistServiceError)) throw error
    err(`compadr credits: ${error.message}`)
    if (
      error instanceof AssistAccessError &&
      NOT_ADMINISTRATOR.has(error.reason)
    ) {
      err(
        'compadr credits: only the administrators of the portal read and set its credits; compadr auth status shows the credits left to every member'
      )
    }
    return 1
  }
  if (options.json) {
    out(JSON.stringify(usage, null, 2))
    return 0
  }
  if (options.cap !== undefined) {
    err(
      options.cap === null
        ? 'compadr credits: the cap that an administrator set is removed'
        : `compadr credits: the cap is now ${options.cap} credits`
    )
  }
  out(`Source: ${sourceLabel(connection.source, connection.file)}`)
  for (const line of usageLines(usage)) out(line)
  return 0
}
