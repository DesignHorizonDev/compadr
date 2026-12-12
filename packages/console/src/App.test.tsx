import type { DriftReport, PlainSuggestion } from '@compadr/format'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { App } from './App.tsx'
import type { PlainSource } from './assist.ts'
import { navigation } from './navigation.ts'
import { MCP_GUIDE } from './views.ts'
import { summarize, type ReportSource } from './reports.ts'
import {
  makeCitedReport,
  makeDriftReport,
  makeReport,
  makeFeatureReport,
} from './testing/report.ts'
import {
  AnswerError,
  type PortalOverview,
  type PortalSource,
} from './portal.ts'
import { installModalDialog } from './testing/dialog.ts'
import { fakePortal } from './testing/portal.ts'
import { repositoryOverview } from './local-overview.ts'

// The console writes its place in the address: each test starts at the root.
beforeAll(installModalDialog)

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

const REPORTS: Record<string, DriftReport> = {
  'api-main': makeReport({ ref: 'main' }),
  'api-develop': makeReport({
    ref: 'develop',
    commit: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b',
  }),
  'web-main': makeReport({
    name: 'billing-web',
    commit: 'c0ffee1234567890abcdef1234567890abcdef12',
  }),
}

function memorySource(reports: Record<string, DriftReport>): ReportSource {
  return {
    list: () =>
      Promise.resolve(
        Object.entries(reports).map(([id, report]) => summarize(id, report))
      ),
    get: id =>
      reports[id]
        ? Promise.resolve(reports[id])
        : Promise.reject(new Error(`no report ${id}`)),
  }
}

function renderApp(source: ReportSource = memorySource(REPORTS)) {
  return { user: userEvent.setup(), ...render(<App source={source} />) }
}

const select = (name: string) =>
  screen.getByRole<HTMLSelectElement>('combobox', { name })
const options = (name: string) =>
  within(select(name))
    .getAllByRole('option')
    .map(option => option.textContent)
const note = (container: HTMLElement) =>
  container.querySelector('.content-note')?.textContent

