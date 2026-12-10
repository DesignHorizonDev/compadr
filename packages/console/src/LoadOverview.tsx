import { useEffect, useState, type ReactNode } from 'react'
import type { PortalOverview, PortalSource } from './portal.ts'

type Loadable<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Reads the overview of a source, then shows it. A console without portal
 * reads it from its reports when the view opens.
 */
export function LoadOverview({
  portal,
  children,
}: {
  portal: PortalSource
  children: (overview: PortalOverview) => ReactNode
}) {
  const [overview, setOverview] = useState<Loadable<PortalOverview>>({
    state: 'loading',
  })

  useEffect(() => {
    let active = true
    portal.overview().then(
      value =>
        active &&
        setOverview(
          value === null
            ? { state: 'error', message: 'The server gives no overview.' }
            : { state: 'ready', value }
        ),
      (error: unknown) =>
        active && setOverview({ state: 'error', message: errorMessage(error) })
    )
    return () => {
      active = false
    }
  }, [portal])

  if (overview.state === 'loading') {
    return <p className="muted">Loading the reports…</p>
  }
  if (overview.state === 'error') {
    return (
      <p className="content-note" role="alert">
        The overview cannot be read: {overview.message}
      </p>
    )
  }
  return children(overview.value)
}
