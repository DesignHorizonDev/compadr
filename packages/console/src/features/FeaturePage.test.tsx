import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { DriftReport, Feature } from '@compadr/format'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DraftContext,
  type DraftContextValue,
} from '../drafts/draft-context.tsx'
import type { DraftState } from '../drafts.ts'
import { makeFeatureReport, makeReport } from '../testing/report.ts'
import {
  featureDecisionRows,
  featureLinks,
  featurePlaceOf,
  openedFeature,
} from './feature-page.ts'
import { FeaturesView } from './FeaturesView.tsx'
import { featureLinkDetail } from './feature-page.ts'

afterEach(cleanup)

/** The report of makeFeatureReport, with paths and a broken code link. */
function declaredReport(): DriftReport {
  const report = makeFeatureReport()
  return {
    ...report,
    references: [
      {
        kind: 'path',
        id: '0009:src/credit.ts:1',
        decision: 9,
        adrLine: 5,
        column: 3,
        text: 'src/credit.ts',
        citedAt: null,
        path: 'src/credit.ts',
        lines: null,
        resolvedPaths: [],
        anchor: null,
      },
    ],
    features: [
      {
        ...report.features![0]!,
        description: 'Sends the **invoices** of the month.',
        paths: ['src/billing/**', 'src/legacy/**'],
        pathFiles: {
          paths: [
            { path: 'src/billing/**', files: 3 },
            { path: 'src/legacy/**', files: 0 },
          ],
          cited: 1,
          uncited: 2,
          uncitedFiles: ['src/billing/a.ts', 'src/billing/b.ts'],
        },
      },
    ],
  }
}

const PROPOSAL: Feature = {
  id: 'billing',
  label: '@atlas/billing',
  main: null,
  paths: ['packages/billing/**'],
  pathFiles: {
    paths: [{ path: 'packages/billing/**', files: 23 }],
    cited: 0,
    uncited: 23,
    uncitedFiles: [],
  },
  source: 'proposed',
  decisions: [],
  basis: {
    kind: 'package',
    path: 'packages/billing',
    name: '@atlas/billing',
    files: 23,
  },
}

function view(
  report: DriftReport,
  open: Parameters<typeof FeaturesView>[0]['open']
) {
  const handlers = {
    onOpen: vi.fn(),
    onOpenDecision: vi.fn(),
    onOpenDrift: vi.fn(),
    onFirstRecord: vi.fn(),
  }
  render(<FeaturesView report={report} open={open} {...handlers} />)
  return handlers
}

describe('the place of a feature', () => {
  it('finds a declared feature and a proposal by their own address', () => {
    const report = declaredReport()
    const billing = report.features![0]!
    expect(featurePlaceOf(billing)).toEqual({ id: 'billing', proposed: false })
    expect(featurePlaceOf(PROPOSAL)).toEqual({ id: 'billing', proposed: true })
    expect(openedFeature(report, { id: 'billing', proposed: false })).toBe(
      billing
    )
    // A declared feature has no address of a proposal.
    expect(openedFeature(report, { id: 'billing', proposed: true })).toBe(
      undefined
    )
  })

  it('lists the main decision first, and counts the links by their worst signal', () => {
    const report = declaredReport()
    const billing = report.features![0]!
    expect(
      featureDecisionRows(report, billing).map(row => [
        row.decision.number,
        row.role,
      ])
    ).toEqual([
      [3, 'Main'],
      [7, 'Detail'],
      [9, 'Detail'],
    ])
    expect(featureLinks(report, billing)).toEqual({
      total: 1,
      broken: 1,
      review: 0,
    })
  })
})

