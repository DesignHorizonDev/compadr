import { useEffect, useState } from 'react'
import { formatDate } from '../drift/signals.ts'
import {
  PLANS,
  planDate,
  readAccount,
  type PlanSummary,
} from '../account/account.ts'
import type { LicenseInfo, PortalSource } from '../portal.ts'


const count = (n: number, one: string, other: string) =>
  `${n} ${n === 1 ? one : other}`

/**
 * One line on the license of the portal: its plan and its limits. Without
 * the plan, where the page names it already, the line gives the limits.
 * When a hosting server names the plan, the line takes that name, as the
 * sidebar does.
 */
export function licenseLine(
  info: LicenseInfo,
  withPlan = true,
  hosted: PlanSummary | null = null
): string {
  const editors = count(info.limits.editors, 'editor', 'editors')
  const repositories =
    info.limits.repositories === null
      ? 'no limit of repositories'
      : count(info.limits.repositories, 'repository', 'repositories')
  if (!withPlan) {
    const why =
      info.mode === 'free' && info.reason
        ? ` The license is not in force: ${info.reason}.`
        : ''
    return `The portal allows ${editors} and ${repositories}.${why}`
  }
  if (hosted !== null) {
    const date = planDate(hosted)
    const why =
      info.mode === 'free' && info.reason
        ? ` The license is not in force: ${info.reason}.`
        : ''
    return `${hosted.plan}${date === null ? '' : ` (${date[0]!.toLowerCase()}${date.slice(1)})`}: ${editors}, ${repositories}.${why}`
  }
  if (info.mode === 'licensed' && info.license !== null) {
    const kind = info.license.trial === true ? 'trial license' : 'license'
    return `${PLANS[info.license.plan] ?? info.license.plan} ${kind} of ${info.license.licensee}, until ${formatDate(info.license.expiresAt)}: ${editors}, ${repositories}.`
  }
  const why = info.reason ? ` The license is not in force: ${info.reason}.` : ''
  return `Free mode: ${editors}, ${repositories}.${why}`
}

/**
 * The state of the license, above a view. It also names the repositories
 * that wait for a license, so that nobody looks for them in vain.
 */
export function LicenseNote({
  portal,
  withPlan = true,
}: {
  portal: PortalSource
  /** Whether the note names the plan, or the limits alone. */
  withPlan?: boolean
}) {
  const [info, setInfo] = useState<LicenseInfo | null>(null)
  const [hosted, setHosted] = useState<PlanSummary | null>(null)
  useEffect(() => {
    let active = true
    portal.license().then(
      value => active && setInfo(value),
      () => {}
    )
    // The plan that a hosting server names, when it has the route.
    portal.account().then(
      value => active && setHosted(readAccount(value)),
      () => {}
    )
    return () => {
      active = false
    }
  }, [portal])
  if (info === null) return null
  const waiting = info.unlicensedRepositories
  return (
    <div className={waiting.length > 0 ? 'notice' : 'hint'}>
      <p>{licenseLine(info, withPlan, hosted)}</p>
      {waiting.length > 0 && info.limits.repositories !== null && (
        <p>
          The portal does not serve {waiting.join(', ')}: the{' '}
          {info.mode === 'free' ? 'free mode' : 'license'} allows{' '}
          {count(info.limits.repositories, 'repository', 'repositories')}.
        </p>
      )}
    </div>
  )
}
