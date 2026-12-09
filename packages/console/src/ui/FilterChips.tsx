import './ui.css'

export interface FilterChip<Id extends string> {
  id: Id
  label: string
  count: number
}

/**
 * Filters of a list as a row of chips, each with the number of rows it
 * shows. One chip is pressed at a time.
 */
export function FilterChips<Id extends string>({
  label,
  chips,
  value,
  onChange,
}: {
  /** The name of the group of chips, for assistive technologies. */
  label: string
  chips: readonly FilterChip<Id>[]
  value: Id
  onChange: (id: Id) => void
}) {
  return (
    <div className="ui-chips" role="group" aria-label={label}>
      {chips.map(chip => (
        <button
          key={chip.id}
          type="button"
          className="ui-chip"
          aria-pressed={chip.id === value}
          onClick={() => onChange(chip.id)}
        >
          {chip.label} <b>{chip.count}</b>
        </button>
      ))}
    </div>
  )
}
