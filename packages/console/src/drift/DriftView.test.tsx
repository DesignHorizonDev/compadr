import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  makeAnchoredReport,
  makeDecision,
  makeDriftReport,
  makeReport,
} from '../testing/report.ts'
import { DriftView } from './DriftView.tsx'

afterEach(cleanup)

function renderView(report = makeDriftReport()) {
  return { user: userEvent.setup(), ...render(<DriftView report={report} />) }
}

const tab = (name: RegExp) =>
  within(screen.getByRole('group', { name: 'Signal levels' })).getByRole(
    'button',
    { name }
  )

describe('DriftView', () => {
  it('opens on the broken signals, or on the level that a step names', () => {
    const { unmount } = renderView()
    expect(tab(/^Broken/).getAttribute('aria-pressed')).toBe('true')
    unmount()
    render(<DriftView report={makeDriftReport()} initialLevel="review" />)
    expect(tab(/^To review/).getAttribute('aria-pressed')).toBe('true')
  })

  it('states the scan and the size of the report', () => {
    renderView()
    expect(
      screen.getByText(
        'main at commit 4f1c2a9e · scanned Nov 2, 2026 · 5 decisions · 4 path links · 0 citations in code'
      )
    ).toBeTruthy()
  })

  it('shows one card per level and the anchoring', () => {
    renderView()
    expect(tab(/^Broken/).textContent).toBe(
      '✗ Broken 5 1 line out of file · 1 index mismatch · 1 missing path · 1 superseded citation · 1 unknown decision'
    )
    expect(tab(/^All signals/).textContent).toBe(
      'All signals 8 0 of 4 path links anchored on symbols (0 %)'
    )
  })

  it('opens the decision of a signal', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(<DriftView report={makeDriftReport()} onOpenDecision={onOpen} />)
    await user.click(tab(/^Review order/))
    await user.click(
      screen.getAllByRole('button', { name: 'Open the decision ADR-0037' })[0]!
    )
    expect(onOpen).toHaveBeenCalledWith(37)
  })

  it('opens on the broken signals and switches level', async () => {
    const { user } = renderView()
    expect(tab(/^Broken/).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByRole('row')).toHaveLength(1 + 5)

    await user.click(tab(/^Review order/))
    expect(screen.getAllByRole('row')).toHaveLength(1 + 2)
    // The foot of the table and the legend both give the hint of the level.
    expect(
      screen.getAllByText('Changes that order the review, without alert.')
    ).toHaveLength(2)

    expect(screen.getByText('What the levels mean')).toBeTruthy()

    await user.click(tab(/^All/))
    expect(screen.getAllByRole('row')).toHaveLength(1 + 8)
  })

  it('shows the signals of a feature alone, and all of them on demand', async () => {
    const user = userEvent.setup()
    const onShowAll = vi.fn()
    render(
      <DriftView
        report={makeDriftReport()}
        scope={{ label: 'Trash', decisions: [37] }}
        onShowAll={onShowAll}
      />
    )
    expect(screen.getAllByRole('row')).toHaveLength(1 + 1)
    expect(
      screen.getByText(/Signals of the decisions of the feature Trash/)
    ).toBeTruthy()
    // The counts of the page are those of the decisions of the feature.
    expect(screen.getByText(/at commit/).textContent).toMatch(
      / · 1 decision · \d+ path links? · /
    )
    await user.click(
      screen.getByRole('button', { name: 'Show all the signals' })
    )
    expect(onShowAll).toHaveBeenCalled()
  })

  it('says when a level has no signal, and when the report has none', async () => {
    const { user, unmount } = renderView()
    await user.type(
      screen.getByRole('searchbox', {
        name: 'Search a signal, a path or a decision',
      }),
      'nothing like this'
    )
    expect(screen.getByText('No signal matches the search.')).toBeTruthy()
    unmount()
    renderView(makeReport())
    // A repository without a decision record has nothing to compare.
    expect(
      screen.getByText('No signal: this repository has no decision record yet.')
    ).toBeTruthy()
    expect(
      screen.queryByText(
        'No signal: the cited code still matches the decisions.'
      )
    ).toBeNull()
    expect(tab(/^All signals/).textContent).toBe(
      'All signals 0 0 of 0 path links anchored on symbols (–)'
    )
  })

  it('says that the code matches the decisions only when the report has decisions', () => {
    renderView(makeReport({}, { decisions: [makeDecision(1)] }))
    expect(
      screen.getByText('No signal: the cited code still matches the decisions.')
    ).toBeTruthy()
  })

  it('shows the detail of the selected signal and closes it', async () => {
    const { user } = renderView()
    await user.click(tab(/^Review order/))
    await user.click(
      screen.getByRole('button', {
        name: 'Cited file changed since the citation',
      })
    )
    const detail = within(
      screen.getByRole('complementary', { name: 'Signal detail' })
    )
    expect(detail.getByText('Signal · Review order')).toBeTruthy()
    expect(detail.getByText('ADR-0037 · Payment provider')).toBeTruthy()
    expect(detail.getAllByText('services/billing.ts:116')).toHaveLength(2)
    expect(detail.getByText('src/services/billing.ts')).toBeTruthy()
    expect(detail.getByText('Oct 4, 2026')).toBeTruthy()
    expect(detail.getByText('7')).toBeTruthy()
    expect(
      screen
        .getByRole('button', { name: 'Cited file changed since the citation' })
        .closest('tr')
        ?.getAttribute('aria-current')
    ).toBe('true')

    await user.click(detail.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('complementary')).toBeNull()
  })

  it('details the fingerprints of an anchored reference', async () => {
    const { user } = renderView(makeAnchoredReport())
    await user.click(tab(/^To review/))
    await user.click(
      screen.getByRole('button', {
        name: 'Anchored symbol changed since its fingerprint',
      })
    )
    const detail = within(
      screen.getByRole('complementary', { name: 'Signal detail' })
    )
    expect(detail.getByText('sha256:0123456789abcdef')).toBeTruthy()
    expect(detail.getByText('sha256:fedcba9876543210')).toBeTruthy()
  })

  it('hides the detail of a signal that the open tab does not list', async () => {
    const { user } = renderView()
    await user.click(
      screen.getByRole('button', { name: 'Status differs from the index' })
    )
    expect(screen.getByRole('complementary')).toBeTruthy()
    await user.click(tab(/^Review order/))
    expect(screen.queryByRole('complementary')).toBeNull()
  })

  it('details the signals that carry their own facts', async () => {
    const { user } = renderView()
    await user.click(tab(/^All signals/))
    const detail = () =>
      within(screen.getByRole('complementary', { name: 'Signal detail' }))

    await user.click(
      screen.getByRole('button', { name: 'Status differs from the index' })
    )
    expect(detail().getByText('Proposed')).toBeTruthy()
    expect(detail().getByText('Record says').nextSibling?.textContent).toBe(
      'Accepted'
    )

    await user.click(
      screen.getByRole('button', {
        name: 'Superseded decision still cited in code',
      })
    )
    expect(detail().getByText('ADR-0027')).toBeTruthy()

    await user.click(
      screen.getByRole('button', {
        name: 'Linked files changed since their citation',
      })
    )
    expect(
      detail()
        .getAllByRole('listitem')
        .map(item => item.textContent)
    ).toEqual(['src/storage 12 commits', 'src/storage/s3.ts 1 commit'])

    await user.click(
      screen.getByRole('button', {
        name: 'Cited line is beyond the end of the file',
      })
    )
    expect(detail().getByText('File length').nextSibling?.textContent).toBe(
      '1 line'
    )

    await user.click(
      screen.getByRole('button', { name: 'Code cites an unknown decision' })
    )
    expect(detail().getByText('ADR-0099')).toBeTruthy()
  })
})

