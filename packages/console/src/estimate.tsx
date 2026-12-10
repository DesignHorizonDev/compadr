import { useEffect, useState } from 'react'
import {
  estimateCost,
  estimateRemaining,
  type AssistEstimate,
} from './assist.ts'

/**
 * The estimate of a call: `'loading'` until the server answers, then the
 * estimate, or undefined when the source gives none or the server cannot
 * tell.
 */
export type EstimateState = AssistEstimate | 'loading' | undefined

/** The estimate of a call, read once per key. */
export function useEstimate(
  key: string,
  read: (() => Promise<AssistEstimate | null>) | undefined
): EstimateState {
  const [shown, setShown] = useState<{
    key: string
    value: AssistEstimate | null
  }>()
  useEffect(() => {
    if (read === undefined) return
    let active = true
    // An answer without an estimate clears the one shown before: after a
    // failed call, an old cost would be wrong.
    read().then(
      value => {
        if (active) setShown({ key, value })
      },
      () => {
        if (active) setShown({ key, value: null })
      }
    )
    return () => {
      active = false
    }
    // The key names the call: a new reader for the same call reads nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, read === undefined])
  if (read === undefined) return undefined
  return shown?.key === key ? (shown.value ?? undefined) : 'loading'
}

/** The cost of a call in words, or null while unknown. */
export function estimateCostOf(estimate: EstimateState): string | null {
  return estimate === undefined || estimate === 'loading'
    ? null
    : estimateCost(estimate)
}

/** The cost after the label of a button, as the server tells it. */
export function EstimateCost({ estimate }: { estimate?: EstimateState }) {
  if (estimate === undefined) return null
  // The button keeps its place while the server counts the cost.
  if (estimate === 'loading') {
    return (
      <>
        {' '}
        <span className="ui-button-cost">loading the cost…</span>
      </>
    )
  }
  // The space keeps the label and the cost apart in the name of the button.
  return (
    <>
      {' '}
      <span className="ui-button-cost">{estimateCost(estimate)}</span>
    </>
  )
}

/** The credits left, under a button, when the server gives a cap. */
export function EstimateRemaining({ estimate }: { estimate?: EstimateState }) {
  const remaining =
    estimate !== undefined &&
    estimate !== 'loading' &&
    estimateRemaining(estimate)
  if (!remaining) return null
  return <p className="signal-target muted">{remaining}</p>
}
