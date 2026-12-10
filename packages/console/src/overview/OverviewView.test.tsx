import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DriftReport, NextStepList } from '@compadr/format'
import type { PortalOverview, PortalSource, QueueRow } from '../portal.ts'
import {
  DraftContext,
  type DraftContextValue,
} from '../drafts/draft-context.tsx'
import type { DraftState } from '../drafts.ts'
import { OverviewView, proposedCaption } from './OverviewView.tsx'
import { fakePortal } from '../testing/portal.ts'

afterEach(cleanup)

const OVERVIEW: PortalOverview = {
  repositories: [
    {
      reportId: 'api',
      name: 'billing-api',
      ref: 'main',
      commit: '4f1c2a9e0000000000000000000000000000000',
      generatedAt: '2026-11-02T10:00:00Z',
      decisions: { total: 12, inForce: 10, proposed: 2 },
      signals: { broken: 3, review: 1, order: 5 },
      zones: { total: 8, covered: 5 },
      refreshedAt: '2026-11-02T10:05:00Z',
      refreshError: null,
    },
    {
      reportId: 'web',
      name: 'billing-web',
      ref: 'develop',
      commit: 'c0ffee1200000000000000000000000000000000',
      generatedAt: '2026-11-01T09:00:00Z',
      decisions: { total: 4, inForce: 4, proposed: 0 },
      signals: { broken: 0, review: 0, order: 1 },
      zones: null,
      refreshedAt: null,
      refreshError: 'git failed',
    },
  ],
  problems: [{ reportId: 'docs', message: 'no report' }],
  refreshIntervalSeconds: 300,
}

const row = (over: Partial<QueueRow>): QueueRow => ({
  reportId: 'api',
  repository: 'billing-api',
  signalId: 's',
  level: 'broken',
  title: 'Cited path no longer exists',
  target: 'src/gone.ts',
  note: null,
  decision: 7,
  decisionTitle: 'Pool',
  area: null,
  citedAt: null,
  ...over,
})

const QUEUE: QueueRow[] = [
  row({ signalId: 'a' }),
  row({
    signalId: 'b',
    reportId: 'web',
    repository: 'billing-web',
    level: 'order',
    title: 'Linked files changed since their citation',
    target: 'app/page.tsx',
    decision: 2,
    citedAt: '2026-01-05T00:00:00Z',
  }),
]

function stepList(name: string, steps: NextStepList['steps']): NextStepList {
  return {
    schemaVersion: 1,
    repository: {
      name,
      ref: 'main',
      commit: '4f1c2a9e0000000000000000000000000000000',
      decisionsDir: 'docs/adr',
    },
    steps,
  }
}

const STEPS: Record<string, NextStepList> = {
  api: stepList('billing-api', [
    {
      kind: 'fix-broken',
      target: { kind: 'repository' },
      method: 'automatic',
      verification: 'no-broken-signal',
      data: { broken: 3 },
    },
    {
      kind: 'accept-proposed',
      target: { kind: 'decision', number: 11 },
      method: 'automatic',
      verification: 'no-proposed-decision',
      data: { proposed: 2 },
    },
  ]),
  web: stepList('billing-web', []),
}

function renderView(
  portal: PortalSource = fakePortal({
    overview: () => Promise.resolve(OVERVIEW),
    queue: () => Promise.resolve({ rows: QUEUE }),
  }),
  overview: PortalOverview = OVERVIEW,
  loadSteps: (reportId: string) => Promise<NextStepList | null> = id =>
    Promise.resolve(STEPS[id] ?? null),
  onOpenStep?: (reportId: string, action: unknown) => void
) {
  const onOpenRepository = vi.fn()
  const onOpenDecision = vi.fn()
  render(
    <OverviewView
      overview={overview}
      portal={portal}
      onOpenRepository={onOpenRepository}
      onOpenDecision={onOpenDecision}
      onOpenStep={onOpenStep}
      loadSteps={loadSteps}
    />
  )
  return { user: userEvent.setup(), onOpenRepository, onOpenDecision }
}

