// The place of the console in its address, so that the back and forward
// buttons of the browser, a reload and a shared link all show the same screen.
//
// Each view has its own path, such as /decisions or /decisions/12. The
// repository, the report and the file stay in the query: the repository and
// the report apply to every view, and a file path has an extension, which the
// server would take for a file of the pages.

import { NAVIGATION, type ViewId } from './navigation.ts'

/** What the address names. A missing part keeps the default of the console. */
export interface Place {
  view?: ViewId
  repository?: string
  report?: string
  decision?: number
  file?: string
  /** The path of an address that names no view, such as /nowhere. */
  unknown?: string
}

// Former or familiar names of a view, read as the view itself. The console
// then writes the address of the view.
const ALIASES: Record<string, ViewId> = { 'ai-credits': 'usage' }

// The parameters of the query that the console owns. Others stay as they are.
const QUERY_KEYS = ['repository', 'report', 'file'] as const
// The parameters of the first addresses, before the views had their path.
const LEGACY_KEYS = ['view', 'decision'] as const

function isView(name: string | null | undefined): name is ViewId {
  return NAVIGATION.some(({ views }) => views.some(view => view.id === name))
}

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
  const name = given !== undefined && given in ALIASES ? ALIASES[given] : given
  if (isView(name)) {
    place.view = name
    if (name === 'decisions') place.decision = decisionNumber(number)
  } else if (name === undefined) {
    const view = params.get('view')
    if (isView(view)) place.view = view
    place.decision = decisionNumber(params.get('decision'))
  } else {
    place.unknown = `/${parts.join('/')}`
  }
  for (const key of QUERY_KEYS) {
    const value = params.get(key)
    if (value) place[key] = value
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
  if (place.view !== undefined) {
    path = `/${place.view}`
    if (place.view === 'decisions' && place.decision !== undefined)
      path += `/${place.decision}`
  } else if (place.unknown !== undefined) {
    // The address of an unknown page stays as it was typed.
    path = place.unknown
  }
  const params = new URLSearchParams(search)
  for (const key of [...QUERY_KEYS, ...LEGACY_KEYS]) params.delete(key)
  for (const key of QUERY_KEYS) {
    const value = place[key]
    if (value !== undefined) params.set(key, value)
  }
  const query = params.toString()
  return query === '' ? path : `${path}?${query}`
}
