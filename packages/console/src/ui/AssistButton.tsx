import type { ButtonHTMLAttributes, MouseEvent } from 'react'
import './assist.css'

export interface AssistButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /**
   * `outline` for a button that a page repeats, such as one per row.
   * `solid` for the single button that confirms a request.
   */
  emphasis?: 'outline' | 'solid'
  size?: 'regular' | 'small'
  /** A request runs: the button shows a spinner and takes no click. */
  busy?: boolean
}

/**
 * The icon of a request to the assist service, for a button or for the
 * label above the title of a dialog. A screen reader skips it.
 */
export function AssistSpark() {
  return (
    <svg
      className="ui-assist-spark"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <path
        className="ui-assist-spark-main"
        d="M6.5 1c.5 3.6 2.4 5.5 6 6-3.6.5-5.5 2.4-6 6-.5-3.6-2.4-5.5-6-6 3.6-.5 5.5-2.4 6-6z"
      />
      <path
        className="ui-assist-spark-small"
        d="M12.5 9.5c.25 1.8 1.2 2.75 3 3-1.8.25-2.75 1.2-3 3-.25-1.8-1.2-2.75-3-3 1.8-.25 2.75-1.2 3-3z"
      />
    </svg>
  )
}

/**
 * A button that asks the assist service. Its icon and its label tell it
 * from the other buttons, not its colors alone.
 *
 * A busy button, or one that the caller marks `aria-disabled`, stays in the
 * tab order and takes no click: a person can still reach it and read why.
 * As a submit button, it then submits nothing, by a click or by Enter.
 */
export function AssistButton({
  emphasis = 'outline',
  size = 'regular',
  busy = false,
  className,
  children,
  type = 'button',
  onClick,
  ...props
}: AssistButtonProps) {
  const classes = ['ui-assist', `ui-assist-${emphasis}`]
  if (size === 'small') classes.push('ui-assist-small')
  if (busy) classes.push('ui-assist-busy')
  if (className) classes.push(className)
  const marked = props['aria-disabled']
  const inactive = busy || marked === true || marked === 'true'
  // The browser turns Enter and Space on the button into a click, so this
  // also covers the keyboard.
  const clicked = (event: MouseEvent<HTMLButtonElement>) => {
    if (inactive) event.preventDefault()
    else onClick?.(event)
  }
  return (
    <button
      type={type}
      className={classes.join(' ')}
      {...props}
      aria-disabled={inactive ? true : undefined}
      aria-busy={busy ? true : undefined}
      onClick={clicked}
    >
      {busy ? (
        <span className="ui-assist-spinner" aria-hidden="true" />
      ) : (
        <AssistSpark />
      )}
      {children}
    </button>
  )
}