describe('OverviewView', () => {
  it('gives each repository a card with its counts and its dates', () => {
    renderView()
    expect(
      screen.getByText(
        'The portal checks each reference every 5 minutes, and computes a new report when its commit changed.'
      )
    ).toBeTruthy()
    const card = screen.getByRole('region', { name: 'billing-api' })
    expect(within(card).getByText('main · 4f1c2a9e')).toBeTruthy()
    expect(card.textContent).toContain(
      '3 broken · 1 to review · 5 review order'
    )
    expect(card.textContent).toContain('10decisions in force')
    expect(card.textContent).toContain('2proposed')
    expect(card.textContent).toContain('5 of 8zones covered')
    // The last check comes first, then the date of the report it kept.
    expect(card.textContent).toContain(
      'Checked Nov 2, 2026, 10:05 UTC · report of Nov 2, 2026'
    )
    const web = screen.getByRole('region', { name: 'billing-web' })
    // Before its first scheduled check, a repository shows its report.
    expect(web.textContent).toContain('Report of Nov 1, 2026, 09:00 UTC')
    expect(within(web).getByRole('alert').textContent).toBe(
      'Last computation failed: git failed'
    )
  })

  it('names no repository left aside when the portal sends none', () => {
    renderView()
    expect(screen.queryByText(/The service does not serve/)).toBeNull()
  })

  it('lists the repositories that a quota leaves aside, with their reasons', () => {
    renderView(undefined, {
      ...OVERVIEW,
      unserved: [
        { github: 'acme/eleventh', reason: 'repositories', quota: 10 },
        {
          github: 'acme/huge',
          reason: 'size',
          quota: 1_000_000,
          kilobytes: 2_345_678,
        },
        { github: 'acme/hidden', reason: 'unknown-size', quota: 1_000_000 },
      ],
    })
    const note = screen
      .getByText(/The service does not serve 3 repositories/)
      .closest<HTMLElement>('[role="status"]')!
    expect(note.textContent).toContain(
      'The service does not serve 3 repositories of the installation:'
    )
    const items = within(note).getAllByRole('listitem')
    expect(items.map(item => item.textContent)).toEqual([
      'acme/eleventh: The service serves at most 10 repositories per portal, and this portal has reached that number. Remove another repository from the installation of the GitHub App. The service then serves the waiting repositories in alphabetical order.',
      'acme/huge: The repository holds 2,345,678 kB, above the limit of 1,000,000 kB per repository. Remove the repository from the installation of the GitHub App, or ask the Compadr team to raise the limit.',
      'acme/hidden: GitHub did not give the size of the repository, which the service checks against the limit of 1,000,000 kB per repository. The service asks GitHub again at the next change of the installation, for example when you add or remove a repository.',
    ])
  })

  it('opens the Drift view of a repository from its card', async () => {
    const { user, onOpenRepository } = renderView()
    await user.click(screen.getByRole('button', { name: 'billing-web' }))
    expect(onOpenRepository).toHaveBeenCalledWith('web')
  })

  it('gives each repository its next step on its card', async () => {
    const { user, onOpenRepository } = renderView()
    const card = screen.getByRole('region', { name: 'billing-api' })
    expect(
      await within(card).findByText(
        'Next: 3 broken signals mark decisions that no longer match the code.'
      )
    ).toBeTruthy()
    const link = within(card).getByRole('button', { name: 'Open Drift' })
    // The step of a card is a link: the banner of the steps holds the only
    // primary button.
    expect(link.className).toBe('repository-next-link')
    await user.click(link)
    expect(onOpenRepository).toHaveBeenCalledWith('api')
  })

  it('names no repository in the steps of a single repository', async () => {
    renderView(undefined, {
      ...OVERVIEW,
      repositories: OVERVIEW.repositories.slice(0, 1),
      problems: [],
    })
    const banner = await screen.findByRole('region', {
      name: /^Broken: 3 broken signals/,
    })
    expect(banner.querySelector('.ui-banner-kicker')?.textContent).toBe(
      'Next step'
    )
    expect(
      within(banner).getByRole('button', { name: 'Open Drift' })
    ).toBeTruthy()
    const more = screen.getByText('1 other step').closest('details')!
    expect(more.querySelector('h3')).toBeNull()
    expect(more.textContent).not.toContain('billing-api')
  })
})