describe('console shell', () => {
  it('shows the logo in the sidebar', () => {
    renderApp()
    const logo = screen.getByRole('img', { name: 'Compadr' })
    expect(logo.getAttribute('src')).toMatch(/logo-light.*\.svg$|^data:/)
  })

  it('lists the views of a local console in the main navigation', () => {
    renderApp()
    const nav = screen.getByRole('navigation', { name: 'Main' })
    const labels = within(nav)
      .getAllByRole('button')
      .map(button => button.textContent)
    expect(labels).toEqual(
      navigation(false).flatMap(({ views }) => views.map(view => view.label))
    )
    // The views of the hosted portal stay out of a local console.
    for (const label of ['Account', 'People', 'Integrations', 'AI credits']) {
      expect(labels).not.toContain(label)
    }
  })

  it('counts the broken signals next to Drift, as its description', async () => {
    const report = makeDriftReport()
    const broken = report.signals.filter(s => s.level === 'broken').length
    render(<App source={memorySource({ 'api-main': report })} />)
    const drift = await screen.findByRole('button', {
      name: 'Drift',
      description: `${broken} broken signals`,
    })
    expect(drift.textContent).toBe(`Drift${broken}`)
  })

  it('links the sidebar to the guide of the MCP server, in a new tab', () => {
    renderApp()
    // The link sits at the bottom of the sidebar, out of the list of views.
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(
      within(nav).queryByRole('link', { name: /^MCP & agents/ })
    ).toBeNull()
    const link = screen.getByRole('link', { name: /^MCP & agents/ })
    expect(link.getAttribute('href')).toBe(MCP_GUIDE)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.textContent).toBe('MCP & agents ↗ (opens in a new tab)')
  })

  it('lists the views of the portal once the server says it is one', async () => {
    render(
      <App
        source={memorySource(REPORTS)}
        portal={fakePortal({
          overview: () =>
            Promise.resolve({
              repositories: [],
              problems: [],
              refreshIntervalSeconds: 0,
            }),
        })}
      />
    )
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(
      await within(nav).findByRole('button', { name: 'People' })
    ).toBeTruthy()
    expect(
      within(nav)
        .getAllByRole('button')
        .map(button => button.textContent)
    ).toEqual(
      navigation(true).flatMap(({ views }) => views.map(view => view.label))
    )
    // A portal names its mode through the account, not through this line.
    expect(screen.queryByRole('button', { name: /^Local console/ })).toBeNull()
  })

  it('answers the address of Local and hosted in a portal as a page it does not have', async () => {
    window.history.pushState({}, '', '/local-and-hosted')
    try {
      render(
        <App
          source={memorySource(REPORTS)}
          portal={fakePortal({
            overview: () =>
              Promise.resolve({
                repositories: [],
                problems: [],
                refreshIntervalSeconds: 0,
              }),
          })}
        />
      )
      await screen.findByRole('heading', { level: 1, name: 'Page not found' })
      expect(screen.getByRole('alert').textContent).toContain(
        '/local-and-hosted'
      )
      expect(screen.queryByRole('region', { name: 'Hosted portal' })).toBeNull()
      await userEvent.click(
        screen.getByRole('button', { name: 'Open Overview' })
      )
      await screen.findByRole('heading', { level: 1, name: 'Overview' })
      expect(window.location.pathname).toBe('/overview')
    } finally {
      window.history.pushState({}, '', '/')
    }
  })

  it('names the local console at the bottom of the sidebar, and opens Local and hosted', async () => {
    const { user } = renderApp()
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).queryByText('Local and hosted')).toBeNull()
    const line = screen.getByRole('button', { name: /^Local console/ })
    await user.click(line)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Local and hosted'
    )
    expect(line.getAttribute('aria-current')).toBe('page')
    expect(window.location.pathname).toBe('/local-and-hosted')
    const local = screen.getByRole('region', { name: 'Local console' })
    expect(within(local).getByText('npx compadr console')).toBeTruthy()
    const hosted = screen.getByRole('region', { name: 'Hosted portal' })
    expect(within(hosted).getByText('npx compadr portal')).toBeTruthy()
    const pricing = screen.getByRole('link', {
      name: /^Pricing of the hosted portal/,
    })
    expect(pricing.getAttribute('href')).toBe('https://compadr.io/pricing/')
    expect(pricing.getAttribute('target')).toBe('_blank')
  })

  it('keeps the views of the portal out when the server fails to say what it is', async () => {
    window.history.replaceState(null, '', '/people')
    try {
      render(
        <App
          source={memorySource(REPORTS)}
          portal={fakePortal({
            // A failure that is not transient: the console does not try again.
            overview: () => Promise.reject(new AnswerError('Not found', 404)),
          })}
        />
      )
      // In doubt, the console stays local.
      expect(
        await screen.findByText(/This page belongs to the hosted portal\./)
      ).toBeTruthy()
      const nav = screen.getByRole('navigation', { name: 'Main' })
      expect(within(nav).queryByRole('button', { name: 'People' })).toBeNull()
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('waits for the server before it shows a view of the portal', () => {
    window.history.replaceState(null, '', '/people')
    try {
      render(
        <App
          source={memorySource(REPORTS)}
          portal={fakePortal({ overview: () => new Promise(() => {}) })}
        />
      )
      expect(screen.getByRole('status').textContent).toBe(
        'Loading the console…'
      )
      expect(
        screen.queryByText(/This page belongs to the hosted portal\./)
      ).toBeNull()
      const nav = screen.getByRole('navigation', { name: 'Main' })
      for (const label of ['Account', 'People', 'Integrations', 'AI credits']) {
        expect(within(nav).queryByRole('button', { name: label })).toBeNull()
      }
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('says that a view of the portal belongs to the hosted portal', async () => {
    window.history.replaceState(null, '', '/people')
    const { user } = renderApp()
    expect(
      await screen.findByText(/This page belongs to the hosted portal\./)
    ).toBeTruthy()
    expect(screen.queryByText(/available in a later version/)).toBeNull()
    // The page then says what the local console does and what the hosted
    // portal adds.
    expect(screen.getByRole('region', { name: 'Hosted portal' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Overview' }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Overview'
    )
  })

  it('opens on the drift view and switches views', async () => {
    const { user, container } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Drift')
    await user.click(screen.getByRole('button', { name: 'Reviews' }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Reviews'
    )
    expect(
      screen
        .getByRole('button', { name: 'Reviews' })
        .getAttribute('aria-current')
    ).toBe('page')
    expect(container.querySelector('.breadcrumb')?.textContent).toBe(
      'billing-api/Reviews'
    )
  })
})

describe('the menu on a narrow screen', () => {
  it('folds the navigation, and folds it again once a view is chosen', async () => {
    const { user, container } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    const toggle = screen.getByRole('button', { name: 'Menu' })
    const body = container.querySelector('.sidebar-body')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.getAttribute('aria-controls')).toBe(body.id)
    expect(body.hasAttribute('data-open')).toBe(false)
    await user.click(toggle)
    expect(
      screen
        .getByRole('button', { name: 'Close the menu' })
        .getAttribute('aria-expanded')
    ).toBe('true')
    expect(body.hasAttribute('data-open')).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Reviews' }))
    expect(body.hasAttribute('data-open')).toBe(false)
    expect(screen.getByRole('button', { name: 'Menu' })).toBeTruthy()
  })
})

describe('the keyboard', () => {
  it('reaches a link past the menu first, which leads to the content', async () => {
    const { user, container } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    const address = window.location.href

    await user.tab()
    const link = screen.getByRole('link', { name: 'Skip to the content' })
    expect(document.activeElement).toBe(link)
    await user.keyboard('{Enter}')

    expect(document.activeElement).toBe(container.querySelector('main'))
    // The address names the view: the link adds no anchor to it.
    expect(window.location.href).toBe(address)
  })

  it('moves the focus to the title of the view that the menu opens', async () => {
    const { user } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)

    await user.click(screen.getByRole('button', { name: 'Reviews' }))

    const title = screen.getByRole('heading', { level: 1, name: 'Reviews' })
    expect(document.activeElement).toBe(title)
  })

  it('leaves the focus on the repository list when its value changes the page', async () => {
    const { user } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    const list = select('Repository')
    list.focus()

    // "All repositories" opens the Overview.
    await user.selectOptions(list, '')
    await screen.findByRole('heading', { level: 1, name: 'Overview' })
    expect(document.activeElement).toBe(list)

    // A repository chosen there opens its Drift view.
    await user.selectOptions(list, 'billing-web')
    await screen.findByRole('heading', { level: 1, name: 'Drift' })
    expect(document.activeElement).toBe(list)
  })

  it('leaves the focus on the reference list when its value changes the report', async () => {
    const { user } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    const list = select('Git reference')
    list.focus()
    await user.selectOptions(list, 'api-develop')
    await screen.findByText(/develop at commit 9a8b7c6d/)
    expect(document.activeElement).toBe(list)
  })

  it('leaves the focus in place when the console opens', async () => {
    renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    expect(document.activeElement).toBe(document.body)
  })
})

describe('a next step of the Overview', () => {
  it('opens Drift on the level it names, for its repository only', async () => {
    const reports: Record<string, DriftReport> = {
      'api-main': makeDriftReport(),
      'web-main': makeReport({
        name: 'billing-web',
        commit: 'c0ffee1234567890abcdef1234567890abcdef12',
      }),
    }
    const api = {
      ...repositoryOverview('api-main', reports['api-main']!),
      steps: [
        {
          kind: 'review-signals',
          target: { kind: 'repository' as const },
          method: 'automatic' as const,
          verification: 'no-review-signal',
          data: { review: 2 },
        },
      ],
    }
    const web = {
      ...repositoryOverview('web-main', reports['web-main']!),
      steps: [],
    }
    const user = userEvent.setup()
    render(
      <App
        source={memorySource(reports)}
        portal={fakePortal({
          overview: () =>
            Promise.resolve({
              repositories: [api, web],
              problems: [],
              refreshIntervalSeconds: 0,
            }),
          queue: () => Promise.resolve({ rows: [] }),
        })}
      />
    )
    await user.click(
      await screen.findByRole('button', {
        name: `Review the signals of ${api.name}`,
      })
    )
    expect(
      (await screen.findByRole('button', { name: /^To review/ })).getAttribute(
        'aria-pressed'
      )
    ).toBe('true')
    // Another repository opens on its broken signals.
    await user.selectOptions(select('Repository'), 'billing-web')
    await vi.waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: /^Broken/ })
          .getAttribute('aria-pressed')
      ).toBe('true')
    )
  })
})

describe('reports', () => {
  it('fills the selectors from the list of reports', async () => {
    const { container } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    expect(options('Repository')).toEqual([
      'All repositories',
      'billing-api',
      'billing-web',
    ])
    expect(options('Git reference')).toEqual([
      'main · 4f1c2a9e',
      'develop · 9a8b7c6d',
    ])
    expect(note(container)).toMatch(/^main at commit 4f1c2a9e · scanned /)
  })

  it('names no repository on the Overview of several repositories', async () => {
    const { user } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Overview' }))
    expect(select('Repository').value).toBe('')
    expect(select('Repository').selectedOptions[0]?.textContent).toBe(
      'All repositories'
    )
    // The breadcrumb names the page only, and no reference is offered.
    expect(document.querySelector('.breadcrumb')?.textContent).toBe('Overview')
    expect(screen.queryByRole('combobox', { name: 'Git reference' })).toBeNull()
    // A repository chosen there opens its Drift view.
    await user.selectOptions(select('Repository'), 'billing-web')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Drift' })
    ).toBeTruthy()
    expect(select('Repository').value).toBe('billing-web')
    expect(document.querySelector('.breadcrumb')?.textContent).toBe(
      'billing-web/Drift'
    )
    // "All repositories" opens the Overview again.
    await user.selectOptions(select('Repository'), '')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Overview' })
    ).toBeTruthy()
  })

  it('states the report on the views that are not ready yet', async () => {
    const { user, container } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Overview' }))
    expect(note(container)).toMatch(
      /^billing-api at main, commit 4f1c2a9e: 0 decisions, 0 signals\./
    )
  })

  it('counts one decision and one signal in the singular', async () => {
    const report = makeReport(
      {},
      {
        decisions: [
          {
            number: 1,
            file: 'docs/adr/0001-base.md',
            title: 'Base',
            status: 'accepted',
            rawStatus: 'Accepted',
            date: null,
            revisedAt: null,
            lineCount: 3,
            feature: null,
            parent: null,
            amends: [],
            amendedBy: [],
            supersededBy: [],
            codeArea: null,
          },
        ],
        signals: [
          {
            type: 'decision-without-code',
            level: 'info',
            id: 'decision-without-code:0001',
            decision: 1,
          },
        ],
      }
    )
    const { user, container } = renderApp(memorySource({ one: report }))
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Overview' }))
    expect(note(container)).toMatch(/: 1 decision, 1 signal\./)
  })

  it('loads the report of the selected reference', async () => {
    const { user } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.selectOptions(select('Git reference'), 'api-develop')
    expect(await screen.findByText(/develop at commit 9a8b7c6d/)).toBeTruthy()
  })

  it('resets the reference when the repository changes', async () => {
    const { user } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.selectOptions(select('Git reference'), 'api-develop')
    await user.selectOptions(select('Repository'), 'billing-web')
    expect(select('Git reference').value).toBe('web-main')
    expect(await screen.findByText(/main at commit c0ffee12/)).toBeTruthy()
  })

  it('falls back to the first repository when the list changes', async () => {
    const { user, rerender } = renderApp()
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.selectOptions(select('Repository'), 'billing-web')
    await screen.findByText(/main at commit c0ffee12/)
    const apiOnly = Object.fromEntries(
      Object.entries(REPORTS).filter(([id]) => id !== 'web-main')
    )
    rerender(<App source={memorySource(apiOnly)} />)
    expect(await screen.findByText(/main at commit 4f1c2a9e/)).toBeTruthy()
    expect(select('Repository').value).toBe('billing-api')
  })

  it('explains how to write a report when there is none', async () => {
    const { container } = renderApp(memorySource({}))
    expect(await screen.findByText(/No drift report yet/)).toBeTruthy()
    expect(container.querySelector('.code-block')?.textContent).toBe(
      'compadr drift <repository> --out <folder>/<name>.json'
    )
    expect(select('Repository').disabled).toBe(true)
    expect(container.querySelector('.breadcrumb')?.textContent).toBe('Drift')
  })

  it('leaves out the local commands that the server does not offer', async () => {
    const { container } = render(
      <App
        source={memorySource({})}
        capabilities={{
          read: () =>
            Promise.resolve({
              version: 1,
              mode: 'portal',
              role: 'reader',
              actions: [],
              commands: ['anchor'],
              maxCost: {},
            }),
        }}
      />
    )
    expect(await screen.findByText(/No drift report yet/)).toBeTruthy()
    await vi.waitFor(() =>
      expect(container.querySelector('.code-block')).toBeNull()
    )
    expect(screen.queryByText(/COMPADR_REPORTS_DIR/)).toBeNull()
  })

  describe('the optional views that the server serves', () => {
    const served = (optionalViews?: string[]) => ({
      read: () =>
        Promise.resolve({
          version: 1 as const,
          mode: 'local' as const,
          role: null,
          actions: [],
          commands: [],
          maxCost: {},
          ...(optionalViews === undefined ? {} : { optionalViews }),
        }),
    })
    const documentsEntry = () =>
      within(screen.getByRole('navigation', { name: 'Main' })).queryByRole(
        'button',
        { name: 'Documents' }
      )

    it('shows Documents when the capabilities name no optional view', async () => {
      const read = vi.fn(served().read)
      render(<App source={memorySource(REPORTS)} capabilities={{ read }} />)
      await vi.waitFor(() => expect(documentsEntry()).not.toBeNull())
      expect(read).toHaveBeenCalled()
    })

    it('shows Documents when the capabilities name it', async () => {
      const read = vi.fn(served(['documents']).read)
      render(<App source={memorySource(REPORTS)} capabilities={{ read }} />)
      await vi.waitFor(() => expect(documentsEntry()).not.toBeNull())
      expect(read).toHaveBeenCalled()
    })

    it('holds Documents back until the capabilities answer', async () => {
      let answer: (value: Awaited<ReturnType<typeof read>>) => void = () => {}
      const read = served([]).read
      const capabilities = {
        read: () =>
          new Promise<Awaited<ReturnType<typeof read>>>(resolve => {
            answer = resolve
          }),
      }
      window.history.pushState({}, '', '/documents')
      try {
        render(
          <App source={memorySource(REPORTS)} capabilities={capabilities} />
        )
        expect(await screen.findByText('Loading the console…')).toBeTruthy()
        expect(documentsEntry()).toBeNull()
        expect(
          screen.queryByRole('heading', { level: 1, name: 'Page not found' })
        ).toBeNull()
        answer(await read())
        await screen.findByRole('heading', {
          level: 1,
          name: 'Page not found',
        })
        expect(documentsEntry()).toBeNull()
      } finally {
        window.history.pushState({}, '', '/')
      }
    })

    it('shows Documents at once without a source of capabilities', () => {
      render(<App source={memorySource(REPORTS)} />)
      expect(documentsEntry()).not.toBeNull()
    })

    it('leaves Documents out, and answers its address as a page it does not have, when the capabilities do not name it', async () => {
      window.history.pushState({}, '', '/documents')
      try {
        render(<App source={memorySource(REPORTS)} capabilities={served([])} />)
        await screen.findByRole('heading', {
          level: 1,
          name: 'Page not found',
        })
        expect(screen.getByRole('alert').textContent).toContain('/documents')
        expect(documentsEntry()).toBeNull()
      } finally {
        window.history.pushState({}, '', '/')
      }
    })
  })

  it('shows every local command when the server has no capabilities', async () => {
    const { container } = render(
      <App
        source={memorySource({})}
        capabilities={{ read: () => Promise.resolve(null) }}
      />
    )
    expect(await screen.findByText(/No drift report yet/)).toBeTruthy()
    expect(container.querySelector('.code-block')).not.toBeNull()
  })

  it('reports a list that cannot be loaded', async () => {
    renderApp({
      list: () => Promise.reject(new Error('/api/reports answered 500')),
      get: () => Promise.reject(new Error('unused')),
    })
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The list of reports cannot be loaded: /api/reports answered 500'
    )
  })

  it('reports a report that cannot be loaded', async () => {
    const source = memorySource(REPORTS)
    renderApp({ ...source, get: () => Promise.reject(new Error('bad schema')) })
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The report cannot be loaded: bad schema'
    )
  })
})

