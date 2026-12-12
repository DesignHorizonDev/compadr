// The texts that name a draft follow what the server is. These tests go
// through `viewContent`, which gives the mode of the server to its views.
import type { AcceptSuggestion, DriftReport } from '@compadr/format'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { AccountState } from './account/account.ts'
import type { DraftState } from './drafts.ts'
import {
  DraftContext,
  type DraftContextValue,
} from './drafts/draft-context.tsx'
import type { ReportSource } from './reports.ts'
import { makeCitedReport, makeProposalReport } from './testing/report.ts'
import { viewContent, type ViewContext } from './view-content.tsx'
import type { ViewId } from './views.ts'

afterEach(cleanup)

const nothing = () => {}
const refuse = () => Promise.reject(new Error('not in this test'))

const DRAFT = {
  name: 'console',
  repository: '/repo',
  baseReportId: 'shop',
  reportId: null,
  base: null,
  baseBranch: null,
  commits: [],
  drafts: [],
} satisfies DraftState

const DRAFTS: DraftContextValue = {
  draft: DRAFT,
  check: refuse,
  anchor: refuse,
  accept: refuse,
  validateRules: refuse,
  feature: refuse,
  init: refuse,
  actions: new Set(),
  showReport: nothing,
  selectDraft: nothing,
}

/** A view as the console shows it, for a server that is local or not. */
function renderView(
  view: ViewId,
  report: DriftReport,
  localConsole: boolean,
  change: Partial<ViewContext> = {}
) {
  const context: ViewContext = {
    source: {} as ReportSource,
    reviews: { list: () => Promise.resolve(null) },
    plain: undefined,
    drafting: undefined,
    portal: undefined,
    overview: null,
    localOverview: undefined,
    localConsole,
    overviewPending: false,
    me: null,
    account: {} as AccountState,
    signOut: nothing,
    signOutFailure: undefined,
    selectedId: 'shop',
    report: { state: 'ready', value: report },
    open: {},
    selectDecision: nothing,
    selectFeature: nothing,
    go: nothing,
    select: nothing,
    openReport: nothing,
    refreshAccount: nothing,
    ...change,
  }
  return render(
    <DraftContext.Provider value={DRAFTS}>
      {viewContent(view, context)}
    </DraftContext.Provider>
  )
}

describe('the proposal of an anchor', () => {
  const label = async (localConsole: boolean) => {
    const user = userEvent.setup()
    renderView('links-to-repair', makeProposalReport(), localConsole)
    await user.click(
      screen.getByRole('button', { name: 'services/billing.ts:116' })
    )
    const panel = within(
      screen.getByRole('region', { name: 'Anchor proposal' })
    )
    return panel.getByText(/^Add the anchor to the/)
  }

  it('names a local draft in a local console', async () => {
    const text = await label(true)
    expect(text.textContent).toBe('Add the anchor to the local draft console')
    expect(text.querySelector('code')?.textContent).toBe('console')
  })

  it('names no local draft for another server', async () => {
    expect((await label(false)).textContent).toBe(
      'Add the anchor to the draft console'
    )
  })
})

describe('the acceptance of a recommendation', () => {
  const suggestion: AcceptSuggestion = {
    kind: 'accept',
    schemaVersion: 1,
    status: 'suggested',
    provenance: {
      model: 'compadr-assist-1',
      promptVersion: 'accept-1',
      inputHash: 'c'.repeat(64),
      createdAt: '2026-11-17T10:00:00Z',
    },
    recommendation: 'accept',
    explanation: 'The code charges through the provider.',
    points: [
      {
        quote: 'Every charge goes through the provider',
        evidence: { path: 'src/services/billing.ts', text: 'charge()' },
        finding: 'The service calls the provider.',
      },
    ],
    amendments: [],
  }

  const notice = async (localConsole: boolean) => {
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37 ? { ...d, status: 'proposed' } : d
      ),
    }
    renderView('decisions', report, localConsole, {
      open: { decision: 37 },
      source: {
        recommendation: () => Promise.resolve(suggestion),
      } as unknown as ReportSource,
    })
    return screen.findByText(
      (_, node) =>
        node?.tagName === 'P' &&
        (node.textContent ?? '').startsWith('Accepting adds a commit to the')
    )
  }

  it('names a local draft in a local console', async () => {
    const text = await notice(true)
    expect(text.textContent).toContain(
      'Accepting adds a commit to the local draft console: the status'
    )
    expect(text.querySelector('code')?.textContent).toBe('console')
  })

  it('names no local draft for another server', async () => {
    const text = await notice(false)
    expect(text.textContent).toContain(
      'Accepting adds a commit to the draft console: the status'
    )
    expect(text.textContent).not.toContain('local')
  })
})
