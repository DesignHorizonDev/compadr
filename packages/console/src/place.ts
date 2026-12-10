// The place of the console in its address, so that the back and forward
// buttons of the browser, a reload and a shared link all show the same screen.
//
// Each view has its own path, such as /decisions or /decisions/12. The
// repository, the report and the file stay in the query: the repository and
// the report apply to every view, and a file path has an extension, which the
// server would take for a file of the pages.

import { findView, viewEntry, type ViewId } from './views.ts'

/** What the address names. A missing part keeps the default of the console. */
export interface Place {
  view?: ViewId
  repository?: string
  report?: string
  decision?: number
  /** The feature that the Feature map opens: declared, or proposed. */
  feature?: FeaturePlace
  file?: string
  /** The path of an address that names no view, such as /nowhere. */
  unknown?: string
}

export interface FeaturePlace {
  id: string
  proposed: boolean
}

// The first part of the path of a feature: /features/trash, or
// /features/proposed/billing for a proposal, which the repository does not
// declare.
const FEATURES = 'features'
const FEATURE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
// The parameter of the Drift view that names the feature it shows alone.
const FEATURE = 'feature'

function featurePlace(parts: string[]): FeaturePlace | undefined {
  const proposed = parts[0] === 'proposed' && parts.length === 2
  const id = proposed ? parts[1] : parts.length === 1 ? parts[0] : undefined
  return id !== undefined && FEATURE_ID.test(id) ? { id, proposed } : undefined
}

// The parameters of the query that the console owns. Others stay as they are.
const QUERY_KEYS = ['repository', 'report', 'file'] as const
// The parameters of the first addresses, before the views had their path.
const LEGACY_KEYS = ['view', 'decision'] as const

function decisionNumber(text: string | null | undefined): number | undefined {
  if (text == null || !/^\d+$/.test(text)) return undefined
  const number = Number(text)
  return Number.isSafeInteger(number) && number > 0 ? number : undefined
}

/**
 * Reads a place from the path and the query of an address. The first form,
 * `/?view=decisions&decision=12`, still opens the same screen.
 */
export function readPlace(pathname: string, search: string): Place {
  const params = new URLSearchParams(search)
  const place: Place = {}
  const parts = pathname.split('/').filter(part => part !== '')
  const [given, number] = parts
  // An alias reads as its view: the console then writes the path of the view.
  const view = findView(given)
  const feature = given === FEATURES ? featurePlace(parts.slice(1)) : undefined
  if (feature !== undefined) {
    place.view = 'feature-map'
    place.feature = feature
  } else if (given === FEATURES && parts.length === 1) {
    // The breadcrumb of a feature leads to /features: it opens the map.
    place.view = 'feature-map'
  } else if (view !== undefined) {
    place.view = view
    if (viewEntry(view).item === 'decision')
      place.decision = decisionNumber(number)
  } else if (given === undefined) {
    place.view = findView(params.get('view'))
    place.decision = decisionNumber(params.get('decision'))
  } else {
    place.unknown = `/${parts.join('/')}`
  }
  for (const key of QUERY_KEYS) {
    const value = params.get(key)
    if (value) place[key] = value
  }
  // The Drift view can show the signals of one feature: /drift?feature=trash.
  if (place.view === 'drift') {
    place.feature = featurePlace(params.get(FEATURE)?.split('/') ?? [])
  }
  for (const key of Object.keys(place) as (keyof Place)[]) {
    if (place[key] === undefined) delete place[key]
  }
  return place
}

/**
 * The path and the query of the address of a place. The parameters of
 * `search` that the console does not own keep their order and their value.
 */
export function placeAddress(place: Place, search = ''): string {
  let path = '/'
  if (place.view === 'feature-map' && place.feature !== undefined) {
    const { id, proposed } = place.feature
    path = `/${FEATURES}/${proposed ? 'proposed/' : ''}${id}`
  } else if (place.view !== undefined) {
    path = `/${place.view}`
    if (
      viewEntry(place.view).item === 'decision' &&
      place.decision !== undefined
    )
      path += `/${place.decision}`
  } else if (place.unknown !== undefined) {
    // The address of an unknown page stays as it was typed.
    path = place.unknown
  }
  const params = new URLSearchParams(search)
  for (const key of [...QUERY_KEYS, ...LEGACY_KEYS, FEATURE]) params.delete(key)
  for (const key of QUERY_KEYS) {
    const value = place[key]
    if (value !== undefined) params.set(key, value)
  }
  if (place.view === 'drift' && place.feature !== undefined) {
    const { id, proposed } = place.feature
    params.set(FEATURE, `${proposed ? 'proposed/' : ''}${id}`)
  }
  const query = params.toString()
  return query === '' ? path : `${path}?${query}`
}