describe('the page of a declared feature', () => {
  it('names the first broken link in decision order, then counts the others', () => {
    const report = declaredReport()
    const [reference] = report.references
    const other = {
      ...reference!,
      id: '0003:src/old.ts:1',
      decision: 3,
      text: 'src/old.ts',
      path: 'src/old.ts',
    }
    const detail = featureLinkDetail(
      {
        ...report,
        references: [reference!, other],
        signals: [
          ...report.signals,
          {
            id: 'missing-old',
            decision: 3,
            type: 'path-missing',
            level: 'broken',
            reference: other.id,
          },
        ],
      },
      report.features![0]!,
      'broken'
    )
    expect(detail).toBe(
      'ADR-0003 cites src/old.ts, which no longer exists. 1 other link of the feature is broken.'
    )
    expect(featureLinkDetail(report, report.features![0]!, 'review')).toBeNull()
  })

  it('shows its header, its next step, its decisions, its paths and its facts', async () => {
    const user = userEvent.setup()
    const handlers = view(declaredReport(), { id: 'billing', proposed: false })
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Billing'
    )
    expect(screen.getByText('Declared')).toBeTruthy()
    expect(screen.getByText('3 decisions')).toBeTruthy()

    await user.click(
      screen.getByRole('button', { name: 'Review the broken links' })
    )
    expect(handlers.onOpenDrift).toHaveBeenCalledWith('broken')
    expect(
      screen.getByRole('heading', {
        name: '1 code link of this feature is broken',
      })
    ).toBeTruthy()

    expect(screen.getByText(/^ADR-\d{4} cites /).textContent).toBe(
      'ADR-0009 cites src/credit.ts, which no longer exists.'
    )

    const description = within(
      screen.getByRole('region', { name: 'Description' })
    )
    expect(description.getByText('invoices').tagName).toBe('STRONG')

    const table = within(
      screen.getByRole('table', { name: 'Decisions of the feature' })
    )
    const rows = table.getAllByRole('row').slice(1)
    expect(rows.map(row => row.textContent)).toEqual([
      expect.stringMatching(/^ADR-0003 Monthly invoicesMain/),
      expect.stringMatching(/^ADR-0007 Daily invoicesDetail/),
      expect.stringMatching(/^ADR-0009 Credit notesDetail/),
    ])
    expect(screen.queryByText('Columns')).toBeNull()
    await user.click(table.getByRole('button', { name: 'ADR-0007' }))
    expect(handlers.onOpenDecision).toHaveBeenCalledWith(7)

    expect(screen.getByRole('region', { name: 'Rules in force' })).toBeTruthy()

    const paths = within(screen.getByRole('region', { name: 'Paths' }))
    expect(paths.getByText('3 files')).toBeTruthy()
    expect(paths.getByText('no file').className).toBe('feature-path-empty')
    expect(paths.queryByText('src/billing/a.ts')).toBeNull()
    await user.click(paths.getByRole('button', { name: 'Show the 2 files' }))
    expect(paths.getByText('src/billing/a.ts')).toBeTruthy()

    const facts = within(screen.getByRole('region', { name: 'Facts' }))
    expect(facts.getByText('/features/billing')).toBeTruthy()
    expect(facts.getByText('docs/adr/features.yml')).toBeTruthy()
    expect(facts.getByText('1 · 1 broken')).toBeTruthy()
  })

  it('says what a feature without description, paths or decision lacks', async () => {
    const user = userEvent.setup()
    const report = makeReport(
      {},
      {
        features: [
          {
            id: 'notifications',
            label: 'Notifications',
            main: null,
            source: 'declared',
            decisions: [],
          },
        ],
      }
    )
    const handlers = view(report, { id: 'notifications', proposed: false })
    expect(screen.getByText('No decision')).toBeTruthy()
    expect(
      screen.getByText('The glossary gives no description for this feature.')
    ).toBeTruthy()
    expect(
      screen.getByText('The glossary gives no path for this feature.')
    ).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Rules in force' })).toBeNull()
    // The repository has no record: the Overview offers the first one.
    await user.click(
      screen.getByRole('button', { name: 'Write a first record' })
    )
    expect(handlers.onFirstRecord).toHaveBeenCalled()
    cleanup()
    const { decisions } = makeFeatureReport()
    view({ ...report, decisions }, { id: 'notifications', proposed: false })
    expect(
      screen.queryByRole('button', { name: 'Write a first record' })
    ).toBeNull()
    expect(screen.getByText(/add its number under/).textContent).toBe(
      'To attach a decision, add its number under decisions in the entry notifications of the glossary. The record does not change.'
    )
  })
})

