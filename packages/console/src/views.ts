// The views of the console. Each entry gives what the sidebar, the address
// and the title of a view need. A new view adds its entry to VIEWS.

/** The groups of the sidebar, in their order. */
export const VIEW_GROUPS = ['Decisions', 'Code', 'Settings'] as const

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
}

export const VIEWS = [
  { id: 'overview', label: 'Overview', group: 'Decisions' },
  { id: 'feature-map', label: 'Feature map', group: 'Decisions' },
  { id: 'decisions', label: 'Decisions', group: 'Decisions', item: 'decision' },
  { id: 'reviews', label: 'Reviews', group: 'Decisions' },
  { id: 'draft', label: 'Draft', group: 'Decisions' },
  { id: 'drift', label: 'Drift', group: 'Code' },
  { id: 'links-to-repair', label: 'Links to repair', group: 'Code' },
  { id: 'files', label: 'Files', group: 'Code' },
  { id: 'coverage', label: 'Coverage', group: 'Code' },
  { id: 'account', label: 'Account', group: 'Settings' },
  { id: 'people', label: 'People', group: 'Settings' },
  { id: 'integrations', label: 'Integrations', group: 'Settings' },
  {
    id: 'usage',
    label: 'AI credits',
    group: 'Settings',
    aliases: ['ai-credits'],
  },
  { id: 'mcp', label: 'MCP & agents', group: 'Settings' },
] as const satisfies readonly ViewEntry[]

export type ViewId = (typeof VIEWS)[number]['id']

/** The entry of a view. */
export function viewEntry(id: ViewId): ViewEntry {
  return VIEWS.find(view => view.id === id)!
}

/** The view that a name or one of its aliases names, if any. */
export function findView(name: string | null | undefined): ViewId | undefined {
  if (name == null) return undefined
  const views: readonly ViewEntry[] = VIEWS
  return views.find(view => view.id === name || view.aliases?.includes(name))
    ?.id as ViewId | undefined
}
