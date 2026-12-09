// The views that the server serves. A server may leave out an optional view
// of OPTIONAL_VIEWS: `Capabilities.optionalViews` names the optional views
// that it serves. Without the field, as on a local console or a server older
// than the field, it serves every view.
import { createContext, useContext } from 'react'
import type { ViewId } from './views.ts'

/** The views that a server may leave out. */
export const OPTIONAL_VIEWS: readonly ViewId[] = ['documents']

/**
 * Whether the server serves a view, from the optional views that its
 * capabilities name. Undefined names none: the server serves every view.
 */
export function servedView(
  id: ViewId,
  optionalViews: readonly string[] | undefined
): boolean {
  return (
    optionalViews === undefined ||
    !OPTIONAL_VIEWS.includes(id) ||
    optionalViews.includes(id)
  )
}

/** The optional views that the server serves; undefined for all of them. */
export const ServedViewsContext = createContext<readonly string[] | undefined>(
  undefined
)

/** Whether the server serves a view, as the page reads it. */
export function useServedView(): (id: ViewId) => boolean {
  const optionalViews = useContext(ServedViewsContext)
  return id => servedView(id, optionalViews)
}
