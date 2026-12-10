import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App.tsx'
import type { DraftSource, DraftState } from './drafts.ts'
import { useDraft, type DraftContextValue } from './drafts/draft-context.tsx'
import { summarize, type ReportSource } from './reports.ts'
import { makeReport } from './testing/report.ts'

// The Drift view, which opens first, is replaced by a probe of the context.
let context: DraftContextValue | undefined
vi.mock('./drift/DriftView.tsx', async original => ({
  ...(await original<typeof import('./drift/DriftView.tsx')>()),
  DriftView: function Probe() {
    context = useDraft()
    const { draft } = context
    return (
      <p data-testid="draft">
        {draft === undefined
          ? 'loading'
          : draft === null
            ? 'none'
            : `${draft.baseReportId}:${draft.commits.length}`}
      </p>
    )
  },
}))

afterEach(() => {
  cleanup()
  context = undefined
  window.history.replaceState(null, '', '/')
})

const REPORTS = {
  'api-main': makeReport({ ref: 'main' }),
  'web-main': makeReport({
    name: 'billing-web',
    commit: 'c0ffee1234567890abcdef1234567890abcdef12',
  }),
}

const source: ReportSource = {
  list: () =>
    Promise.resolve(
      Object.entries(REPORTS).map(([id, report]) => summarize(id, report))
    ),
  get: id => Promise.resolve(REPORTS[id as keyof typeof REPORTS]),
}

const state = (reportId: string, commits: number): DraftState => ({
  name: 'start',
  repository: reportId,
  baseReportId: reportId,
  reportId: null,
  base: null,
  baseBranch: null,
  commits: Array.from({ length: commits }, (_, n) => ({
    commit: String(n).repeat(40),
    subject: 'init',
    author: 'Ana',
    authorEmail: 'ana@example.com',
  })),
  drafts: [],
})

const unused = () => Promise.reject(new Error('not in this test'))

const drafts: DraftSource = {
  get: reportId => Promise.resolve(state(reportId, 0)),
  check: unused,
  anchor: unused,
  accept: unused,
  validateRules: unused,
  feature: unused,
  init: reportId => Promise.resolve(state(reportId, 1)),
}

describe('the first record from the draft context', () => {
  it('keeps the draft on screen when it writes into another repository', async () => {
    render(<App source={source} drafts={drafts} />)
    expect((await screen.findByText('api-main:0')).textContent).toBe(
      'api-main:0'
    )
    await act(() => context!.init('web-main', { kind: 'template' }))
    expect(screen.getByTestId('draft').textContent).toBe('api-main:0')
  })

  it('offers the actions of correction that the capabilities name', async () => {
    render(
      <App
        source={source}
        drafts={drafts}
        capabilities={{
          read: () =>
            Promise.resolve({
              version: 1,
              mode: 'portal',
              role: 'editor',
              actions: ['draft:checks', 'draft:publish'],
              commands: [],
              maxCost: {},
            }),
        }}
      />
    )
    await screen.findByText('api-main:0')
    await vi.waitFor(() => expect([...context!.actions]).toEqual(['checks']))
  })

  it('offers every action of correction without capabilities', async () => {
    render(<App source={source} drafts={drafts} />)
    await screen.findByText('api-main:0')
    expect(context!.actions.has('init')).toBe(true)
  })

  it('shows the new state when it writes into the repository on screen', async () => {
    render(<App source={source} drafts={drafts} />)
    await screen.findByText('api-main:0')
    await act(() => context!.init('api-main', { kind: 'template' }))
    expect(screen.getByTestId('draft').textContent).toBe('api-main:1')
  })
})
