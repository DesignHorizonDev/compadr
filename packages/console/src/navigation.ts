// The sidebar of the console: the views of VIEWS, grouped in the order of
// VIEW_GROUPS.

import {
  NAV_LINKS,
  VIEW_GROUPS,
  VIEWS,
  viewEntry,
  type ViewEntry,
  type ViewId,
} from './views.ts'

export type { ViewId } from './views.ts'

const ENTRIES: readonly ViewEntry[] = VIEWS

/**
 * The groups of the sidebar, their views and their links. Without a portal,
 * the views of the portal stay out, and a group without a view or a link
 * too. A view of the line at the bottom of the sidebar stays out as well,
 * and so does a view that the server does not serve.
 */
export function navigation(
  portal: boolean,
  served: (id: ViewId) => boolean = () => true
) {
  return VIEW_GROUPS.map(group => ({
    group,
    views: ENTRIES.filter(
      view =>
        view.group === group &&
        view.footer !== true &&
        (portal || view.portal !== true) &&
        served(view.id as ViewId)
    ) as { id: ViewId; label: string }[],
    links: NAV_LINKS.filter(link => link.group === group),
  })).filter(({ views, links }) => views.length + links.length > 0)
}

export const DEFAULT_VIEW: ViewId = 'drift'

export function viewLabel(id: ViewId): string {
  return viewEntry(id).label
}
