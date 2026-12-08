import type { ButtonHTMLAttributes } from 'react'
import './ui.css'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The main action of a page or a banner is primary. */
  variant?: 'primary' | 'secondary'
  size?: 'regular' | 'small'
  /** The cost of the action, shown after its label, such as "≤ 3 credits". */
  cost?: string
}

/** A button of the console. Its type is "button" unless the caller sets it. */
export function Button({
  variant = 'secondary',
  size = 'regular',
  cost,
  className,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  const classes = ['ui-button', `ui-button-${variant}`]
  if (size === 'small') classes.push('ui-button-small')
  if (className) classes.push(className)
  return (
    <button type={type} className={classes.join(' ')} {...props}>
      {children}
      {cost !== undefined && (
        // The space keeps the label and the cost apart in the name of the
        // button. The flex layout does not show it.
        <>
          {' '}
          <span className="ui-button-cost">{cost}</span>
        </>
      )}
    </button>
  )
}
