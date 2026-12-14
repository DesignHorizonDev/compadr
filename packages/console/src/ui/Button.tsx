import type { ButtonHTMLAttributes, Ref } from 'react'
import './ui.css'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The main action of a page or a banner is primary. */
  variant?: 'primary' | 'secondary'
  size?: 'regular' | 'small'
  ref?: Ref<HTMLButtonElement>
}

/** A button of the console. Its type is "button" unless the caller sets it. */
export function Button({
  variant = 'secondary',
  size = 'regular',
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
    </button>
  )
}
