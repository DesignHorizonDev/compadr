import type { ReactNode } from 'react'
import './ui.css'

/**
 * What a page shows when it has nothing to list: why, and the next step,
 * such as a command or a button.
 */
export function EmptyState({
  title,
  children,
  action,
}: {
  title?: ReactNode
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="ui-empty">
      {title !== undefined && <p className="ui-empty-title">{title}</p>}
      <div className="ui-empty-text">{children}</div>
      {action !== undefined && <div className="ui-empty-action">{action}</div>}
    </div>
  )
}