describe('OverviewView drift by decision', () => {
  const drift = () => screen.getByRole('region', { name: 'Drift by decision' })
  const QUEUE_BY_DECISION: QueueRow[] = [
    row({
      signalId: 'a',
      target: 'src/gone.ts',
      citedAt: '2026-03-01T00:00:00Z',
    }),
    row({
      signalId: 'b',
      target: 'src/old.ts',
      citedAt: '2026-01-10T00:00:00Z',
    }),
    row({
      signalId: 'c',
      decision: 3,
      decisionTitle: 'Mail',
      title: 'Cited line is beyond the end of the file',
      target: 'src/mail.ts:40',
    }),
    ...QUEUE.slice(1),
  ]
  const renderDrift = () =>
    renderView(
      fakePortal({
        overview: () => Promise.resolve(OVERVIEW),
        queue: () => Promise.resolve({ rows: QUEUE_BY_DECISION }),
      })
    )
  const lines = () =>
    within(drift())
      .getAllByRole('button', { expanded: false })
      .map(button => button.textContent)

  it('replaces the drift of a repository without a record by its cited numbers', async () => {
    const empty: PortalOverview = {
      ...OVERVIEW,
      repositories: [
        {
          ...OVERVIEW.repositories[0]!,
          decisions: { total: 0, inForce: 0, proposed: 0 },
        },
      ],
      problems: [],
    }
    renderView(
      fakePortal({
        overview: () => Promise.resolve(empty),
        queue: () =>
          Promise.resolve({
            rows: [
              row({
                title: 'Code cites an unknown decision',
                decision: 5,
                decisionTitle: null,
                target: 'src/a.ts:4',
              }),
            ],
          }),
      }),
      empty
    )
    const card = await screen.findByRole('region', {
      name: /^Decision numbers cited without a record/,
    })
    expect(within(card).getByRole('listitem').textContent).toBe(
      'ADR-0005 in 1 code file1 citation'
    )
    expect(
      screen.queryByRole('region', { name: 'Drift by decision' })
    ).toBeNull()
  })

  it('gives one line per decision, the most signals first, with the oldest citation', async () => {
    renderDrift()
    await screen.findByRole('region', { name: 'Drift by decision' })
    expect(lines()).toEqual(['▸ ADR-0007 Pool', '▸ ADR-0003 Mail'])
    const first = within(drift()).getAllByRole('row')[1]!
    expect(first.textContent).toContain('billing-api2Jan 10, 2026')
    expect(within(drift()).getByText('What the levels mean')).toBeTruthy()
  })

  it('opens a line on the signals of its decision, by kind', async () => {
    const { user } = renderDrift()
    await screen.findByRole('region', { name: 'Drift by decision' })
    await user.click(
      within(drift()).getByRole('button', { name: 'ADR-0007 Pool' })
    )
    expect(
      within(drift())
        .getByRole('button', { name: 'ADR-0007 Pool' })
        .getAttribute('aria-expanded')
    ).toBe('true')
    expect(within(drift()).getByText('src/gone.ts')).toBeTruthy()
    expect(within(drift()).getByText('src/old.ts')).toBeTruthy()
    expect(within(drift()).queryByText('src/mail.ts:40')).toBeNull()
  })

  it('filters by level, by repository and by search', async () => {
    const { user } = renderDrift()
    await screen.findByRole('region', { name: 'Drift by decision' })
    await user.click(within(drift()).getByRole('button', { name: 'All 4' }))
    expect(lines()).toEqual([
      '▸ ADR-0007 Pool',
      '▸ ADR-0003 Mail',
      '▸ ADR-0002 Pool',
    ])
    await user.selectOptions(
      within(drift()).getByRole('combobox', { name: 'Repository' }),
      'web'
    )
    expect(lines()).toEqual(['▸ ADR-0002 Pool'])
    expect(
      within(drift()).getByRole('button', { name: 'Broken 0' })
    ).toBeTruthy()
    await user.selectOptions(
      within(drift()).getByRole('combobox', { name: 'Repository' }),
      ''
    )
    await user.type(
      within(drift()).getByRole('searchbox', {
        name: 'Search a decision or a path',
      }),
      'mail.ts'
    )
    expect(lines()).toEqual(['▸ ADR-0003 Mail'])
  })

  it('labels a dated record with the label that the queue gives', async () => {
    const { user, onOpenDecision } = renderView(
      fakePortal({
        overview: () => Promise.resolve(OVERVIEW),
        queue: () =>
          Promise.resolve({
            rows: [
              row({ decision: 3, decisionLabel: '2020-10-16 use-log4brains' }),
            ],
          }),
      })
    )
    await user.click(
      await screen.findByRole('button', {
        name: 'Open the decision 2020-10-16 use-log4brains',
      })
    )
    expect(onOpenDecision).toHaveBeenCalledWith('api', 3)
  })

  it('opens the decision of a line', async () => {
    const { user, onOpenDecision } = renderDrift()
    await user.click(
      await screen.findByRole('button', { name: 'Open the decision ADR-0007' })
    )
    expect(onOpenDecision).toHaveBeenCalledWith('api', 7)
  })

  it('says that the first computation of the drift can take a few minutes', () => {
    renderView(
      fakePortal({
        overview: () => Promise.resolve(OVERVIEW),
        queue: () => new Promise(() => {}),
      })
    )
    expect(
      screen.getByText(
        'Loading the drift… The first computation of a repository can take a few minutes.'
      )
    ).toBeTruthy()
  })

  it('says when the drift cannot be loaded', async () => {
    renderView(
      fakePortal({
        overview: () => Promise.resolve(OVERVIEW),
        queue: () => Promise.reject(new Error('down')),
      })
    )
    expect(
      await screen.findByText('The drift cannot be loaded: down')
    ).toBeTruthy()
  })
})