describe('decisions of a file', () => {
  it('opens the page of a decision from the Files view', async () => {
    const { user, container } = renderApp(
      memorySource({ cited: makeCitedReport() })
    )
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Files' }))
    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    await user.click(screen.getByRole('button', { name: /ADR-0027 Storage/ }))
    // The page of the decision owns the title, in place of the view's.
    expect(
      screen.getAllByRole('heading', { level: 1 }).map(h => h.textContent)
    ).toEqual(['ADR-0027 Storage'])
    expect(screen.getByRole('article', { name: 'ADR-0027' })).toBeTruthy()
    // The breadcrumb names the decision and leads back to the list.
    const crumb = container.querySelector('.breadcrumb')!
    expect(crumb.textContent).toBe('billing-api/Decisions/ADR-0027')
    expect(screen.queryByRole('button', { name: '← Decisions' })).toBeNull()
    await user.click(
      within(crumb as HTMLElement).getByRole('button', { name: 'Decisions' })
    )
    expect(screen.queryByRole('article')).toBeNull()
    expect(container.querySelector('.breadcrumb')?.textContent).toBe(
      'billing-api/Decisions'
    )
    await user.click(screen.getByRole('button', { name: /ADR-0027 Storage/ }))
    // Another view closes the decision: Decisions opens on its list.
    await user.click(screen.getByRole('button', { name: 'Drift' }))
    await user.click(screen.getByRole('button', { name: 'Decisions' }))
    expect(screen.queryByRole('article')).toBeNull()
  })
  it('asks the source for the recommendation on a proposed decision', async () => {
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 27 ? { ...d, status: 'proposed' } : d
      ),
    }
    const asked: [string, number][] = []
    const source: ReportSource = {
      ...memorySource({ cited: report }),
      recommendation: (id, decision) => {
        asked.push([id, decision])
        return Promise.resolve(null)
      },
    }
    const { user } = renderApp(source)
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Files' }))
    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    await user.click(screen.getByRole('button', { name: /ADR-0027 Storage/ }))
    expect(
      await screen.findByRole('region', { name: 'Recommended by a model' })
    ).toBeTruthy()
    expect(asked).toEqual([['cited', 27]])
  })
  it('shows the plain language on a decision once the server can ask for it', async () => {
    const plain: PlainSource = {
      available: () => Promise.resolve(true),
      cached: () => Promise.resolve(null),
      read: () => Promise.reject(new Error('not in this test')),
    }
    const user = userEvent.setup()
    render(
      <App source={memorySource({ cited: makeCitedReport() })} plain={plain} />
    )
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Files' }))
    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    await user.click(screen.getByRole('button', { name: /ADR-0027 Storage/ }))
    expect(
      await screen.findByRole('button', { name: 'Read in plain language' })
    ).toBeTruthy()
    cleanup()
    window.history.replaceState(null, '', '/')
    render(
      <App
        source={memorySource({ cited: makeCitedReport() })}
        plain={{ ...plain, available: () => Promise.resolve(false) }}
      />
    )
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Files' }))
    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    await user.click(screen.getByRole('button', { name: /ADR-0027 Storage/ }))
    await screen.findByRole('article', { name: 'ADR-0027' })
    expect(
      screen.queryByRole('region', { name: 'In plain language' })
    ).toBeNull()
    // A local console without the service says what the reading needs.
    expect(
      screen.getByText(/Reading a record in plain language needs an assist/)
    ).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Local and hosted' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Local and hosted' })
    ).toBeTruthy()
  })

  it('waits for the answer of the assist service before its mention', async () => {
    const user = userEvent.setup()
    let answer: (ready: boolean) => void = () => {}
    const plain: PlainSource = {
      available: () =>
        new Promise<boolean>(resolve => {
          answer = resolve
        }),
      cached: () => Promise.resolve(null),
      read: () => Promise.reject(new Error('not in this test')),
    }
    render(
      <App source={memorySource({ cited: makeCitedReport() })} plain={plain} />
    )
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Files' }))
    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    await user.click(screen.getByRole('button', { name: /ADR-0027 Storage/ }))
    await screen.findByRole('article', { name: 'ADR-0027' })
    expect(screen.queryByText(/needs an assist service/)).toBeNull()
    act(() => answer(true))
    expect(
      await screen.findByRole('button', { name: 'Read in plain language' })
    ).toBeTruthy()
    expect(screen.queryByText(/needs an assist service/)).toBeNull()
  })

  it('hides the mentions of the hosted portal when the server says so', async () => {
    const user = userEvent.setup()
    const read = () =>
      Promise.resolve({
        version: 1 as const,
        mode: 'local' as const,
        role: null,
        actions: [],
        commands: [],
        maxCost: {},
        hints: false as const,
      })
    render(
      <App
        source={memorySource({ cited: makeCitedReport() })}
        capabilities={{ read }}
      />
    )
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Files' }))
    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    await user.click(screen.getByRole('button', { name: /ADR-0027 Storage/ }))
    await screen.findByRole('article', { name: 'ADR-0027' })
    expect(screen.queryByText(/needs an assist service/)).toBeNull()
  })

  it('asks the source for the consolidation of a declared feature', async () => {
    const asked: [string, number][] = []
    const source: ReportSource = {
      ...memorySource({ billing: makeFeatureReport() }),
      consolidation: (id, decision) => {
        asked.push([id, decision])
        return Promise.resolve(null)
      },
    }
    const { user } = renderApp(source)
    await screen.findByText(/main at commit 4f1c2a9e/)
    await user.click(screen.getByRole('button', { name: 'Feature map' }))
    await user.click(screen.getByRole('button', { name: 'Billing' }))
    expect(await screen.findByText(/No consolidation yet/)).toBeTruthy()
    expect(asked).toEqual([['billing', 3]])
  })
})

