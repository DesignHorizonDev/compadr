import type { ReactNode } from 'react'
import './ui.css'

/** The states of the console, with the colors of the tokens. */
export type Tone = 'in-sync' | 'review' | 'broken' | 'order' | 'info'

/** A short state, such as "Broken" or "3 to check", on a colored pill. */
export function StatusPill({
  tone,
  children,
}: {
  tone: Tone
  children: ReactNode
}) {
  return <span className={`ui-pill ui-pill-${tone}`}>{children}</span>
}

/** The status of a decision record, after a colored dot. */
export function DecisionStatus({ status }: { status: string }) {
  const known = ['proposed', 'accepted', 'deprecated', 'superseded', 'rejected']
  const name = status.toLowerCase()
  return (
    <span
      className={`ui-status ui-status-${known.includes(name) ? name : 'other'}`}
    >
      {status}
    </span>
  )
}