describe('OverviewView reload', () => {
  it('loads the drift again with a new overview', async () => {
    const queue = vi.fn(() => Promise.resolve({ rows: QUEUE }))
    const portal: PortalSource = fakePortal({
      overview: () => Promise.resolve(OVERVIEW),
      queue,
    })
    const props = {
      portal,
      onOpenRepository: () => {},
      onOpenDecision: () => {},
    }
    const { rerender } = render(<OverviewView overview={OVERVIEW} {...props} />)
    await screen.findByRole('region', { name: 'Drift by decision' })
    rerender(<OverviewView overview={{ ...OVERVIEW }} {...props} />)
    await vi.waitFor(() => expect(queue).toHaveBeenCalledTimes(2))
  })
})

describe('OverviewView next steps', () => {
  const section = () => screen.getByRole('region', { name: /^Next steps/ })
  const items = () =>
    within(section())
      .getAllByRole('listitem')
      .map(item => item.textContent)

  it('gives the most useful step a banner, and folds the others by repository', async () => {
    renderView()
    const banner = await screen.findByRole('region', {
      name: /^Broken: 3 broken signals/,
    })
    expect(banner.querySelector('.ui-banner-kicker')?.textContent).toBe(
      'Next step\u00a0· billing-api'
    )
    // The state of the step, which the edge of the banner shows, is part of
    // its title for a screen reader.
    expect(within(banner).getByRole('heading', { level: 2 }).textContent).toBe(
      'Broken: 3 broken signals mark decisions that no longer match the code.'
    )
    // The first action is the only primary button of the steps.
    expect(
      within(banner).getByRole('button', { name: 'Open Drift of billing-api' })
        .className
    ).toContain('ui-button-primary')
    expect(section().querySelectorAll('.ui-button-primary').length).toBe(1)
    await within(section()).findByText(/No broken signal/)
    // A report that cannot be read stays in sight: it hides the steps of its
    // repository.
    expect(items()).toEqual([
      '✗ Failed The report cannot be read, so Compadr cannot give its steps: no reportdocs',
      'Proposed 2 proposed decisions wait for acceptance.ADR-0011AutomaticOpen ADR-0011',
      '✓ In sync No broken signal and no signal to review.',
    ])
    const more = within(section())
      .getByText('2 other steps')
      .closest('details')!
    expect(more.open).toBe(false)
    expect(
      within(more)
        .getAllByRole('heading', { level: 3, hidden: true })
        .map(h => h.textContent)
    ).toEqual(['billing-api', 'billing-web'])
  })

  it('opens the decision or the view that a step names', async () => {
    const { user, onOpenDecision, onOpenRepository } = renderView()
    await screen.findByRole('region', { name: /^Broken: 3 broken signals/ })
    await user.click(within(section()).getByText('2 other steps'))
    await user.click(
      within(section()).getByRole('button', {
        name: 'Open ADR-0011 of billing-api',
      })
    )
    expect(onOpenDecision).toHaveBeenCalledWith('api', 11)
    await user.click(
      within(section()).getByRole('button', {
        name: 'Open Drift of billing-api',
      })
    )
    expect(onOpenRepository).toHaveBeenCalledWith('api')
  })

  it('gives the view and its tab to the console when it opens any view', async () => {
    const onOpenStep = vi.fn()
    const { user } = renderView(undefined, undefined, undefined, onOpenStep)
    await screen.findByRole('region', { name: /^Broken: 3 broken signals/ })
    await user.click(
      within(section()).getByRole('button', {
        name: 'Open Drift of billing-api',
      })
    )
    expect(onOpenStep).toHaveBeenCalledWith('api', {
      view: 'drift',
      label: 'Open Drift',
      level: 'broken',
    })
  })

  it('shows a report in computation alone, as a status', async () => {
    renderView(undefined, undefined, id =>
      Promise.resolve(
        id === 'api'
          ? stepList('billing-api', [
              {
                kind: 'report-pending',
                target: { kind: 'repository' },
                method: 'automatic',
                verification: 'report-ready',
                data: {},
              },
              ...STEPS.api!.steps,
            ])
          : STEPS[id]!
      )
    )
    const pending = await within(section()).findByText(
      /Compadr is computing the report/
    )
    const status = pending.closest('[role="status"]')!
    // The live region sits inside a list item of the list of steps.
    expect(status.parentElement?.tagName).toBe('LI')
    expect(status.textContent).toBe(
      'Computing Compadr is computing the report. The steps appear once the report is ready.billing-api'
    )
    expect(within(section()).queryByText(/broken signals/)).toBeNull()
  })

  it('says when the steps cannot be loaded, or when the server gives none', async () => {
    renderView(undefined, undefined, id =>
      id === 'api' ? Promise.reject(new Error('down')) : Promise.resolve(null)
    )
    expect((await within(section()).findByRole('alert')).textContent).toBe(
      '✗ Failed The steps cannot be loaded: downbilling-api'
    )
    expect(
      await within(section()).findByText(
        'The server does not give the steps of this repository.'
      )
    ).toBeTruthy()
  })

  it('reads the steps that the overview carries, without asking the route', async () => {
    const loadSteps = vi.fn(() => Promise.resolve(null))
    renderView(
      undefined,
      {
        ...OVERVIEW,
        repositories: [
          {
            ...OVERVIEW.repositories[0]!,
            steps: [
              {
                kind: 'repository-unserved',
                target: { kind: 'repository' },
                method: 'automatic',
                verification: 'repository-served',
                data: { reason: 'size', message: 'Ask an administrator.' },
              },
            ],
          },
          OVERVIEW.repositories[1]!,
        ],
      },
      loadSteps
    )
    const unserved = (
      await within(section()).findByText(/does not read this repository/)
    ).closest('[role="status"]')!
    expect(unserved.textContent).toBe(
      'Not read The server does not read this repository, so Compadr gives no step for it.billing-apiAsk an administrator.'
    )
    expect(loadSteps).toHaveBeenCalledTimes(1)
    expect(loadSteps).toHaveBeenCalledWith('web')
  })
})