describe('DriftView, with the findings of a semantic check', () => {
  const report = makeDriftReport()
  const findings = (commit: string) => ({
    schemaVersion: 1 as const,
    repository: { name: report.repository.name, commit, adrDir: 'docs/adr' },
    base: 'b'.repeat(40),
    generatedAt: '2026-11-16T10:00:00.000Z',
    model: 'compadr-assist-1',
    promptVersion: 'check-3',
    findings: [
      {
        decision: 11,
        verdict: 'violated' as const,
        quote: 'parameters pinned explicitly',
        evidence: { path: 'src/password.ts', text: '+  timeCost: 1,' },
        explanation: 'The change lowers the cost of a hash.',
        title: 'Authentication',
        line: 51,
        notices: [],
      },
    ],
    rejected: 1,
    excluded: [],
  })
  const source = (value: unknown) => ({
    list: () => Promise.resolve([]),
    get: () => Promise.resolve(report),
    findings: () =>
      value instanceof Error
        ? Promise.reject(value)
        : Promise.resolve(value as ReturnType<typeof findings> | null),
  })

  it('lists each finding with the rule it quotes', async () => {
    render(
      <DriftView
        report={report}
        findingsOf={{
          source: source(findings(report.repository.commit)),
          id: 'r',
        }}
      />
    )
    const section = within(
      await screen.findByRole('region', { name: 'Suggested by a model' })
    )
    expect(section.getByText('Violated')).toBeTruthy()
    expect(section.getByText('parameters pinned explicitly')).toBeTruthy()
    expect(section.getByText('src/password.ts:51')).toBeTruthy()
    expect(
      section.getByText('The change lowers the cost of a hash.')
    ).toBeTruthy()
    expect(section.getByText(/The guard removed 1 finding\./)).toBeTruthy()
    expect(section.queryByText(/These findings are for commit/)).toBeNull()
  })

  it('says when the findings are for another commit', async () => {
    render(
      <DriftView
        report={report}
        findingsOf={{ source: source(findings('c'.repeat(40))), id: 'r' }}
      />
    )
    expect(
      await screen.findByText(/These findings are for commit cccccccc/)
    ).toBeTruthy()
  })

  it('shows nothing without findings, and says when they cannot be read', async () => {
    const { unmount } = render(
      <DriftView
        report={report}
        findingsOf={{ source: source(null), id: 'r' }}
      />
    )
    await screen.findByText(/scanned/)
    expect(
      screen.queryByRole('region', { name: 'Suggested by a model' })
    ).toBeNull()
    unmount()
    render(
      <DriftView
        report={report}
        findingsOf={{ source: source(new Error('500')), id: 'r' }}
      />
    )
    expect(
      await screen.findByText('The findings cannot be read: 500')
    ).toBeTruthy()
  })

  it('tells apart in the column Decision two records of the same day', async () => {
    const report = makeDriftReport()
    report.decisions = report.decisions.map(decision =>
      decision.number === 3
        ? { ...decision, name: '20201016-use-log4brains' }
        : decision.number === 12
          ? { ...decision, name: '20201016-use-the-adr-slug-as-its-unique-id' }
          : decision
    )
    const { user } = renderView(report)
    const filter = screen.getByLabelText('Filter by decision')
    const options = within(filter)
      .getAllByRole('option')
      .map(option => option.textContent)
    expect(options).toContain('2020-10-16 use-log4brains')
    expect(options).toContain('2020-10-16 use-the-adr-slug-as-its-unique-id')
    expect(options).not.toContain('2020-10-16')
    await user.selectOptions(filter, '2020-10-16 use-log4brains')
    const table = screen.getByRole('table')
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.textContent).toContain('2020-10-16 use-log4brains')
  })
})
