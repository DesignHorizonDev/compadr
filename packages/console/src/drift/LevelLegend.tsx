// The meaning of the three levels of drift, folded under one summary. Drift,
// the Overview and the page of a decision show the same legend.
import { DRIFT_LEVELS, LEVELS } from './signals.ts'

export function LevelLegend() {
  return (
    <details className="level-legend">
      <summary>What the levels mean</summary>
      <dl>
        {DRIFT_LEVELS.map(level => (
          <div key={level}>
            <dt>
              <span aria-hidden="true">{LEVELS[level].symbol}</span>{' '}
              {LEVELS[level].label}
            </dt>
            <dd>{LEVELS[level].hint}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}