describe('console of a portal', () => {
  const overview: PortalOverview = {
    repositories: [
      {
        reportId: 'web-main',
        name: 'billing-web',
        ref: 'main',
        commit: 'c0ffee1234567890abcdef1234567890abcdef12',
        generatedAt: '2026-11-02T10:00:00Z',
        decisions: { total: 1, inForce: 1, proposed: 0 },
        signals: { broken: 0, review: 0, order: 0 },
        zones: null,
        refreshedAt: null,
        refreshError: null,
      },
    ],
    problems: [],
    refreshIntervalSeconds: 0,
  }

  it('opens on the overview, and a repository opens its Drift view', async () => {
    const user = userEvent.setup()
    const portal: PortalSource = fakePortal({
      overview: () => Promise.resolve(overview),
      queue: () => Promise.resolve({ rows: [] }),
    })
    render(<App source={memorySource(REPORTS)} portal={portal} />)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Overview' })
    ).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'billing-web' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Drift' })
    ).toBeTruthy()
    expect(select('Repository').value).toBe('billing-web')
  })

  it('waits for the server, then shows the overview of the local reports', async () => {
    window.history.replaceState(null, '', '/overview')
    let answer: (value: null) => void = () => {}
    const portal: PortalSource = fakePortal({
      overview: () => new Promise(resolve => (answer = resolve)),
    })
    render(<App source={memorySource(REPORTS)} portal={portal} />)
    expect(await screen.findByText('Loading the overview…')).toBeTruthy()
    answer(null)
    // The local reports hold no record: the band of the Overview says so.
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: 'Compadr shows where the code departs from its decisions',
      })
    ).toBeTruthy()
    expect(screen.queryByText(/available in a later version/)).toBeNull()
  })

  it('opens on the overview of the reports when the server is not a portal', async () => {
    const portal: PortalSource = fakePortal({
      overview: () => Promise.resolve(null),
      queue: () => Promise.resolve({ rows: [] }),
    })
    render(<App source={memorySource(REPORTS)} portal={portal} />)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Overview' })
    ).toBeTruthy()
  })
})

