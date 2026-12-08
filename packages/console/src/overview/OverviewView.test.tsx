import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextStepList } from '@compadr/format'
import type { PortalOverview, PortalSource, QueueRow } from '../portal.ts'
import {
  DraftContext,
  type DraftContextValue,
} from '../drafts/draft-context.tsx'
import type { DraftState } from '../drafts.ts'
import { OverviewView } from './OverviewView.tsx'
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
  it('lists each repository with its counts', () => {
    renderView()
    expect(
      screen.getByText(
        'The portal checks each reference every 5 minutes, and computes a new report when its commit changed.'
      )
    ).toBeTruthy()
    const line = screen
      .getByRole('button', { name: 'billing-api' })
      .closest('tr')!
    expect(within(line).getByText('main · 4f1c2a9e')).toBeTruthy()
    expect(within(line).getByText('5 of 8')).toBeTruthy()
    expect(line.textContent).toContain('10 in force · 2 proposed')
    // The last check comes first, then the date of the report it kept.
    expect(line.textContent).toContain(
      'Nov 2, 2026, 10:05 UTCreport of Nov 2, 2026'
    )
    const web = screen
      .getByRole('button', { name: 'billing-web' })
      .closest('tr')!
    // Before its first scheduled check, a repository shows its report.
    expect(web.textContent).toContain(
      'Nov 1, 2026, 09:00 UTCreport of Nov 1, 2026'
    )
    expect(screen.getByText('Last computation failed: git failed')).toBeTruthy()
    expect(
      screen.getByText('The report cannot be read: no report')
    ).toBeTruthy()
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
    const note = screen.getByRole('status')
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

  it('opens the Drift view of a repository', async () => {
    const { user, onOpenRepository } = renderView()
    await user.click(screen.getByRole('button', { name: 'billing-web' }))
    expect(onOpenRepository).toHaveBeenCalledWith('web')
  })

  it('filters the queue by level and by repository', async () => {
    const { user } = renderView()
    expect(await screen.findByText('src/gone.ts')).toBeTruthy()
    expect(screen.queryByText('app/page.tsx')).toBeNull()
    await user.click(screen.getByRole('tab', { name: /All/ }))
    expect(screen.getByText('app/page.tsx')).toBeTruthy()
    expect(screen.getByText('Jan 5, 2026')).toBeTruthy()
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Repository' }),
      'web'
    )
    expect(screen.queryByText('src/gone.ts')).toBeNull()
    expect(screen.getByRole('tab', { name: /Broken/ }).textContent).toContain(
      '0'
    )
  })

  it('opens the decision of a signal', async () => {
    const { user, onOpenDecision } = renderView()
    await user.click(await screen.findByRole('button', { name: 'ADR-0007' }))
    expect(onOpenDecision).toHaveBeenCalledWith('api', 7)
  })

  it('says when the queue cannot be loaded', async () => {
    renderView(
      fakePortal({
        overview: () => Promise.resolve(OVERVIEW),
        queue: () => Promise.reject(new Error('down')),
      })
    )
    expect(
      await screen.findByText('The queue cannot be loaded: down')
    ).toBeTruthy()
  })
})

describe('OverviewView reload', () => {
  it('loads the queue again with a new overview', async () => {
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
    await screen.findByText('src/gone.ts')
    rerender(<OverviewView overview={{ ...OVERVIEW }} {...props} />)
    await vi.waitFor(() => expect(queue).toHaveBeenCalledTimes(2))
  })
})

describe('OverviewView next steps', () => {
  const section = () => screen.getByRole('region', { name: 'Next steps' })

  it('gives each repository its card of steps, and a card to a report that cannot be read', async () => {
    renderView()
    const card = (name: string) =>
      within(section()).getByRole('region', { name })
    expect(
      await within(card('billing-api')).findByText(
        /billing-api has 3 broken signals\./
      )
    ).toBeTruthy()
    expect(
      within(card('billing-api'))
        .getAllByRole('listitem')
        .map(item => item.textContent)
    ).toEqual([
      'billing-api has 3 broken signals. Each one marks a decision that no longer matches the code. Open Drift',
      'billing-api has 2 proposed decisions that wait for acceptance. Open ADR 0011',
    ])
    expect(
      await within(card('billing-web')).findByText(
        'billing-web has no broken signal and no signal to review.'
      )
    ).toBeTruthy()
    expect(card('docs').textContent).toContain(
      'The report of docs cannot be read, so Compadr cannot give its steps: no report'
    )
  })

  it('opens the decision or the view that a step names', async () => {
    const { user, onOpenDecision, onOpenRepository } = renderView()
    await user.click(
      await within(section()).findByRole('button', { name: 'Open ADR 0011' })
    )
    expect(onOpenDecision).toHaveBeenCalledWith('api', 11)
    await user.click(
      within(section()).getByRole('button', { name: 'Open Drift' })
    )
    expect(onOpenRepository).toHaveBeenCalledWith('api')
  })

  it('gives the view to the console when it opens any view', async () => {
    const onOpenStep = vi.fn()
    const { user } = renderView(undefined, undefined, undefined, onOpenStep)
    await user.click(
      await within(section()).findByRole('button', { name: 'Open Drift' })
    )
    expect(onOpenStep).toHaveBeenCalledWith('api', {
      view: 'drift',
      label: 'Open Drift',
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
    const pending = await within(section()).findByRole('status')
    // The live region sits inside a list item of the list of steps.
    expect(pending.parentElement?.tagName).toBe('LI')
    expect(pending.textContent).toBe(
      'Computing Compadr is computing the report of billing-api. The steps appear once the report is ready.'
    )
    expect(within(section()).queryByText(/broken signals/)).toBeNull()
  })

  it('says when the steps cannot be loaded, or when the server gives none', async () => {
    renderView(undefined, undefined, id =>
      id === 'api' ? Promise.reject(new Error('down')) : Promise.resolve(null)
    )
    expect(
      await within(section()).findByText(
        'The steps of billing-api cannot be loaded: down'
      )
    ).toBeTruthy()
    expect(
      await within(section()).findByText(
        'The server does not give the steps of billing-web.'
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
    const unserved = await within(section()).findByRole('status')
    expect(unserved.textContent).toBe(
      'Not read The server does not read billing-api, so Compadr gives no step for it.Ask an administrator.'
    )
    expect(loadSteps).toHaveBeenCalledTimes(1)
    expect(loadSteps).toHaveBeenCalledWith('web')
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
    const line = screen
      .getByRole('button', { name: 'billing-api' })
      .closest('tr')!
    expect(line.textContent).toContain('8 in force · 2 proposed')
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

  function renderWithDrafts(drafts: Partial<DraftContextValue> | null) {
    const view = (
      <OverviewView
        overview={{ ...OVERVIEW, repositories: [OVERVIEW.repositories[0]!] }}
        portal={fakePortal({ queue: () => Promise.resolve({ rows: [] }) })}
        onOpenRepository={() => {}}
        onOpenDecision={() => {}}
        loadSteps={() => Promise.resolve(EMPTY)}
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

  it('offers the template when the server accepts the action, for the repository of the step', async () => {
    const init = vi.fn(() => Promise.resolve({} as DraftState))
    const user = renderWithDrafts({ init, actions: new Set(['init'] as const) })
    await user.click(
      await screen.findByRole('button', {
        name: 'Write a first record from a template',
      })
    )
    expect(init).toHaveBeenCalledWith('api', { kind: 'template' })
  })

  it('offers no template without the action', async () => {
    renderWithDrafts(null)
    expect(await screen.findByText(/has no decision record/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /first record/ })).toBeNull()
  })
})
