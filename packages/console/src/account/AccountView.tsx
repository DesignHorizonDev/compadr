import { LicenseNote } from '../license/LicenseNote.tsx'
import { CliConnectionsPanel } from './CliConnectionsPanel.tsx'
import { InvitationsPanel } from '../people/InvitationsPanel.tsx'
import type { Me, PortalSource } from '../portal.ts'
import { creditsLine, planDate, type AccountState } from './account.ts'
import { CreditsBar, initialOf, ROLE_LABELS } from './AccountSummary.tsx'

const RIGHTS = {
  reader: 'You read every page of the portal.',
  editor:
    'You read every page of the portal, and you add decisions and checks to the drafts.',
  admin:
    'You read and edit like an editor. You also give the editor seats, and you manage the AI credits, the integrations and the plan of the portal.',
} as const

const numbers = new Intl.NumberFormat('en-US')

/**
 * The account of the person in one place: the profile and the role, the
 * plan of the portal and its AI credits, the connections of the command
 * line, and for an administrator the pages that manage them.
 */
export function AccountView({
  portal,
  me,
  account,
  onOpenUsage,
  onOpenPeople,
  onSignOut,
  signOutFailure,
}: {
  portal: PortalSource
  me: Me
  account: AccountState
  onOpenUsage: () => void
  onOpenPeople: () => void
  onSignOut: () => void
  signOutFailure: string | undefined
}) {
  const { plan, usage } = account
  const date = plan === null ? null : planDate(plan)
  const admin = me.role === 'admin'
  return (
    <div className="account">
      <section className="account-section" aria-labelledby="account-profile">
        <h2 id="account-profile" className="account-section-title">
          Profile
        </h2>
        <div className="account-person">
          <span className="account-avatar large" aria-hidden="true">
            {initialOf(me.name)}
          </span>
          <div>
            <p className="account-person-name">{me.name}</p>
            {me.signsIn ? (
              <p className="muted">
                GitHub account <code>{me.login}</code>
              </p>
            ) : (
              <p className="muted">
                This portal runs without sign-in. Every visitor acts as the
                operator.
              </p>
            )}
          </div>
        </div>
        <dl className="facts account-facts">
          <dt>Role</dt>
          <dd>
            {ROLE_LABELS[me.role]}
            <p className="hint">{RIGHTS[me.role]}</p>
          </dd>
        </dl>
        <div className="account-buttons">
          <button type="button" className="close" onClick={onOpenPeople}>
            {admin ? 'Manage the editor seats' : 'See the people'}
          </button>
          {me.signsIn && (
            <button type="button" className="close" onClick={onSignOut}>
              Sign out
            </button>
          )}
        </div>
        {signOutFailure && (
          <p className="notice" role="alert">
            {signOutFailure}
          </p>
        )}
      </section>

      <section className="account-section" aria-labelledby="account-plan">
        <h2 id="account-plan" className="account-section-title">
          Plan
        </h2>
        {plan === null ? (
          <p className="content-note">Loading the plan…</p>
        ) : (
          <p className="account-plan large">
            <span className="plan-badge">{plan.plan}</span>
            {date !== null && <span className="muted">{date}</span>}
          </p>
        )}
        <LicenseNote portal={portal} withPlan={false} />
        {usage !== null && (
          <div className="account-credits large">
            <p>
              <span>AI credits this month</span>
              <span>{creditsLine(usage)} included</span>
            </p>
            <CreditsBar usage={usage} />
            <p className="hint">
              {usage.capSet && usage.cap !== usage.included
                ? `An administrator set the cap at ${numbers.format(usage.cap)} credits.`
                : 'The cap equals the included volume.'}
            </p>
          </div>
        )}
        {((plan?.links.length ?? 0) > 0 || usage !== null) && (
          <div className="account-buttons">
            {plan?.links.map(link => (
              <a key={link.href} className="button-primary" href={link.href}>
                {link.label}
              </a>
            ))}
            {usage !== null && (
              <button type="button" className="close" onClick={onOpenUsage}>
                Manage the AI credits
              </button>
            )}
          </div>
        )}
        {!admin && (
          <p className="hint">
            An administrator of the portal manages the plan and the AI credits.
          </p>
        )}
      </section>

      <CliConnectionsPanel portal={portal} me={me} />

      {admin && <InvitationsPanel portal={portal} />}
    </div>
  )
}
