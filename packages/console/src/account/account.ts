// The account of the person who uses a portal: the plan that the portal
// runs, and the AI credits of the month. The sidebar and the Account view
// show them.
import { useEffect, useState } from 'react'
import { formatDate } from '../drift/signals.ts'
import { RETRY_DELAYS, withRetry } from '../retry.ts'
import type {
  AccountInfo,
  LicenseInfo,
  Me,
  PortalSource,
  UsageInfo,
} from '../portal.ts'

/** The plan of a portal, from its hosted service or from its license. */
export interface PlanSummary {
  plan: string
  endsAt: string | null
  renewsAt: string | null
  /** Pages of the service for the account, such as its billing. */
  links: { label: string; href: string }[]
}

/** The names of the plans of a license. */
export const PLANS: Record<string, string> = {
  team: 'Team',
  business: 'Business',
  enterprise: 'Enterprise',
}

/**
 * Whether a link of the service stays on the portal: a path of the same
 * origin, never another site or a script.
 */
export function isPortalPath(href: string): boolean {
  return /^\/(?![/\\])[^\s\\]*$/.test(href)
}

/** A date of the answer, when it reads as one. */
function dateOf(value: unknown): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    ? value
    : null
}

/**
 * The plan that a hosting server gives on its optional route, read with
 * care: the console trusts no shape. An answer without the name of a plan
 * counts as no answer. A date that does not read, or a link that is not a
 * path of the portal, is left out.
 */
export function readAccount(value: unknown): PlanSummary | null {
  if (typeof value !== 'object' || value === null) return null
  const answer = value as Record<string, unknown>
  if (typeof answer.plan !== 'string' || answer.plan.trim() === '') return null
  const links = Array.isArray(answer.links) ? (answer.links as unknown[]) : []
  return {
    plan: answer.plan,
    endsAt: dateOf(answer.endsAt),
    renewsAt: dateOf(answer.renewsAt),
    links: links.flatMap(link => {
      const { label, href } = (link ?? {}) as Record<string, unknown>
      return typeof label === 'string' &&
        typeof href === 'string' &&
        isPortalPath(href)
        ? [{ label, href }]
        : []
    }),
  }
}

/**
 * The plan that the hosted service names, or the plan of the license when
 * no service hosts the portal. A hosted service that answers something
 * unreadable gives no plan: the license of a hosted portal is not the plan
 * that its customer pays for.
 */
export function planOf(
  account: AccountInfo | null,
  license: LicenseInfo | null
): PlanSummary | null {
  if (account !== null) return readAccount(account)
  if (license === null) return null
  if (license.mode === 'free' || license.license === null) {
    return { plan: 'Free', endsAt: null, renewsAt: null, links: [] }
  }
  const name = PLANS[license.license.plan] ?? license.license.plan
  return {
    plan: license.license.trial === true ? `${name} trial` : name,
    endsAt: license.license.expiresAt,
    renewsAt: null,
    links: [],
  }
}

/** The date of a plan: when it renews, or when it ends. */
export function planDate(summary: PlanSummary): string | null {
  if (summary.renewsAt !== null) return `Renews ${formatDate(summary.renewsAt)}`
  if (summary.endsAt !== null) return `Until ${formatDate(summary.endsAt)}`
  return null
}

const numbers = new Intl.NumberFormat('en-US')

/**
 * The credits used against the cap in force, such as "12 of 150". The cap
 * that the service gives already counts the prepaid packs, so the line
 * agrees with the page of the AI credits.
 */
export function creditsLine(usage: UsageInfo): string {
  return `${numbers.format(usage.used)} of ${numbers.format(usage.cap)}`
}

/** A count of credits, such as "1 credit" or "150 credits". */
function credits(count: number): string {
  return `${numbers.format(count)} ${count === 1 ? 'credit' : 'credits'}`
}

/**
 * Where the cap in force comes from: the license, the packs or a person.
 * Without a cap set by an administrator, the service counts in the cap the
 * credits that the packs gave this month and those that they still hold.
 * The share of the packs is therefore the cap less the included volume, and
 * not the balance of the packs, which falls as the month uses them.
 */
export function capNote(usage: UsageInfo): string {
  const included = `The license includes ${credits(usage.included)} each month.`
  if (usage.capSet) {
    return `${included} An administrator set the cap at ${credits(usage.cap)}.`
  }
  const packs = usage.cap - usage.included
  if (packs > 0) {
    return `The cap equals the ${credits(usage.included)} included each month plus ${credits(packs)} from the prepaid packs.`
  }
  return packs === 0
    ? `${included} The cap equals this included volume.`
    : `${included} The cap in force is ${credits(usage.cap)}.`
}

/**
 * The share of the cap that the month used, from 0 to 100, and how close
 * it is to the cap.
 */
export function creditsLevel(usage: UsageInfo): {
  percent: number
  level: 'ok' | 'high' | 'capped'
} {
  const percent =
    usage.cap > 0
      ? Math.min(100, Math.round((usage.used / usage.cap) * 100))
      : 100
  const level =
    usage.used >= usage.cap ? 'capped' : percent >= 80 ? 'high' : 'ok'
  return { percent, level }
}

export interface AccountState {
  plan: PlanSummary | null
  /** The AI credits of the month, for an administrator, or null. */
  usage: UsageInfo | null
}

/** A plan without AI credits shows no count of them. */
function creditsOf(usage: UsageInfo | null): UsageInfo | null {
  return usage !== null &&
    (usage.included > 0 || usage.cap > 0 || usage.used > 0)
    ? usage
    : null
}

/**
 * Reads the plan and, for an administrator, the AI credits. A read that
 * fails is tried again. A part that still fails keeps its last known value,
 * or stays hidden: the account then shows the person without a wrong plan.
 */
export function useAccount(
  portal: PortalSource | undefined,
  me: Me | null,
  version: number,
  delays: readonly number[] = RETRY_DELAYS
): AccountState {
  const [state, setState] = useState<AccountState>({
    plan: null,
    usage: null,
  })
  const role = me?.role
  useEffect(() => {
    if (portal === undefined || role === undefined) return
    let active = true
    const read = <T>(call: () => Promise<T>) =>
      withRetry(call, () => active, delays)
    const keep = () => {}
    // Without a hosted service, the plan is the one of the license.
    read(() => portal.account())
      .then(async account =>
        account !== null
          ? planOf(account, null)
          : planOf(null, await read(() => portal.license()))
      )
      .then(plan => active && setState(current => ({ ...current, plan })), keep)
    if (role === 'admin') {
      read(() => portal.usage()).then(
        usage =>
          active &&
          setState(current => ({ ...current, usage: creditsOf(usage) })),
        keep
      )
    }
    return () => {
      active = false
    }
  }, [portal, role, version, delays])
  return state
}