describe('the page of a proposed feature', () => {
  it('explains the grouping of a package, and offers a first record', async () => {
    const user = userEvent.setup()
    const report = makeReport({}, { decisions: [], features: [PROPOSAL] })
    const handlers = view(report, { id: 'billing', proposed: true })
    // The pill of the header, and the description of the paths.
    expect(screen.getAllByText('Proposed')).toHaveLength(2)
    expect(screen.getByText('No decision yet')).toBeTruthy()
    expect(
      screen.getByText(/Proposed by a script from the packages/).textContent
    ).toBe(
      'Automatic Proposed by a script from the packages and the zones of the code.'
    )
    const grouping = within(
      screen.getByRole('region', { name: 'Why this grouping' })
    )
    expect(grouping.getByText(/holds 23 files of code/)).toBeTruthy()
    expect(
      within(screen.getByRole('region', { name: 'Paths' })).getByText(
        '23 files'
      )
    ).toBeTruthy()
    const facts = within(screen.getByRole('region', { name: 'Facts' }))
    expect(facts.getByText('/features/proposed/billing')).toBeTruthy()
    expect(facts.getByText('Package')).toBeTruthy()
    expect(facts.getByText(/no decision record/)).toBeTruthy()
    await user.click(
      screen.getByRole('button', { name: 'Write a first record' })
    )
    expect(handlers.onFirstRecord).toHaveBeenCalled()
  })

  it('names the root of the repository, which has no folder of its own', () => {
    const root: Feature = {
      ...PROPOSAL,
      id: 'pebble',
      label: 'pebble',
      paths: ['*'],
      basis: {
        kind: 'package',
        path: '.',
        name: 'github.com/acme/pebble',
        files: 107,
      },
    }
    view(makeReport({}, { decisions: [], features: [root] }), {
      id: 'pebble',
      proposed: true,
    })
    const grouping = within(
      screen.getByRole('region', { name: 'Why this grouping' })
    )
    expect(grouping.getByText(/holds 107 files of code/).textContent).toBe(
      'The root of the repository (name github.com/acme/pebble) holds 107 files of code.'
    )
  })

  it('names the root of a repository without a manifest name', () => {
    const root: Feature = {
      ...PROPOSAL,
      id: 'atlas',
      label: 'atlas',
      paths: ['*'],
      basis: { kind: 'package', path: '.', files: 12 },
    }
    view(makeReport({}, { decisions: [], features: [root] }), {
      id: 'atlas',
      proposed: true,
    })
    expect(
      screen.getByText(/Compadr proposes the feature atlas/).textContent
    ).toBe('Compadr proposes the feature atlas from the root of the repository')
  })
})

