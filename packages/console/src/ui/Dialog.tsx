import {
  useEffect,
  useId,
  useRef,
  type MouseEvent,
  type ReactNode,
} from 'react'
import './assist.css'

export interface DialogProps {
  open: boolean
  /**
   * A person closed the dialog: the Escape key, a click outside it, or a
   * button of the caller. The caller then sets `open` to false.
   */
  onClose: () => void
  /** A short label above the title, such as the name of a service. */
  kicker?: ReactNode
  title: ReactNode
  /** What the action does. A screen reader reads it with the title. */
  description?: ReactNode
  children?: ReactNode
  /** The buttons, the main action last. */
  actions: ReactNode
}

/**
 * A modal dialog that asks a person to confirm an action. The browser keeps
 * the focus inside it and closes it on Escape. The focus starts on the
 * title, so that the Enter key confirms nothing that the person has not
 * read, and it goes back to the element that had it once the dialog closes.
 */
export function Dialog({
  open,
  onClose,
  kicker,
  title,
  description,
  children,
  actions,
}: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const opener = useRef<Element | null>(null)
  const pressedOutside = useRef(false)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    const element = dialog.current
    if (element === null) return
    if (open && !element.open) {
      opener.current = document.activeElement
      element.showModal()
      heading.current?.focus()
    } else if (!open && element.open) {
      element.close()
    }
  }, [open])

  // The browser closed the dialog, on Escape or after `close()`.
  const closed = () => {
    const previous = opener.current
    opener.current = null
    if (previous instanceof HTMLElement && previous.isConnected) {
      previous.focus()
    }
    if (open) onClose()
  }

  // The dialog has no padding: a press or a click on the element itself is
  // on its backdrop. A press that starts inside the dialog, such as a
  // selection of text, and ends on the backdrop gives a click on the dialog
  // too: it does not close it.
  const pressed = (event: MouseEvent<HTMLDialogElement>) => {
    pressedOutside.current = event.target === event.currentTarget
  }
  const clicked = (event: MouseEvent<HTMLDialogElement>) => {
    const outside =
      pressedOutside.current && event.target === event.currentTarget
    pressedOutside.current = false
    if (outside) onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="ui-dialog"
      aria-labelledby={titleId}
      aria-describedby={description === undefined ? undefined : descriptionId}
      onClose={closed}
      onMouseDown={pressed}
      onClick={clicked}
    >
      {open && (
        <>
          <div className="ui-dialog-head">
            {kicker !== undefined && (
              <p className="ui-dialog-kicker">{kicker}</p>
            )}
            <h2
              ref={heading}
              id={titleId}
              className="ui-dialog-title"
              tabIndex={-1}
            >
              {title}
            </h2>
          </div>
          <div className="ui-dialog-body">
            {description !== undefined && (
              <p id={descriptionId} className="ui-dialog-description">
                {description}
              </p>
            )}
            {children}
          </div>
          <div className="ui-dialog-actions">{actions}</div>
        </>
      )}
    </dialog>
  )
}
