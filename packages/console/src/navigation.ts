// The sidebar of the console: the views of VIEWS, grouped in the order of
// VIEW_GROUPS.

import { VIEW_GROUPS, VIEWS, viewEntry, type ViewId } from './views.ts'

export type { ViewId } from './views.ts'

export const NAVIGATION = VIEW_GROUPS.map(group => ({
  group,
  views: VIEWS.filter(view => view.group === group),
}))

export const DEFAULT_VIEW: ViewId = 'drift'

export function viewLabel(id: ViewId): string {
  return viewEntry(id).label
}
