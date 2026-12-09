import type { ReactNode } from 'react'
import './ui.css'

/** One card of numbers: what it counts, the count, and a detail. */
export interface Tally<Id extends string> {
  id: Id
  label: ReactNode
  value: ReactNode
  detail?: ReactNode
}

/**
 * The cards of numbers above a list. Each card shows the rows that it
 * counts, and the card pressed is the one whose rows the list shows.
 */
export function Tallies<Id extends string>({
  label,
  tallies,
  value,
  onChange,
}: {
  /** The name of the group, for assistive technologies. */
  label: string
  tallies: readonly Tally<Id>[]
  value: Id
  onChange: (id: Id) => void
}) {
  return (
    <div className="ui-tallies" role="group" aria-label={label}>
      {tallies.map(tally => (
        <button
          key={tally.id}
          type="button"
          className="ui-tally"
          aria-pressed={tally.id === value}
          onClick={() => onChange(tally.id)}
        >
          <span className="ui-tally-label">{tally.label}</span>{' '}
          <span className="ui-tally-value">{tally.value}</span>
          {tally.detail !== undefined && (
            <>
              {' '}
              <span className="ui-tally-detail">{tally.detail}</span>
            </>
          )}
        </button>
      ))}
    </div>
  )
}