describe('OverviewView repository bar', () => {
  it('shows the decisions by state when the server gives them, else the signals', () => {
    renderView(undefined, {
      ...OVERVIEW,
      repositories: [
        {
          ...OVERVIEW.repositories[0]!,
          decisionStates: { broken: 2, review: 1, order: 3, inSync: 6 },
        },
        OVERVIEW.repositories[1]!,
      ],
    })
    const api = screen.getByRole('region', { name: 'billing-api' })
    expect(api.textContent).toContain(
      'Decisions: 2 broken\u00a0· 1 to review\u00a0· 3 review order\u00a0· 6 in sync'
    )
    expect(api.querySelector('.link-bar-in-sync')).toBeTruthy()
    const web = screen.getByRole('region', { name: 'billing-web' })
    expect(web.textContent).toContain(
      'Signals: 0 broken\u00a0· 0 to review\u00a0· 1 review order'
    )
    expect(web.querySelector('.link-bar-in-sync')).toBeNull()
  })
})

describe('OverviewView decisions in force', () => {
  it('counts the accepted decisions when the server gives them', () => {
    renderView(undefined, {
      ...OVERVIEW,
      repositories: [
        {
          ...OVERVIEW.repositories[0]!,
          decisions: { total: 12, inForce: 10, proposed: 2, accepted: 8 },
        },
      ],
    })
    const card = screen.getByRole('region', { name: 'billing-api' })
    expect(card.textContent).toContain('8decisions in force')
  })
})

