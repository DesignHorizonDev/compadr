import { useEffect, useRef } from 'react'

/**
 * A reference to the detail of a row, which scrolls it into view when the
 * key of the row changes. On a narrow screen the detail sits above the
 * list, out of sight of the row that a person just opened.
 */
export function useReveal<Element extends HTMLElement>(key: unknown) {
  const ref = useRef<Element>(null)
  useEffect(() => {
    if (key !== undefined) ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [key])
  return ref
}