describe('person signed in to a portal', () => {
  it('names the person and signs out', async () => {
    const user = userEvent.setup()
    const signOut = vi.fn(() => Promise.reject(new Error('down')))
    render(
      <App
        source={memorySource(REPORTS)}
        portal={fakePortal({
          me: () =>
            Promise.resolve({
              login: 'ann',
              name: 'Ann',
              role: 'editor',
              signsIn: true,
            }),
          signOut,
        })}
      />
    )
    expect(await screen.findByText('Ann')).toBeTruthy()
    // The sidebar keeps the sign-out in the Account view, behind the card.
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /^Ann/ }))
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(signOut).toHaveBeenCalled()
    expect(await screen.findByText('down')).toBeTruthy()
  })

  it('reads the credits again once a request to the assist service ends', async () => {
    const user = userEvent.setup()
    let current = {
      month: '2026-12',
      included: 50,
      cap: 150,
      capSet: false,
      used: 12,
      byKind: {},
      byRepository: {},
      packBalance: 100,
    }
    const suggestion: PlainSuggestion = {
      kind: 'plain',
      schemaVersion: 1,
      status: 'suggested',
      provenance: {
        model: 'compadr-assist-1',
        promptVersion: 'plain-2',
        inputHash: 'd'.repeat(64),
        createdAt: '2026-12-08T10:00:00Z',
      },
      summary: 'Storage goes to one place.',
    }
    const plain: PlainSource = {
      available: () => Promise.resolve(true),
      cached: () => Promise.resolve(null),
      read: () => {
        current = { ...current, used: current.used + 2 }
        return Promise.resolve(suggestion)
      },
    }
    render(
      <App
        source={memorySource({ cited: makeCitedReport() })}
        plain={plain}
        portal={fakePortal({
          me: () =>
            Promise.resolve({
              login: 'boss',
              name: 'Boss',
              role: 'admin',
              signsIn: true,
            }),
          usage: () => Promise.resolve(current),
        })}
      />
    )
    expect(await screen.findByText('12 of 150')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Decisions' }))
    await user.click(await screen.findByRole('button', { name: /Storage/ }))
    await user.click(
      await screen.findByRole('button', { name: 'Read in plain language' })
    )
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Read in plain language',
      })
    )
    expect(await screen.findByText('Storage goes to one place.')).toBeTruthy()
    expect(await screen.findByText('14 of 150')).toBeTruthy()
  })

  it('counts the sidebar credits against the cap that an administrator sets', async () => {
    const user = userEvent.setup()
    let current = {
      month: '2026-12',
      included: 50,
      cap: 150,
      capSet: false,
      used: 12,
      byKind: {},
      byRepository: {},
      packBalance: 100,
    }
    render(
      <App
        source={memorySource(REPORTS)}
        portal={fakePortal({
          me: () =>
            Promise.resolve({
              login: 'boss',
              name: 'Boss',
              role: 'admin',
              signsIn: true,
            }),
          usage: () => Promise.resolve(current),
          setUsageCap: cap => {
            current = { ...current, cap: cap ?? 150, capSet: cap !== null }
            return Promise.resolve(current)
          },
        })}
      />
    )
    expect(await screen.findByText('12 of 150')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'AI credits' }))
    const field = await screen.findByLabelText('Cap of the month')
    await user.clear(field)
    await user.type(field, '20')
    await user.click(screen.getByRole('button', { name: 'Set the cap' }))
    expect(await screen.findByText('12 of 20')).toBeTruthy()
    expect(screen.queryByText('12 of 150')).toBeNull()
  })

  it('shows the plan and the credits, and opens the Account view', async () => {
    const user = userEvent.setup()
    render(
      <App
        source={memorySource(REPORTS)}
        portal={fakePortal({
          me: () =>
            Promise.resolve({
              login: 'boss',
              name: 'Boss',
              role: 'admin',
              signsIn: true,
            }),
          account: () =>
            Promise.resolve({
              plan: 'Pro',
              endsAt: null,
              renewsAt: '2027-01-04T00:00:00Z',
              links: [{ label: 'Billing', href: '/billing' }],
            }),
          usage: () =>
            Promise.resolve({
              month: '2026-12',
              included: 100,
              cap: 100,
              capSet: false,
              used: 12,
              byKind: {},
              byRepository: {},
            }),
        })}
      />
    )
    expect(await screen.findByText('Renews Jan 4, 2027')).toBeTruthy()
    expect(await screen.findByText('12 of 100')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Billing' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /^Boss/ }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Account' })
    ).toBeTruthy()
    expect(
      await screen.findByText(/The license includes 100 credits each month/)
    ).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Billing' }).getAttribute('href')
    ).toBe('/billing')
  })

  it('keeps the credits when the plan of the server has no links', async () => {
    render(
      <App
        source={memorySource(REPORTS)}
        portal={fakePortal({
          me: () =>
            Promise.resolve({
              login: 'boss',
              name: 'Boss',
              role: 'admin',
              signsIn: true,
            }),
          account: () => Promise.resolve({ plan: 'Pro' } as never),
          usage: () =>
            Promise.resolve({
              month: '2026-12',
              included: 100,
              cap: 100,
              capSet: false,
              used: 12,
              byKind: {},
              byRepository: {},
            }),
        })}
      />
    )
    expect(await screen.findByText('Pro')).toBeTruthy()
    expect(await screen.findByText('12 of 100')).toBeTruthy()
  })

  it('asks no credits for a person who is not an administrator', async () => {
    const usage = vi.fn(() => Promise.resolve(null))
    render(
      <App
        source={memorySource(REPORTS)}
        portal={fakePortal({
          me: () =>
            Promise.resolve({
              login: 'ann',
              name: 'Ann',
              role: 'editor',
              signsIn: true,
            }),
          usage,
        })}
      />
    )
    expect(await screen.findByText('Editor')).toBeTruthy()
    expect(usage).not.toHaveBeenCalled()
  })

  it('offers no sign-out to the operator', async () => {
    render(
      <App
        source={memorySource(REPORTS)}
        portal={fakePortal({
          me: () =>
            Promise.resolve({
              login: 'operator',
              name: 'Operator',
              role: 'admin',
              signsIn: false,
            }),
        })}
      />
    )
    await screen.findByRole('heading', { level: 1, name: 'Overview' })
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  })
})