describe('OverviewView first record', () => {
  const EMPTY = stepList('billing-api', [
    {
      kind: 'write-first-decision',
      target: { kind: 'repository' },
      method: 'automatic',
      verification: 'has-decision',
      data: { decisionsDir: 'docs/adr' },
    },
  ])

  function renderWithDrafts(
    drafts: Partial<DraftContextValue> | null,
    steps: NextStepList = EMPTY
  ) {
    const view = (
      <OverviewView
        overview={{ ...OVERVIEW, repositories: [OVERVIEW.repositories[0]!] }}
        portal={fakePortal({ queue: () => Promise.resolve({ rows: [] }) })}
        onOpenRepository={() => {}}
        onOpenDecision={() => {}}
        loadSteps={() => Promise.resolve(steps)}
      />
    )
    render(
      drafts === null ? (
        view
      ) : (
        <DraftContext.Provider
          value={{
            draft: null,
            check: vi.fn(),
            anchor: vi.fn(),
            accept: vi.fn(),
            validateRules: vi.fn(),
            feature: vi.fn(),
            init: vi.fn(),
            actions: new Set(),
            showReport: vi.fn(),
            selectDraft: vi.fn(),
            ...drafts,
          }}
        >
          {view}
        </DraftContext.Provider>
      )
    )
    return userEvent.setup()
  }

  it('gives the card the step of the banner, with the documents folded into it', async () => {
    const steps = stepList('billing-api', [
      {
        kind: 'candidate-documents',
        target: { kind: 'repository' },
        method: 'automatic',
        verification: 'has-decision',
        data: { probableDecisions: 3, drafts: 0, citations: 4, citingFiles: 2 },
      },
      ...EMPTY.steps,
    ])
    renderWithDrafts({ actions: new Set(['init'] as const) }, steps)
    expect(
      await screen.findByRole('button', { name: 'See the 3 documents' })
    ).toBeTruthy()
    const card = screen.getByRole('region', { name: 'billing-api' })
    expect(card.querySelector('.repository-next')?.textContent).toBe(
      'Next: This repository has no decision record in docs/adr. Write a first record in this folder, or create one from a template.See how to start'
    )
    expect(screen.queryByRole('button', { name: 'Open Documents' })).toBeNull()
  })

  it('offers the template when the server accepts the action, for the repository of the step', async () => {
    const init = vi.fn(() => Promise.resolve({} as DraftState))
    const user = renderWithDrafts({ init, actions: new Set(['init'] as const) })
    await user.click(
      // The failure of the report docs is listed too: the page shows the
      // steps of several repositories, and the button names its own.
      await screen.findByRole('button', {
        name: 'Write the first record of billing-api',
      })
    )
    expect(init).toHaveBeenCalledWith('api', { kind: 'template' })
  })

  it('counts on the card the proposed decisions that the draft accepts', async () => {
    const proposed = stepList('billing-api', [
      {
        kind: 'accept-proposed',
        target: { kind: 'repository' },
        method: 'automatic',
        verification: 'no-proposed-decision',
        data: { proposed: 2, proposedDecisions: '35,43' },
      },
    ])
    const accepted = {
      decisions: [
        { number: 35, status: 'accepted' },
        { number: 43, status: 'proposed' },
      ],
    } as unknown as DriftReport
    const reject = () => Promise.reject(new Error('not in this test'))
    render(
      <DraftContext.Provider
        value={{
          draft: {
            name: 'console',
            repository: '/repo',
            baseReportId: 'api',
            reportId: 'api--draft.1',
            base: 'c'.repeat(40),
            baseBranch: 'main',
            commits: [],
            drafts: [],
          },
          check: reject,
          anchor: reject,
          init: reject,
          accept: reject,
          validateRules: reject,
          feature: reject,
          actions: new Set(),
          showReport: () => {},
          selectDraft: () => {},
        }}
      >
        <OverviewView
          overview={{ ...OVERVIEW, repositories: [OVERVIEW.repositories[0]!] }}
          portal={fakePortal({ queue: () => Promise.resolve({ rows: [] }) })}
          onOpenRepository={() => {}}
          onOpenDecision={() => {}}
          loadSteps={() => Promise.resolve(proposed)}
          reports={{ get: () => Promise.resolve(accepted) }}
        />
      </DraftContext.Provider>
    )
    const card = await screen.findByRole('region', { name: 'billing-api' })
    // The card keeps the number of the reference, and counts in its caption
    // the decisions that the draft accepts: here 1 of 2.
    expect(
      (await within(card).findByText(/accepted in the draft/)).textContent
    ).toBe('2proposed · 1 accepted in the draft')
    expect(within(card).queryByText(/stays? proposed/)).toBeNull()
  })

  it('gives the card and the banner the same step once the draft holds the first record', async () => {
    const reject = () => Promise.reject(new Error('not in this test'))
    const drafted = {
      decisions: [{ number: 1, status: 'proposed' }],
    } as unknown as DriftReport
    render(
      <DraftContext.Provider
        value={{
          draft: {
            name: 'console',
            repository: '/repo',
            baseReportId: 'api',
            reportId: 'api--draft.1',
            base: 'c'.repeat(40),
            baseBranch: 'main',
            commits: [],
            drafts: [],
          },
          check: reject,
          anchor: reject,
          init: vi.fn(),
          accept: reject,
          validateRules: reject,
          feature: reject,
          actions: new Set(['init'] as const),
          showReport: () => {},
          selectDraft: () => {},
        }}
      >
        <OverviewView
          overview={{
            ...OVERVIEW,
            repositories: [
              {
                ...OVERVIEW.repositories[0]!,
                decisions: { total: 0, inForce: 0, proposed: 0 },
              },
            ],
          }}
          portal={fakePortal({ queue: () => Promise.resolve({ rows: [] }) })}
          onOpenRepository={() => {}}
          onOpenDecision={() => {}}
          loadSteps={() => Promise.resolve(EMPTY)}
          reports={{ get: () => Promise.resolve(drafted) }}
        />
      </DraftContext.Provider>
    )
    const banner = await screen.findByRole('region', {
      name: /^In the draft: The draft console holds the first record/,
    })
    const card = screen.getByRole('region', { name: 'billing-api' })
    const step = within(banner)
      .getByRole('heading', { level: 2 })
      .textContent.replace(/^In the draft:\s*/, '')
    expect(card.querySelector('.repository-next span')?.textContent).toBe(
      `Next: ${step}`
    )
    expect(
      within(banner).getByRole('button', { name: /^Open the draft/ })
    ).toBeTruthy()
    expect(
      within(card).getByRole('button', { name: 'Open the draft' })
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: /first record/ })).toBeNull()
    expect(
      screen.getByText(
        'The draft console holds the first record of billing-api, ADR-0001. The repository holds it once a person publishes the draft.',
        { exact: false }
      )
    ).toBeTruthy()
    expect(screen.queryByText(/has no record yet/)).toBeNull()
  })

  describe('with several repositories', () => {
    const empty = (reportId: string, name: string) => ({
      ...OVERVIEW.repositories[1]!,
      reportId,
      name,
      decisions: { total: 0, inForce: 0, proposed: 0 },
      signals: { broken: 0, review: 0, order: 0 },
    })
    const overview: PortalOverview = {
      ...OVERVIEW,
      repositories: [
        OVERVIEW.repositories[0]!,
        empty('one', 'first-empty'),
        empty('two', 'second-empty'),
      ],
      problems: [],
    }
    const steps: Record<string, NextStepList> = {
      api: STEPS.api!,
      one: {
        ...EMPTY,
        repository: { ...EMPTY.repository, name: 'first-empty' },
      },
      two: {
        ...EMPTY,
        repository: { ...EMPTY.repository, name: 'second-empty' },
      },
    }
    const reject = () => Promise.reject(new Error('not in this test'))
    function renderSeveral(drafts: Partial<DraftContextValue>) {
      render(
        <DraftContext.Provider
          value={{
            draft: null,
            check: reject,
            anchor: reject,
            accept: reject,
            validateRules: reject,
            feature: reject,
            init: vi.fn(() => Promise.resolve({} as DraftState)),
            actions: new Set(['init'] as const),
            showReport: () => {},
            selectDraft: () => {},
            ...drafts,
          }}
        >
          <OverviewView
            overview={overview}
            portal={fakePortal({ queue: () => Promise.resolve({ rows: [] }) })}
            onOpenRepository={() => {}}
            onOpenDecision={() => {}}
            loadSteps={id => Promise.resolve(steps[id] ?? null)}
            reports={{
              get: id =>
                Promise.resolve({
                  decisions:
                    id === 'one--draft.first'
                      ? [{ number: 1, status: 'proposed' }]
                      : id === 'two--draft.first'
                        ? [{ number: 3, status: 'proposed' }]
                        : [],
                } as unknown as DriftReport),
            }}
          />
        </DraftContext.Provider>
      )
      return userEvent.setup()
    }

    it('gives every repository without records the whole step of a first record, outside the other steps', async () => {
      const init = vi.fn(() => Promise.resolve({} as DraftState))
      const user = renderSeveral({ init })
      const first = await screen.findByRole('region', {
        name: /Write the first record of first-empty/,
      })
      const second = await screen.findByRole('region', {
        name: /Write the first record of second-empty/,
      })
      for (const [step, name] of [
        [first, 'first-empty'],
        [second, 'second-empty'],
      ] as const) {
        // Each step names its repository for a screen reader.
        expect(
          within(step).getByRole('combobox', {
            name: `Start the record of ${name} from`,
          })
        ).toBeTruthy()
        expect(
          within(step).getByRole('button', {
            name: `Write the first record of ${name}`,
          })
        ).toBeTruthy()
        expect(
          within(step).getByRole('option', {
            name: 'An empty record from the template',
          })
        ).toBeTruthy()
        expect(step.closest('details')).toBeNull()
      }
      // The step of the repository with records keeps the banner.
      expect(screen.getByText('Next step · billing-api')).toBeTruthy()
      expect(
        screen.queryByRole('button', {
          name: 'Write a first record from a template',
        })
      ).toBeNull()
      await user.click(
        within(second).getByRole('button', {
          name: 'Write the first record of second-empty',
        })
      )
      expect(init).toHaveBeenCalledWith('two', { kind: 'template' })
    })

    it('names in the top band each draft that holds a first record, by its own name', async () => {
      // Each repository keeps its first record in a draft of another name
      // than its default draft.
      const read = vi.fn((reportId: string) =>
        Promise.resolve({
          name: 'console',
          baseReportId: reportId,
          reportId: null,
          commits: [],
          drafts: [
            { name: 'console', reportId: `${reportId}--draft`, commits: 0 },
            {
              name: reportId === 'one' ? 'alpha' : 'beta',
              reportId: `${reportId}--draft.first`,
              commits: 1,
            },
          ],
        } as unknown as DraftState)
      )
      renderSeveral({ read })
      expect(
        await screen.findByText(
          'The draft alpha holds the first record of first-empty, ADR-0001. The repository holds it once a person publishes the draft. The draft beta holds the first record of second-empty, ADR-0003.',
          { exact: false }
        )
      ).toBeTruthy()
      expect(screen.queryByText(/has no record yet/)).toBeNull()
      expect(screen.queryByText(/have no record yet/)).toBeNull()
      expect(read).toHaveBeenCalledWith('one')
      expect(read).toHaveBeenCalledWith('two')
    })
  })

  it('says that the steps of a repository without records wait for the list of its documents', () => {
    render(
      <OverviewView
        overview={{
          ...OVERVIEW,
          repositories: [
            {
              ...OVERVIEW.repositories[0]!,
              decisions: { total: 0, inForce: 0, proposed: 0 },
            },
          ],
        }}
        portal={fakePortal({ queue: () => Promise.resolve({ rows: [] }) })}
        onOpenRepository={() => {}}
        onOpenDecision={() => {}}
        loadSteps={() => new Promise(() => {})}
      />
    )
    expect(
      screen.getByText(
        'Compadr is listing the documents of this repository to find its decisions. On a large repository, this can take a minute.'
      )
    ).toBeTruthy()
  })

  it('offers no template without the action', async () => {
    renderWithDrafts(null)
    // The step shows in the list and on the card of the repository.
    expect(
      await screen.findAllByText(/This repository has no decision record/)
    ).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /first record/ })).toBeNull()
  })
})

describe('the caption of the proposed decisions on a repository card', () => {
  it('counts the proposed decisions that the draft accepts', () => {
    expect(proposedCaption(2, 0)).toBe('proposed')
    expect(proposedCaption(2, 1)).toBe('proposed · 1 accepted in the draft')
    expect(proposedCaption(2, 2)).toBe('proposed · all accepted in the draft')
    expect(proposedCaption(1, 1)).toBe('proposed · all accepted in the draft')
  })
})
