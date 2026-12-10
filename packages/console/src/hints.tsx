// The mentions of the hosted portal on a local console. Each mention is one
// factual sentence where a function of the portal is missing, with a link to
// the page "Local and hosted". `COMPADR_NO_HINTS` hides them all.
import { createContext, useContext, type ReactNode } from 'react'

/** Opens the page "Local and hosted", or null when no mention shows. */
export const HintsContext = createContext<(() => void) | null>(null)

/**
 * True once the console knows that it asks no assist service: the server
 * has none, or said so. False while the server has not answered.
 */
export const AssistMissingContext = createContext(false)

export function PortalHint({ children }: { children: ReactNode }) {
  const open = useContext(HintsContext)
  if (open === null) return null
  return (
    <p className="hint portal-hint">
      {children}{' '}
      <button type="button" className="link-button" onClick={open}>
        Local and hosted
      </button>
    </p>
  )
}