describe('a link to a view', () => {
  it('opens the view that ?view= names', async () => {
    window.history.pushState({}, '', '/?view=integrations')
    try {
      const entries = window.history.length
      render(<App source={memorySource(REPORTS)} />)
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Integrations' })
      ).toBeTruthy()
      // The address takes its own form without a new entry.
      expect(window.location.pathname).toBe('/integrations')
      expect(window.location.search).toBe('')
      expect(window.history.length).toBe(entries)
    } finally {
      window.history.pushState({}, '', '/')
    }
  })

  it('says that the first computation of a repository can take minutes', () => {
    const pending: ReportSource = {
      list: () => new Promise(() => {}),
      get: () => new Promise(() => {}),
    }
    render(<App source={pending} />)
    expect(screen.getByRole('status').textContent).toBe(
      'Loading the reports… The first computation of a repository can take a few minutes.'
    )
  })

  it('gives each chosen view its path', async () => {
    window.history.pushState({}, '', '/')
    try {
      render(<App source={memorySource(REPORTS)} />)
      await screen.findByRole('heading', { level: 1, name: 'Drift' })
      await userEvent.click(screen.getByRole('button', { name: 'Decisions' }))
      expect(window.location.pathname).toBe('/decisions')
      await userEvent.click(screen.getByRole('button', { name: 'Files' }))
      expect(window.location.pathname).toBe('/files')
    } finally {
      window.history.pushState({}, '', '/')
    }
  })

  it('returns to the previous view with the back button', async () => {
    window.history.pushState({}, '', '/')
    try {
      render(<App source={memorySource(REPORTS)} />)
      await screen.findByRole('heading', { level: 1, name: 'Drift' })
      await userEvent.click(screen.getByRole('button', { name: 'Decisions' }))
      await userEvent.click(screen.getByRole('button', { name: 'Coverage' }))
      await screen.findByRole('heading', { level: 1, name: 'Coverage' })
      window.history.back()
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Decisions' })
      ).toBeTruthy()
      expect(window.location.pathname).toBe('/decisions')
      window.history.back()
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Drift' })
      ).toBeTruthy()
      expect(window.location.pathname).toBe('/')
    } finally {
      window.history.pushState({}, '', '/')
    }
  })

  it('shows a page of its own for an address that names no view', async () => {
    window.history.pushState({}, '', '/no-such-page?repository=billing-api')
    try {
      render(<App source={memorySource(REPORTS)} />)
      await screen.findByRole('heading', { level: 1, name: 'Page not found' })
      expect(screen.getByRole('alert').textContent).toContain('/no-such-page')
      expect(window.location.pathname).toBe('/no-such-page')
      await userEvent.click(screen.getByRole('button', { name: 'Open Drift' }))
      await screen.findByRole('heading', { level: 1, name: 'Drift' })
      expect(window.location.pathname).toBe('/drift')
    } finally {
      window.history.pushState({}, '', '/')
    }
  })

  it('reads a former name of a view and writes the address of the view', async () => {
    window.history.pushState({}, '', '/ai-credits')
    try {
      render(<App source={memorySource(REPORTS)} />)
      await screen.findByRole('heading', { level: 1, name: 'AI credits' })
      expect(window.location.pathname).toBe('/usage')
    } finally {
      window.history.pushState({}, '', '/')
    }
  })

  it('opens the report and the decision that the address names', async () => {
    window.history.pushState(
      {},
      '',
      '/decisions?repository=billing-api&report=api-develop'
    )
    try {
      render(<App source={memorySource(REPORTS)} />)
      await screen.findByRole('heading', { level: 1, name: 'Decisions' })
      const ref = await screen.findByRole('combobox', {
        name: 'Git reference',
      })
      expect((ref as HTMLSelectElement).value).toBe('api-develop')
    } finally {
      window.history.pushState({}, '', '/')
    }
  })
})

describe('the page of a feature', () => {
  it('opens a feature at its address, and the breadcrumb leads back to the map', async () => {
    window.history.replaceState(null, '', '/features/billing')
    const { user, container } = renderApp(
      memorySource({ features: makeFeatureReport() })
    )
    expect(
      (await screen.findByRole('article', { name: 'Billing' })).tagName
    ).toBe('ARTICLE')
    // The page of the feature owns the title, in place of the view's.
    expect(
      screen.getAllByRole('heading', { level: 1 }).map(h => h.textContent)
    ).toEqual(['Billing'])
    const crumb = container.querySelector('.breadcrumb')!
    expect(crumb.textContent).toBe('billing-api/Feature map/Billing')
    await user.click(
      within(crumb as HTMLElement).getByRole('button', { name: 'Feature map' })
    )
    expect(screen.queryByRole('article')).toBeNull()
    expect(window.location.pathname).toBe('/feature-map')
    await user.click(screen.getByRole('button', { name: 'Billing' }))
    expect(window.location.pathname).toBe('/features/billing')
    // The back button of the browser returns to the map.
    window.history.back()
    expect(await screen.findByRole('button', { name: 'Billing' })).toBeTruthy()
  })
})
