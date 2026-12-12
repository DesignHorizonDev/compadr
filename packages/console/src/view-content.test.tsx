import { describe, expect, it } from 'vitest'
import type { AccountState } from './account/account.ts'
import type { Me, PortalSource } from './portal.ts'
import type { ReportSource } from './reports.ts'
import { VIEW_CONTENT, viewContent, type ViewContext } from './view-content.tsx'
import { VIEWS } from './views.ts'

const nothing = () => {}

function context(change: Partial<ViewContext> = {}): ViewContext {
  return {
    source: {} as ReportSource,
    reviews: { list: () => Promise.resolve(null) },
    plain: undefined,
    drafting: undefined,
    portal: undefined,
    overview: null,
    localOverview: undefined,
    localConsole: false,
    overviewPending: false,
    me: null,
    account: {} as AccountState,
    signOut: nothing,
    signOutFailure: undefined,
    selectedId: undefined,
    report: undefined,
    open: {},
    selectDecision: nothing,
    selectFeature: nothing,
    go: nothing,
    select: nothing,
    openReport: nothing,
    refreshAccount: nothing,
    ...change,
  }
}

describe('viewContent', () => {
  it('gives each view of the sidebar a content', () => {
    const without = VIEWS.filter(view => VIEW_CONTENT[view.id] === undefined)
    expect(without.map(view => view.id)).toEqual([])
  })

  it('renders nothing while the data of the view is missing', () => {
    expect(viewContent('decisions', context())).toBeUndefined()
    expect(
      viewContent('decisions', context({ report: { state: 'loading' } }))
    ).toBeUndefined()
    expect(viewContent('reviews', context())).toBeUndefined()
    expect(viewContent('account', context())).toBeUndefined()
  })

  it('renders the pages of an administrator for an administrator only', () => {
    const portal = {} as PortalSource
    const member = { role: 'editor' } as unknown as Me
    const admin = { role: 'admin' } as unknown as Me
    expect(
      viewContent('usage', context({ portal, me: member }))
    ).toBeUndefined()
    expect(viewContent('usage', context({ portal, me: admin }))).toBeDefined()
    expect(viewContent('people', context({ portal, me: member }))).toBeDefined()
  })

  it('renders the overview of a portal, or the one of the local reports', () => {
    const portal = {} as PortalSource
    expect(viewContent('overview', context({ portal }))).toBeUndefined()
    expect(
      viewContent('overview', context({ portal, localOverview: portal }))
    ).toBeDefined()
  })

  it('tells the Reviews page what the server is and who manages the AI credits', () => {
    const props = (change: Partial<ViewContext>) =>
      (
        viewContent('reviews', context({ selectedId: 'app', ...change })) as {
          // The page sits in the provider that says what the server is.
          props: { children: { props: { local: boolean; credits: unknown } } }
        }
      ).props.children.props
    // A console on a workstation, as the capabilities say.
    expect(props({ localConsole: true })).toMatchObject({
      local: true,
      credits: undefined,
    })
    // A portal: an administrator gets the address of the page of the credits.
    const portal = {} as PortalSource
    const admin = props({ portal, me: { role: 'admin' } as unknown as Me })
    expect(admin.local).toBe(false)
    expect(admin.credits).toMatchObject({ href: '/usage' })
    expect(
      props({ portal, me: { role: 'editor' } as unknown as Me }).credits
    ).toBe('administrator')
  })

  it('renders the Draft view without a report', () => {
    expect(viewContent('draft', context())).toBeDefined()
  })
})
