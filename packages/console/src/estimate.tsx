import { useEffect, useState } from 'react'
import {
  estimateCost,
  estimateRemaining,
  type AssistEstimate,
} from './assist.ts'

/**
 * The estimate of a call, read once per key. Undefined while it loads, and
 * when the source gives no estimate or the server cannot tell.
 */
export function useEstimate(
  key: string,
  read: (() => Promise<AssistEstimate | null>) | undefined
): AssistEstimate | undefined {
  const [shown, setShown] = useState<{ key: string; value: AssistEstimate }>()
  useEffect(() => {
    if (read === undefined) return
    let active = true
    // An answer without an estimate clears the one shown before: after a
    // failed call, an old cost would be wrong.
    read().then(
      value => {
        if (active) setShown(value === null ? undefined : { key, value })
      },
      () => {
        if (active) setShown(undefined)
      }
    )
    return () => {
      active = false
    }
    // The key names the call: a new reader for the same call reads nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, read === undefined])
  return shown?.key === key ? shown.value : undefined
}

/** The cost after the label of a button, as the server tells it. */
export function EstimateCost({ estimate }: { estimate?: AssistEstimate }) {
  if (estimate === undefined) return null
  // The space keeps the label and the cost apart in the name of the button.
  return (
    <>
      {' '}
      <span className="ui-button-cost">{estimateCost(estimate)}</span>
    </>
  )
}

/** The credits left, under a button, when the server gives a cap. */
export function EstimateRemaining({ estimate }: { estimate?: AssistEstimate }) {
  const remaining = estimate && estimateRemaining(estimate)
  if (!remaining) return null
  return <p className="signal-target muted">{remaining}</p>
}
