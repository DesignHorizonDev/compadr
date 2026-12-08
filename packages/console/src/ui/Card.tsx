import { useId, type ReactNode } from 'react'
import './ui.css'

/**
 * A card of a page: a title with an optional description and actions, then
 * its content. A flush card has no inner padding, for a table or a list.
 */
export function Card({
  title,
  description,
  actions,
  flush = false,
  children,
}: {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  flush?: boolean
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section
      className="ui-card"
      aria-labelledby={title === undefined ? undefined : titleId}
    >
      {title !== undefined && (
        <header className="ui-card-header">
          <div>
            <h2 id={titleId} className="ui-card-title">
              {title}
            </h2>
            {description !== undefined && (
              <p className="ui-card-description">{description}</p>
            )}
          </div>
          {actions !== undefined && (
            <div className="ui-card-actions">{actions}</div>
          )}
        </header>
      )}
      <div className={flush ? 'ui-card-body ui-card-flush' : 'ui-card-body'}>
        {children}
      </div>
    </section>
  )
}
