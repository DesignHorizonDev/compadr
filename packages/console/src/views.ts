// The views of the console. Each entry gives what the sidebar, the address
// and the title of a view need. A new view adds its entry to VIEWS.

/**
 * The groups of the sidebar, in their order. They follow the work on a
 * repository: start from the overview, understand the decisions, fix where
 * the code departs from them, then publish the draft.
 */
export const VIEW_GROUPS = [
  'Start',
  'Understand',
  'Fix',
  'Publish',
  'Settings',
] as const

/** The groups whose title stays out of sight: their entry speaks for itself. */
export const UNTITLED_GROUPS: readonly ViewGroup[] = ['Start']

export type ViewGroup = (typeof VIEW_GROUPS)[number]

export interface ViewEntry {
  /** The name of the view, and the first part of its path. */
  id: string
  /** The name of the view in the sidebar and in its title. */
  label: string
  group: ViewGroup
  /**
   * The item that the second part of the path names, such as the number of
   * a decision in /decisions/12.
   */
  item?: 'decision'
  /** Former or familiar names of the view, read as the view itself. */
  aliases?: readonly string[]
  /**
   * A view of the hosted portal, such as the account or the people of an
   * organization. A local console leaves it out of the sidebar.
   */
  portal?: true
  /**
   * A view that the line at the bottom of the sidebar opens, rather than an
   * entry of its group.
   */
  footer?: true
  /**
   * A view of the local console only. A portal answers its address as an
   * address that names no page.
   */
  local?: true
}

export const VIEWS = [
  { id: 'overview', label: 'Overview', group: 'Start' },
  {
    id: 'decisions',
    label: 'Decisions',
    group: 'Understand',
    item: 'decision',
  },
  { id: 'feature-map', label: 'Feature map', group: 'Understand' },
  { id: 'documents', label: 'Documents', group: 'Understand' },
  { id: 'files', label: 'Files', group: 'Understand' },
  { id: 'coverage', label: 'Coverage', group: 'Understand' },
  { id: 'drift', label: 'Drift', group: 'Fix' },
  { id: 'links-to-repair', label: 'Links to repair', group: 'Fix' },
  { id: 'reviews', label: 'Reviews', group: 'Fix' },
  { id: 'draft', label: 'Draft changes', group: 'Publish' },
  { id: 'account', label: 'Account', group: 'Settings', portal: true },
  { id: 'people', label: 'People', group: 'Settings', portal: true },
  {
    id: 'integrations',
    label: 'Integrations',
    group: 'Settings',
    portal: true,
  },
  {
    id: 'local-and-hosted',
    label: 'Local and hosted',
    group: 'Settings',
    footer: true,
    local: true,
  },
  {
    id: 'usage',
    label: 'AI credits',
    group: 'Settings',
    aliases: ['ai-credits'],
    portal: true,
  },
] as const satisfies readonly ViewEntry[]

/**
 * A link to a page outside the console, such as a guide. The links sit at the
 * bottom of the sidebar, above the account or the local console.
 */
export interface NavLink {
  label: string
  href: string
}

/** The guide of the MCP server, which connects coding agents to Compadr. */
export const MCP_GUIDE =
  'https://github.com/DesignHorizonDev/compadr/blob/main/docs/reference.md#mcp-server-for-coding-agents'

/** The links at the bottom of the sidebar. */
export const NAV_LINKS: readonly NavLink[] = [
  { label: 'MCP & agents', href: MCP_GUIDE },
]

export type ViewId = (typeof VIEWS)[number]['id']

/** The entry of a view. */
export function viewEntry(id: ViewId): ViewEntry {
  return VIEWS.find(view => view.id === id)!
}

/** Whether a view belongs to the hosted portal. */
export function portalView(id: ViewId): boolean {
  return viewEntry(id).portal === true
}

/** Whether a view belongs to the local console only. */
export function localView(id: ViewId): boolean {
  return viewEntry(id).local === true
}

/** The view that a name or one of its aliases names, if any. */
export function findView(name: string | null | undefined): ViewId | undefined {
  if (name == null) return undefined
  const views: readonly ViewEntry[] = VIEWS
  return views.find(view => view.id === name || view.aliases?.includes(name))
    ?.id as ViewId | undefined
}
