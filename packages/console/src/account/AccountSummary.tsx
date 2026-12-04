import type { Me } from '../portal.ts'
import {
  creditsLevel,
  creditsLine,
  planDate,
  type AccountState,
} from './account.ts'

export const ROLE_LABELS = {
  admin: 'Administrator',
  editor: 'Editor',
  reader: 'Reader',
} as const

/** The first letter of a name, for the avatar. */
export function initialOf(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase()
}

/** A bar of the AI credits used this month. */
export function CreditsBar({
  usage,
}: {
  usage: NonNullable<AccountState['usage']>
}) {
  const { percent, level } = creditsLevel(usage)
  return (
    <span className={`credits-bar credits-${level}`} aria-hidden="true">
      <span style={{ width: `${percent}%` }} />
    </span>
  )
}

/**
 * The person signed in to a portal, under the navigation: the name and the
 * role, the plan of the portal, and for an administrator the AI credits of
 * the month. The name opens the Account view.
 */
export function AccountSummary({
  me,
  account,
  current,
  onOpen,
  onSignOut,
  signOutFailure,
}: {
  me: Me
  account: AccountState
  /** Whether the Account view is on screen. */
  current: boolean
  onOpen: () => void
  onSignOut: () => void
  signOutFailure: string | undefined
}) {
  const { plan, usage } = account
  const date = plan === null ? null : planDate(plan)
  const links = plan?.links ?? []
  return (
    <div className="sidebar-account">
      <button
        type="button"
        className="account-card"
        aria-current={current ? 'page' : undefined}
        onClick={onOpen}
      >
        <span className="account-avatar" aria-hidden="true">
          {initialOf(me.name)}
        </span>
        <span className="account-who">
          <span className="account-name">{me.name}</span>
          <span className="account-role">{ROLE_LABELS[me.role]}</span>
        </span>
      </button>
      {plan !== null && (
        <p className="account-plan">
          <span className="plan-badge">{plan.plan}</span>
          {date !== null && <span className="muted">{date}</span>}
        </p>
      )}
      {usage !== null && (
        <div className="account-credits">
          <p>
            <span>AI credits</span>
            <span>{creditsLine(usage)}</span>
          </p>
          <CreditsBar usage={usage} />
        </div>
      )}
      <p className="account-actions">
        {links.map(link => (
          <a key={link.href} className="link-button" href={link.href}>
            {link.label}
          </a>
        ))}
        {me.signsIn && (
          <button type="button" className="link-button" onClick={onSignOut}>
            Sign out
          </button>
        )}
      </p>
      {signOutFailure && (
        <p className="hint" role="alert">
          {signOutFailure}
        </p>
      )}
    </div>
  )
}