describe('the correction of a feature in the draft', () => {
  const DRAFT = { name: 'main', commits: [] } as unknown as DraftState
  function withDraft(
    report: DriftReport,
    open: { id: string; proposed: boolean },
    tip?: DriftReport
  ) {
    const feature = vi.fn(() => Promise.resolve(DRAFT))
    const draft = {
      draft: { ...DRAFT, reportId: tip === undefined ? null : 'tip' },
      actions: new Set(['features']),
      feature,
    } as unknown as DraftContextValue
    render(
      <DraftContext.Provider value={draft}>
        <FeaturesView
          report={report}
          open={open}
          onOpen={vi.fn()}
          onOpenDecision={vi.fn()}
          onOpenDrift={vi.fn()}
          onFirstRecord={vi.fn()}
          draftReports={{ get: () => Promise.resolve(tip!) }}
          onOpenDraft={vi.fn()}
        />
      </DraftContext.Provider>
    )
    return feature
  }

  it('corrects a declared feature from a form in the draft', async () => {
    const user = userEvent.setup()
    const report = declaredReport()
    const billing = report.features![0]!
    const feature = withDraft(report, { id: 'billing', proposed: false })
    await user.click(screen.getByRole('button', { name: 'Edit the feature' }))
    const form = within(
      screen.getByRole('region', { name: 'Edit the feature' })
    )
    const label = form.getByLabelText('Label')
    await user.clear(label)
    await user.type(label, 'Invoices')
    await user.type(form.getByLabelText('Paths, one per line'), '\nsrc/pdf/**')
    await user.click(
      form.getByRole('button', { name: 'Add the correction to the draft' })
    )
    expect(feature).toHaveBeenCalledWith({
      feature: 'billing',
      label: 'Invoices',
      description: billing.description,
      paths: ['src/billing/**', 'src/legacy/**', 'src/pdf/**'],
      main: billing.main,
    })
    // A path that the glossary would not read stops the correction.
    await user.type(form.getByLabelText('Paths, one per line'), '\n../outside')
    expect(form.getByRole('alert').textContent).toBe(
      '../outside is absolute or leaves the repository: the glossary would not read it.'
    )
    expect(
      form
        .getByRole<HTMLButtonElement>('button', {
          name: 'Add the correction to the draft',
        })
        .hasAttribute('disabled')
    ).toBe(true)
    await user.click(form.getByRole('button', { name: 'Cancel' }))
    expect(
      screen.queryByRole('region', { name: 'Edit the feature' })
    ).toBeNull()
  })

  it('opens the correction on the paths from the audit of a feature without paths', async () => {
    const user = userEvent.setup()
    const report = declaredReport()
    const billing = {
      ...report.features![0]!,
      paths: undefined,
      pathFiles: undefined,
    }
    withDraft(
      { ...report, features: [billing] },
      {
        id: 'billing',
        proposed: false,
      }
    )
    const audit = within(screen.getByRole('region', { name: 'Audit' }))
    // The request of the audit is the main action of the page.
    expect(
      screen.getByRole('button', { name: 'Edit the feature' }).className
    ).toContain('ui-button-secondary')
    expect(
      audit.getByRole('button', { name: 'Add paths' }).className
    ).toContain('ui-button-primary')
    await user.click(audit.getByRole('button', { name: 'Add paths' }))
    const paths = screen.getByLabelText('Paths, one per line')
    expect(document.activeElement).toBe(paths)
    // A second request keeps what the person typed, and brings the focus back.
    await user.type(screen.getByLabelText('Label'), ' and invoices')
    await user.click(audit.getByRole('button', { name: 'Add paths' }))
    expect(document.activeElement).toBe(paths)
    expect(screen.getByLabelText<HTMLInputElement>('Label').value).toBe(
      'Billing and invoices'
    )
  })

  it('gives the focus back to the button that opened the correction', async () => {
    const user = userEvent.setup()
    const report = declaredReport()
    const billing = {
      ...report.features![0]!,
      paths: undefined,
      pathFiles: undefined,
    }
    withDraft(
      { ...report, features: [billing] },
      { id: 'billing', proposed: false }
    )
    const cancel = () => screen.getByRole('button', { name: 'Cancel' })
    // "Add paths" stays on the page while the form is open.
    const add = screen.getByRole('button', { name: 'Add paths' })
    add.focus()
    await user.keyboard('{Enter}')
    await user.click(cancel())
    expect(document.activeElement).toBe(add)
    // "Edit the feature" leaves the page while the form is open: the focus
    // goes to the button that comes back.
    screen.getByRole('button', { name: 'Edit the feature' }).focus()
    await user.keyboard('{Enter}')
    expect(
      screen.queryByRole('button', { name: 'Edit the feature' })
    ).toBeNull()
    await user.click(cancel())
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Edit the feature' })
    )
  })

  it('keeps the correction open on Escape, as every form outside a dialog', async () => {
    const user = userEvent.setup()
    withDraft(declaredReport(), { id: 'billing', proposed: false })
    await user.click(screen.getByRole('button', { name: 'Edit the feature' }))
    const label = screen.getByLabelText<HTMLInputElement>('Label')
    await user.type(label, ' of the month')
    await user.keyboard('{Escape}')
    expect(
      screen.getByRole('region', { name: 'Edit the feature' })
    ).toBeTruthy()
    expect(label.value).toBe('Billing of the month')
  })

  it('offers no correction from the audit on a page that cannot correct', () => {
    const report = declaredReport()
    const billing = {
      ...report.features![0]!,
      paths: undefined,
      pathFiles: undefined,
    }
    view({ ...report, features: [billing] }, { id: 'billing', proposed: false })
    const audit = within(screen.getByRole('region', { name: 'Audit' }))
    expect(audit.queryByRole('button')).toBeNull()
  })

  it('reads the open pull requests of a feature from the list of reviews', async () => {
    const report = declaredReport()
    const billing = {
      ...report.features![0]!,
      audit: {
        tests: { files: 1, listed: ['src/billing/a.test.ts'] },
        documents: {
          under: { files: 0, listed: [] },
          naming: { files: 0, listed: [] },
          searched: true,
        },
      },
    }
    const onOpenReviews = vi.fn()
    const branch = {
      reportId: 'atlas--feat-a',
      baseReportId: 'atlas',
      branch: 'feat/a',
      commit: 'c'.repeat(40),
      lastCommitAt: '2026-12-10T09:00:00Z',
      pullRequest: {
        number: 12,
        title: 'Prorate by the day',
        url: 'https://github.com/acme/atlas/pull/12',
        draft: false,
      },
      features: ['billing'],
    }
    const list = vi.fn(() =>
      Promise.resolve({ reviews: [], changes: [branch], bases: [] })
    )
    render(
      <FeaturesView
        report={{ ...report, features: [billing] }}
        open={{ id: 'billing', proposed: false }}
        onOpen={vi.fn()}
        onOpenDecision={vi.fn()}
        onOpenDrift={vi.fn()}
        onFirstRecord={vi.fn()}
        pullRequests={{ reviews: { list }, baseReportId: 'atlas' }}
        onOpenReviews={onOpenReviews}
      />
    )
    const audit = within(screen.getByRole('region', { name: 'Audit' }))
    // The rows of the report are there while the pull requests are read.
    expect(audit.getByRole('status').textContent).toBe(
      'Reading the pull requests…'
    )
    expect(audit.getByText('1 test file')).toBeTruthy()
    expect(
      (
        await audit.findByRole('link', { name: '#12 Prorate by the day' })
      ).getAttribute('href')
    ).toBe('https://github.com/acme/atlas/pull/12')
    expect(list).toHaveBeenCalledOnce()
    // The reviews of the repository of the page only.
    expect(list).toHaveBeenCalledWith('atlas')
    await userEvent
      .setup()
      .click(audit.getByRole('button', { name: 'Open Reviews' }))
    expect(onOpenReviews).toHaveBeenCalledOnce()
  })

  it('shows None for a main decision that the folder does not hold', async () => {
    const user = userEvent.setup()
    const report = declaredReport()
    const billing = { ...report.features![0]!, main: 99 }
    withDraft(
      { ...report, features: [billing] },
      { id: 'billing', proposed: false }
    )
    await user.click(screen.getByRole('button', { name: 'Edit the feature' }))
    const main = screen.getByLabelText<HTMLSelectElement>('Main decision')
    expect(main.value).toBe('')
  })

  it('declares a proposal from the code with its paths', async () => {
    const user = userEvent.setup()
    const feature = withDraft(
      makeReport({}, { decisions: [], features: [PROPOSAL] }),
      { id: 'billing', proposed: true }
    )
    await user.click(
      screen.getByRole('button', { name: 'Declare in the draft' })
    )
    expect(feature).toHaveBeenCalledWith({
      feature: 'billing',
      label: '@atlas/billing',
      description: '',
      paths: ['packages/billing/**'],
      main: null,
    })
    // A proposal is declared as it stands: it has no form.
    expect(
      screen.queryByRole('button', { name: 'Edit the feature' })
    ).toBeNull()
  })

  it('opens the draft once the draft declares the proposal', async () => {
    const declared = { ...PROPOSAL, source: 'declared' as const }
    withDraft(
      makeReport({}, { decisions: [], features: [PROPOSAL] }),
      { id: 'billing', proposed: true },
      makeReport({}, { decisions: [], features: [declared] })
    )
    expect(
      await screen.findByRole('button', { name: 'Open the draft' })
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Declare in the draft' })
    ).toBeNull()
    expect(screen.getByText(/declares this feature in/)).toBeTruthy()
  })

  it('keeps the declaration of a proposal that the draft does not declare', async () => {
    const mails = { ...PROPOSAL, id: 'mails', source: 'declared' as const }
    withDraft(
      makeReport({}, { decisions: [], features: [PROPOSAL] }),
      { id: 'billing', proposed: true },
      makeReport({}, { decisions: [], features: [PROPOSAL, mails] })
    )
    // The reading of the draft arrives, and declares mails only.
    await act(() => Promise.resolve())
    expect(
      screen.getByRole('button', { name: 'Declare in the draft' })
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open the draft' })).toBeNull()
  })

  it('offers no correction without a draft', () => {
    view(declaredReport(), { id: 'billing', proposed: false })
    expect(
      screen.queryByRole('button', { name: 'Edit the feature' })
    ).toBeNull()
  })
})
