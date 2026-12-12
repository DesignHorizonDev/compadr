import type { ReactNode } from 'react'
import './ui.css'

/**
 * The header of a page: its title, facts about what it shows, and the
 * actions on the whole page.
 */
export function PageHeader({
  title,
  meta,
  actions,
}: {
  title: ReactNode
  meta?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="ui-page-header">
      <div className="ui-page-heading">
        {/* The console moves the focus here when a person chooses a view. */}
        <h1 className="ui-page-title" tabIndex={-1}>
          {title}
        </h1>
        {meta !== undefined && <div className="ui-page-meta">{meta}</div>}
      </div>
      {actions !== undefined && (
        <div className="ui-page-actions">{actions}</div>
      )}
    </header>
  )
}
