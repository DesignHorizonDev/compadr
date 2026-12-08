import { useId, type ReactNode } from 'react'
import type { Tone } from './StatusPill.tsx'
import './ui.css'

/**
 * The next action of a page, above its content: what to do, why, and the
 * buttons that do it. The tone colors its left edge.
 */
export function ActionBanner({
  tone = 'review',
  kicker,
  title,
  children,
  fine,
  actions,
}: {
  tone?: Tone
  /** A short label above the title, such as "Next step". */
  kicker?: ReactNode
  title: ReactNode
  children?: ReactNode
  /** A note in small print, such as the cost or the limits of the action. */
  fine?: ReactNode
  actions?: ReactNode
}) {
  const titleId = useId()
  return (
    <section
      className={`ui-banner ui-banner-${tone}`}
      aria-labelledby={titleId}
    >
      <div className="ui-banner-text">
        {kicker !== undefined && <p className="ui-banner-kicker">{kicker}</p>}
        <h2 id={titleId} className="ui-banner-title">
          {title}
        </h2>
        {children}
        {fine !== undefined && <p className="ui-banner-fine">{fine}</p>}
      </div>
      {actions !== undefined && (
        <div className="ui-banner-actions">{actions}</div>
      )}
    </section>
  )
}
