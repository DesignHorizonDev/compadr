import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type {
  AcceptSuggestion,
  DriftReport,
  PlainSuggestion,
} from '@compadr/format'
import type { PlainSource } from '../assist.ts'
import type { AcceptDecisionRequest, DraftState } from '../drafts.ts'
import { DraftContext } from '../drafts/draft-context.tsx'
import type { ReportSource } from '../reports.ts'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { installModalDialog } from '../testing/dialog.ts'
import {
  makeCitedReport,
  makeDecision,
  makeFeatureReport,
  makeReport,
} from '../testing/report.ts'
import { decisionHistory, decisionPage, referenceSignals } from './decisions.ts'
import { DecisionsView } from './DecisionsView.tsx'

afterEach(cleanup)
beforeAll(installModalDialog)

const SEARCH = 'Search in numbers, titles, features and the text of the records'

/** The cell "Last check" of the code link that cites a target. */
function lastCheck(target: string): string | null {
  const row = within(screen.getByRole('table', { name: 'Code links' }))
    .getAllByRole('row')
    .find(candidate => candidate.textContent?.includes(target))!
  return within(row).getAllByRole('cell').at(-1)!.textContent
}

// The breadcrumb of the console leads back to the list: a button stands for
// it here.
function Controlled({ report }: { report: DriftReport }) {
  const [selected, setSelected] = useState<number>()
  return (
    <>
      {selected !== undefined && (
        <button type="button" onClick={() => setSelected(undefined)}>
          Back to the list
        </button>
      )}
      <DecisionsView
        report={report}
        selected={selected}
        onSelect={setSelected}
      />
    </>
  )
}

describe('decisionPage', () => {
  it('dates each code link and gives its worst drift', () => {
    const page = decisionPage(makeCitedReport(), 37)!
    expect(
      page.links.map(link => [link.reference.adrLine, link.level, link.title])
    ).toEqual([
      [75, 'order', 'Cited file changed since the citation'],
      [82, 'review', 'Cited line changed after its citation'],
      [90, 'broken', 'Cited line is beyond the end of the file'],
      [95, null, 'Symbol found in the code'],
    ])
    expect(page.citedBy).toEqual([
      { file: 'src/services/billing.ts', lines: [10, 44], inCode: true },
      { file: 'docs/guide.md', lines: [2], inCode: false },
    ])
    expect(decisionPage(makeCitedReport(), 99)).toBeUndefined()
  })

  it('gives the main decision, the replaced rules and the struck rules', () => {
    const report = makeFeatureReport()
    const detail = decisionPage(report, 7)!
    expect(detail.main).toBe(3)
    expect(detail.replaces.map(rule => rule.quote)).toEqual([
      'an invoice is sent on the first day of the month',
      'refunds are paid in cash',
    ])
    const main = decisionPage(report, 3)!
    expect(main.main).toBeNull()
    expect(main.marks).toEqual([
      [expect.objectContaining({ note: 'ADR-0007' })],
    ])
  })

  it('gives each entry of the history its own identifier', () => {
    const cited = makeCitedReport()
    // One symbol cited twice in a record, both checked in one commit.
    const report: DriftReport = {
      ...cited,
      references: cited.references.map(r =>
        r.decision === 37
          ? { ...r, text: 'charge', checkedAt: '2026-11-04T10:00:00Z' }
          : r
      ),
    }
    const ids = decisionHistory(report, 37).map(entry => entry.id)
    expect(ids.length).toBeGreaterThan(1)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('keeps the worst signal of each reference', () => {
    const signals = referenceSignals(makeCitedReport())
    expect(signals.get('0037:services/short.ts:400:1')?.level).toBe('broken')
    expect(signals.has('0036')).toBe(false)
  })
})

describe('DecisionsView', () => {
  it('labels the records named by their date with their date', async () => {
    const user = userEvent.setup()
    const report = makeReport(
      {},
      {
        decisions: [
          makeDecision(1, {
            name: '20200926-use-the-number',
            file: 'docs/adr/20200926-use-the-number.md',
            title: 'Use the number as its id',
            status: 'superseded',
            supersededBy: [2],
          }),
          makeDecision(2, {
            name: '20201016-use-the-slug',
            file: 'docs/adr/20201016-use-the-slug.md',
            title: 'Use the slug as its id',
          }),
        ],
      }
    )
    render(<Controlled report={report} />)
    expect(screen.getByText('2020-09-26')).toBeTruthy()
    expect(screen.queryByText(/ADR-000/)).toBeNull()
    await user.click(screen.getByRole('button', { name: /Use the number/ }))
    expect(screen.getByRole('article', { name: '2020-09-26' })).toBeTruthy()
    expect(screen.getByText('2020-10-16 replaces this decision')).toBeTruthy()
  })

  it('heads the page of a record that shares its day with its date and its title only', async () => {
    const user = userEvent.setup()
    const report = makeReport(
      {},
      {
        decisions: [
          makeDecision(1, {
            name: '20200925-use-markdown',
            file: 'docs/adr/20200925-use-markdown.md',
            title: 'Use Markdown',
          }),
          makeDecision(2, {
            name: '20200925-use-a-slug',
            file: 'docs/adr/20200925-use-a-slug.md',
            title: 'Use a slug',
          }),
        ],
      }
    )
    render(<Controlled report={report} />)
    await user.click(screen.getByRole('button', { name: /Use Markdown/ }))
    const page = screen.getByRole('article', {
      name: '2020-09-25 use-markdown',
    })
    expect(within(page).getByRole('heading', { level: 1 }).textContent).toBe(
      '2020-09-25 Use Markdown'
    )
  })

  it('names the folder it read when the repository has no decision', () => {
    render(<Controlled report={makeReport({ adrDir: 'docs/decisions' })} />)
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent ===
            'The folder docs/decisions holds no decision record at main.'
      )
    ).toBeTruthy()
    expect(
      screen.getByText('docs/decisions/0001-record-architecture-decisions.md')
    ).toBeTruthy()
    expect(screen.queryByText('No decision matches the search.')).toBeNull()
  })

  it('lists the proposed decisions that the code cites, and says it on their page', async () => {
    const user = userEvent.setup()
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37 ? { ...d, status: 'proposed', date: '2026-10-29' } : d
      ),
    }
    render(<Controlled report={report} />)
    const applied = within(
      screen.getByRole('region', { name: 'Proposed but applied 1' })
    )
    expect(applied.getAllByRole('listitem')).toHaveLength(1)
    expect(
      applied.getByText(
        /^Cited by 1 code file · proposed on Oct 29, 2026 · \d+ days? ago$/
      )
    ).toBeTruthy()

    await user.click(
      applied.getByRole('button', { name: 'Open the decision ADR-0037' })
    )
    const page = within(screen.getByRole('article', { name: 'ADR-0037' }))
    expect(
      page.getByText(
        /1 code file cites ADR-0037, and its status is still proposed/
      )
    ).toBeTruthy()
    expect(page.getByText('Proposed on')).toBeTruthy()
  })

  it('shows the recommendation on a proposed decision, and accepts it in the draft', async () => {
    const user = userEvent.setup()
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37 ? { ...d, status: 'proposed' } : d
      ),
    }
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
    const source = {
      recommendation: (id: string, decision: number) =>
        Promise.resolve(id === 'shop' && decision === 37 ? suggestion : null),
    } as unknown as ReportSource
    const draft = {
      name: 'console',
      repository: '/repo',
      baseReportId: 'shop',
      reportId: null,
      base: null,
      baseBranch: null,
      commits: [],
      drafts: [],
    } satisfies DraftState
    const sent: AcceptDecisionRequest[] = []
    const reject = () => Promise.reject(new Error('not in this test'))
    render(
      <DraftContext.Provider
        value={{
          draft,
          check: reject,
          anchor: reject,
          init: reject,
          actions: new Set(),
          validateRules: reject,
          feature: reject,
          accept: request => {
            sent.push(request)
            return Promise.resolve({
              ...draft,
              commits: [
                {
                  commit: 'a'.repeat(40),
                  subject: 'accept',
                  author: 'Ana',
                  authorEmail: 'ana@example.com',
                },
              ],
            })
          },
          showReport: () => {},
          selectDraft: () => {},
        }}
      >
        <DecisionsView
          report={report}
          selected={37}
          onSelect={() => {}}
          recommendationOf={{ source, id: 'shop' }}
        />
      </DraftContext.Provider>
    )
    const section = within(
      await screen.findByRole('region', { name: 'Recommended by a model' })
    )
    expect(section.getByText('Accept')).toBeTruthy()
    expect(
      section.getByText('Every charge goes through the provider')
    ).toBeTruthy()
    await user.click(
      section.getByRole('button', { name: 'Accept as recommended' })
    )
    expect(sent).toEqual([
      {
        decision: 37,
        recommendation: {
          recommendation: 'accept',
          model: 'compadr-assist-1',
          promptVersion: 'accept-1',
        },
      },
    ])
    // Without a server that says it is a local console, the text names no
    // machine, and the name of the draft reads as a name.
    const notice = section.getByText(
      (_, node) =>
        node?.tagName === 'P' &&
        (node.textContent ?? '').startsWith('Accepting adds a commit to the')
    )
    expect(notice.textContent).toContain(
      'Accepting adds a commit to the draft console: the status'
    )
    expect(notice.querySelector('code')?.textContent).toBe('console')
    expect(
      await section.findByText(
        (_, node) =>
          node?.tagName === 'P' &&
          /Added to the draft console, which now holds 1 commit/.test(
            node.textContent ?? ''
          )
      )
    ).toBeTruthy()
  })

  it('hides the button when the record changed after the recommendation', async () => {
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37
          ? { ...d, status: 'proposed', revisedAt: '2026-11-18T09:00:00Z' }
          : d
      ),
    }
    const suggestion = {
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
      explanation: 'The code applies it.',
      points: [],
      amendments: [],
    } satisfies AcceptSuggestion
    const source = {
      recommendation: () => Promise.resolve(suggestion),
    } as unknown as ReportSource
    render(
      <DecisionsView
        report={report}
        selected={37}
        onSelect={() => {}}
        recommendationOf={{ source, id: 'shop' }}
      />
    )
    expect(
      await screen.findByText(/after this recommendation\. Ask for a new/)
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Accept as recommended' })
    ).toBeNull()
  })

  it('gives the command that writes a recommendation when there is none', async () => {
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37 ? { ...d, status: 'proposed' } : d
      ),
    }
    const source = {
      recommendation: () => Promise.resolve(null),
    } as unknown as ReportSource
    render(
      <DecisionsView
        report={report}
        selected={37}
        onSelect={() => {}}
        recommendationOf={{ source, id: 'shop' }}
      />
    )
    expect(
      await screen.findByText(
        'compadr assist accept . --decision 37 --out <findings-dir>/shop.accept-37.json'
      )
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Accept as recommended' })
    ).toBeNull()
  })

  it('reads a decision in plain language once a person asks for it', async () => {
    const user = userEvent.setup()
    const version: PlainSuggestion = {
      kind: 'plain',
      schemaVersion: 1,
      status: 'suggested',
      provenance: {
        model: 'compadr-assist-1',
        promptVersion: 'plain-2',
        inputHash: 'd'.repeat(64),
        createdAt: '2026-11-17T10:00:00Z',
      },
      summary: 'Invoices go out once.\n\nA retry never charges twice.',
    }
    const asked: [string, number][] = []
    let answer: (value: PlainSuggestion) => void = () => {}
    const plain: PlainSource = {
      available: () => Promise.resolve(true),
      cached: () => Promise.resolve(null),
      read: (id, decision) => {
        asked.push([id, decision])
        return new Promise(done => (answer = done))
      },
    }
    render(
      <DecisionsView
        report={makeCitedReport()}
        selected={37}
        onSelect={() => {}}
        plainOf={{ source: plain, id: 'shop' }}
      />
    )
    const section = within(
      await screen.findByRole('region', { name: 'In plain language' })
    )
    expect(
      section.getByText(
        /The text of the record is sent to the assist service\./
      )
    ).toBeTruthy()
    await user.click(
      section.getByRole('button', { name: 'Read in plain language' })
    )
    // Nothing is sent before the confirmation in the dialog.
    expect(asked).toEqual([])
    const dialog = within(screen.getByRole('dialog'))
    expect(
      dialog.getByRole('heading', { name: 'Read ADR-0037 in plain language' })
    ).toBeTruthy()
    await user.click(
      dialog.getByRole('button', { name: 'Read in plain language' })
    )
    expect(
      section
        .getByRole('button', { name: 'Asking the assist service…' })
        .getAttribute('aria-busy')
    ).toBe('true')
    expect(asked).toEqual([['shop', 37]])
    answer(version)
    expect(await section.findByText('Invoices go out once.')).toBeTruthy()
    expect(section.getByText('A retry never charges twice.')).toBeTruthy()
    expect(
      section.getByText(/compadr-assist-1 \(plain-2\) wrote this version on/)
    ).toBeTruthy()
    expect(section.getByText(/the record stays the reference/)).toBeTruthy()
    expect(section.queryByRole('button')).toBeNull()
    cleanup()

    // A version kept shows at once, and a failure says why.
    render(
      <DecisionsView
        report={makeCitedReport()}
        selected={37}
        onSelect={() => {}}
        plainOf={{
          source: { ...plain, cached: () => Promise.resolve(version) },
          id: 'shop',
        }}
      />
    )
    expect(await screen.findByText('Invoices go out once.')).toBeTruthy()
    cleanup()
    render(
      <DecisionsView
        report={makeCitedReport()}
        selected={37}
        onSelect={() => {}}
        plainOf={{
          source: {
            ...plain,
            read: () => Promise.reject(new Error('the service answered 503')),
          },
          id: 'shop',
        }}
      />
    )
    await user.click(
      await screen.findByRole('button', { name: 'Read in plain language' })
    )
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Read in plain language',
      })
    )
    expect((await screen.findByRole('alert')).textContent).toBe(
      'No version: the service answered 503'
    )
    cleanup()

    // A record that never leaves the repository has no button.
    render(
      <DecisionsView
        report={makeCitedReport()}
        selected={37}
        onSelect={() => {}}
        plainOf={{
          source: { ...plain, cached: () => Promise.resolve('excluded') },
          id: 'shop',
        }}
      />
    )
    expect(
      await screen.findByText(/This record stays in the repository/)
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Read in plain language' })
    ).toBeNull()
  })

  it('shows no list when no proposed decision is cited by the code', () => {
    render(<Controlled report={makeCitedReport()} />)
    expect(
      screen.queryByRole('region', { name: 'Proposed but applied' })
    ).toBeNull()
  })

  it('heads the page with the status, the state of the links and the dates once', async () => {
    const user = userEvent.setup()
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37
          ? {
              ...d,
              status: 'proposed',
              rawStatus: 'Proposed (2026-10-29)',
              date: '2026-10-29',
            }
          : d
      ),
    }
    render(<Controlled report={report} />)
    await user.click(screen.getByRole('button', { name: /Payment provider/ }))
    const page = within(screen.getByRole('article', { name: 'ADR-0037' }))
    const meta = page.getByRole('heading', { level: 1 }).nextElementSibling!
    // The status leaves the date to its own line, which shows once.
    expect([...meta.children].map(child => child.textContent)).toEqual([
      'Proposed',
      '✗ 1 broken link',
      'Proposed on Oct 29, 2026',
    ])
    expect(page.getAllByText(/Oct 29, 2026/)).toHaveLength(2)
    // The banner names its kind and its role.
    expect(page.getByText('Applied by the code')).toBeTruthy()
    // Without a draft, the page offers no acceptance and no sentence on it.
    expect(
      page.queryByText(/Accepting adds one commit to the draft/)
    ).toBeNull()
    // The tabs count what each one lists: links to check, and files.
    expect(
      page.getAllByRole('tab').map(candidate => candidate.textContent)
    ).toEqual([
      'Decision',
      'Code links 2 to check',
      'Cited by 2 files',
      'History 0',
    ])
    // The summary of the links folds the legend of the levels.
    expect(page.getByText('What the levels mean')).toBeTruthy()
  })

  it('finds the decisions whose whole file holds the search, as the server says', async () => {
    const user = userEvent.setup()
    const asked: string[] = []
    const source = {
      searchDecisions: (_id: string, text: string) => {
        asked.push(text)
        // The server finds the word in the file of ADR-0027 only.
        return Promise.resolve(text === 'zebra' ? [27] : [])
      },
    } as unknown as ReportSource
    render(
      <DecisionsView
        report={makeCitedReport()}
        selected={undefined}
        onSelect={() => {}}
        searchOf={{ source, id: 'shop' }}
      />
    )
    const table = () => within(screen.getByRole('table', { name: 'Decisions' }))
    expect(screen.getByText('5 of 5 decisions')).toBeTruthy()
    await user.type(screen.getByRole('searchbox', { name: SEARCH }), 'zebra')
    // The text of the report does not hold the word: the page waits for the
    // server, then shows the decision that it found.
    expect(await screen.findByText('1 of 5 decisions')).toBeTruthy()
    expect(table().getByText('Storage')).toBeTruthy()
    expect(asked).toEqual(['zebra'])
  })

  it('keeps its own search when the server does not search the files', async () => {
    const user = userEvent.setup()
    const source = {
      searchDecisions: () => Promise.resolve(null),
    } as unknown as ReportSource
    render(
      <DecisionsView
        report={makeCitedReport()}
        selected={undefined}
        onSelect={() => {}}
        searchOf={{ source, id: 'shop' }}
      />
    )
    await user.type(screen.getByRole('searchbox', { name: SEARCH }), 'payment')
    expect(screen.getByText('1 of 5 decisions')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('stacks its rows on a narrow screen, each cell after its column', () => {
    render(<Controlled report={makeCitedReport()} />)
    const table = screen.getByRole('table', { name: 'Decisions' })
    expect(table.className).toBe('ui-table-grid ui-table-stack')
    const cells = within(within(table).getAllByRole('row')[1]!).getAllByRole(
      'cell'
    )
    expect(cells[0]!.getAttribute('data-label')).toBeNull()
    expect(cells[1]!.getAttribute('data-label')).toBe('Status')
  })

  it('filters the list by status, state and feature', async () => {
    const user = userEvent.setup()
    render(<Controlled report={makeCitedReport()} />)
    const rows = () =>
      within(screen.getByRole('table', { name: 'Decisions' })).getAllByRole(
        'row'
      )
    await user.selectOptions(screen.getByLabelText('Filter by state'), 'Broken')
    expect(screen.getByText('4 of 5 decisions')).toBeTruthy()
    await user.selectOptions(screen.getByLabelText('Filter by state'), '')
    await user.selectOptions(
      screen.getByLabelText('Filter by status'),
      'Superseded'
    )
    expect(rows()).toHaveLength(1 + 1)
    await user.selectOptions(screen.getByLabelText('Filter by status'), '')
    // This report groups no decision in a feature.
    const feature =
      screen.getByLabelText<HTMLSelectElement>('Filter by feature')
    expect([...feature.options].map(option => option.text)).toEqual([
      'Any feature',
      'None',
    ])
  })

  it('names the date of the report, or the last check that the portal gives', () => {
    const report = makeCitedReport()
    const { rerender } = render(
      <DecisionsView report={report} selected={undefined} onSelect={() => {}} />
    )
    expect(screen.getByText('Report of Nov 2, 2026')).toBeTruthy()
    rerender(
      <DecisionsView
        report={report}
        selected={undefined}
        onSelect={() => {}}
        checkedAt="2026-12-08T10:00:00Z"
      />
    )
    expect(screen.getByText('Checked Dec 8, 2026')).toBeTruthy()
  })

  it('leaves out of Proposed but applied a decision that the draft accepts', async () => {
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37 ? { ...d, status: 'proposed', date: '2026-10-29' } : d
      ),
    }
    const accepted: DriftReport = {
      ...report,
      decisions: report.decisions.map(d =>
        d.number === 37 ? { ...d, status: 'accepted' } : d
      ),
    }
    const reject = () => Promise.reject(new Error('not in this test'))
    render(
      <DraftContext.Provider
        value={{
          draft: {
            name: 'console',
            repository: '/repo',
            baseReportId: 'shop',
            reportId: 'shop--draft.1',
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
          actions: new Set(['accepts'] as const),
          showReport: () => {},
          selectDraft: () => {},
        }}
      >
        <DecisionsView
          report={report}
          selected={undefined}
          onSelect={() => {}}
          draftReports={{ get: () => Promise.resolve(accepted) }}
        />
      </DraftContext.Provider>
    )
    const card = await screen.findByRole('region', {
      name: 'Proposed but applied 0',
    })
    expect(within(card).queryByRole('listitem')).toBeNull()
    // The card of the proposed decisions counts as the list does.
    expect(screen.getByRole('button', { name: /^Proposed/ }).textContent).toBe(
      'Proposed 1 0 already applied by the code\u00a0· 1 accepted in the draft'
    )
    expect(card.textContent).toContain(
      'The draft console accepts 1 more decision of this list.'
    )
  })

  it('searches the decisions and opens one with its links', async () => {
    const user = userEvent.setup()
    render(<Controlled report={makeCitedReport()} />)
    expect(screen.getAllByRole('row')).toHaveLength(1 + 5)
    await user.type(screen.getByRole('searchbox', { name: SEARCH }), 'payment')
    expect(screen.getAllByRole('row')).toHaveLength(1 + 1)

    await user.click(screen.getByRole('button', { name: /Payment provider/ }))
    const page = within(screen.getByRole('article', { name: 'ADR-0037' }))
    expect(page.getByRole('heading', { level: 1 }).textContent).toBe(
      'ADR-0037 Payment provider'
    )
    // The page opens on the text of the decision, beside its facts.
    expect(
      page.getByRole('tab', { name: 'Decision' }).getAttribute('aria-selected')
    ).toBe('true')
    expect(page.getByRole('region', { name: 'Decision' })).toBeTruthy()
    expect(page.getByRole('region', { name: 'Facts' })).toBeTruthy()

    // The links open on those to check, the worst first.
    await user.click(page.getByRole('tab', { name: /^Code links/ }))
    const links = within(page.getByRole('table', { name: 'Code links' }))
    expect(links.getAllByRole('row')).toHaveLength(1 + 2)
    await user.click(page.getByRole('button', { name: 'All 4' }))
    expect(links.getAllByRole('row')).toHaveLength(1 + 4)
    expect(links.getByText('services/billing.ts:116')).toBeTruthy()

    await user.click(page.getByRole('tab', { name: /^Cited by/ }))
    const cited = within(
      page.getByRole('table', { name: 'Files that cite the decision' })
    )
    expect(cited.getByText('10, 44')).toBeTruthy()
    // The files of the code show first, then the documentation on its chip.
    expect(cited.queryByText('Documentation')).toBeNull()
    await user.click(page.getByRole('button', { name: /^Documentation/ }))
    expect(cited.getByText('Documentation')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Back to the list' }))
    expect(screen.getAllByRole('row')).toHaveLength(1 + 1)
  })

  it('gives the command that records checked references', async () => {
    const user = userEvent.setup()
    render(<Controlled report={makeCitedReport()} />)
    await user.click(screen.getByRole('button', { name: /Payment provider/ }))
    await user.click(screen.getByRole('tab', { name: /^Code links/ }))
    await user.click(screen.getByRole('button', { name: 'All 4' }))
    // The links to review or to reorder can be checked; the others not.
    const boxes = screen.getAllByRole('checkbox', { name: /^Select services/ })
    expect(boxes).toHaveLength(2)
    await user.click(boxes[1]!)
    await user.click(boxes[0]!)
    expect(
      screen.getByText(
        "compadr mark-checked . --ref 'main' --reference 0037:services/billing.ts:116:1 --reference 0037:services/search.ts:20:1 --open-pr"
      )
    ).toBeTruthy()
  })

  it('opens the links that the banner names', async () => {
    const user = userEvent.setup()
    render(<Controlled report={makeCitedReport()} />)
    await user.click(screen.getByRole('button', { name: /Payment provider/ }))
    expect(screen.getByText('1 link no longer matches the code')).toBeTruthy()
    await user.click(
      screen.getByRole('button', { name: 'Show the broken links' })
    )
    expect(
      screen
        .getByRole('tab', { name: /^Code links/ })
        .getAttribute('aria-selected')
    ).toBe('true')
    expect(
      screen
        .getByRole('button', { name: /^To repair/ })
        .getAttribute('aria-pressed')
    ).toBe('true')
    const rows = within(
      screen.getByRole('table', { name: 'Code links' })
    ).getAllByRole('row')
    expect(rows).toHaveLength(1 + 1)
    expect(rows[1]!.textContent).toContain('Cited line is beyond the end')
  })

  it('accepts a proposed decision that the code applies from the banner', async () => {
    const user = userEvent.setup()
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37 ? { ...d, status: 'proposed' } : d
      ),
    }
    const draft = {
      name: 'console',
      repository: '/repo',
      baseReportId: 'shop',
      reportId: null,
      base: null,
      baseBranch: null,
      commits: [],
      drafts: [],
    } satisfies DraftState
    const sent: AcceptDecisionRequest[] = []
    let opened = 0
    const reject = () => Promise.reject(new Error('not in this test'))
    const value = (actions: Set<'accepts'>) => ({
      draft,
      check: reject,
      anchor: reject,
      init: reject,
      actions,
      validateRules: reject,
      feature: reject,
      accept: (request: AcceptDecisionRequest) => {
        sent.push(request)
        return Promise.resolve({
          ...draft,
          commits: [
            {
              commit: 'a'.repeat(40),
              subject: 'accept',
              author: 'Ana',
              authorEmail: 'ana@example.com',
            },
          ],
        })
      },
      showReport: () => {},
      selectDraft: () => {},
    })
    const view = (actions: Set<'accepts'>) => (
      <DraftContext.Provider value={value(actions)}>
        <DecisionsView
          report={report}
          selected={37}
          onSelect={() => {}}
          onOpenDraft={() => (opened += 1)}
        />
      </DraftContext.Provider>
    )
    // A draft that refuses acceptance leaves the button out.
    const { rerender } = render(view(new Set()))
    expect(
      screen.getByText('The code already applies this decision')
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Accept the decision' })
    ).toBeNull()

    rerender(view(new Set(['accepts'])))
    await user.click(
      screen.getByRole('button', { name: 'Accept the decision' })
    )
    expect(sent).toEqual([{ decision: 37 }])
    expect(
      await screen.findByRole('heading', {
        name: 'Accepted in the draft console',
      })
    ).toBeTruthy()
    expect(screen.getByText(/The draft now holds 1 commit\./)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Open the draft' }))
    expect(opened).toBe(1)
  })

  it('does not offer again a decision that the draft already accepts, after a reload', async () => {
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37 ? { ...d, status: 'proposed' } : d
      ),
    }
    // The draft already holds a commit from an earlier visit of the page.
    const draft = {
      name: 'console',
      repository: '/repo',
      baseReportId: 'shop',
      reportId: 'shop--draft.console',
      base: 'c'.repeat(40),
      baseBranch: 'main',
      commits: [
        {
          commit: 'a'.repeat(40),
          subject: 'accept',
          author: 'Ana',
          authorEmail: 'ana@example.com',
        },
      ],
      drafts: [],
    } satisfies DraftState
    const reject = () => Promise.reject(new Error('not in this test'))
    const value = {
      draft,
      check: reject,
      anchor: reject,
      init: reject,
      accept: reject,
      validateRules: reject,
      feature: reject,
      actions: new Set(['accepts'] as const),
      showReport: () => {},
      selectDraft: () => {},
    }
    const asked: string[] = []
    const view = (tip: DriftReport) => (
      <DraftContext.Provider value={value}>
        <DecisionsView
          report={report}
          selected={37}
          onSelect={() => {}}
          draftReports={{
            get: id => {
              asked.push(id)
              return Promise.resolve(tip)
            },
          }}
        />
      </DraftContext.Provider>
    )

    // In the report of the draft, the decision is accepted.
    const { unmount } = render(view(cited))
    expect(
      await screen.findByRole('heading', {
        name: 'Accepted in the draft console',
      })
    ).toBeTruthy()
    expect(screen.getByText(/The draft now holds 1 commit\./)).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Accept the decision' })
    ).toBeNull()
    expect(
      screen.queryByText('The code already applies this decision')
    ).toBeNull()
    expect(asked).toEqual(['shop--draft.console'])
    unmount()

    // A draft whose commits leave the decision proposed keeps the step.
    render(view(report))
    await Promise.resolve()
    expect(
      await screen.findByRole('button', { name: 'Accept the decision' })
    ).toBeTruthy()
    expect(screen.queryByText('Accepted in the draft console')).toBeNull()
  })

  it('offers no acceptance while the report of the draft loads', async () => {
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37 ? { ...d, status: 'proposed' } : d
      ),
    }
    const commit = (n: number) => ({
      commit: String(n).repeat(40),
      subject: 'a correction',
      author: 'Ana',
      authorEmail: 'ana@example.com',
    })
    const draftAt = (reportId: string, commits: number) =>
      ({
        name: 'console',
        repository: '/repo',
        baseReportId: 'shop',
        reportId,
        base: 'c'.repeat(40),
        baseBranch: 'main',
        commits: Array.from({ length: commits }, (_, i) => commit(i + 1)),
        drafts: [],
      }) satisfies DraftState
    const reject = () => Promise.reject(new Error('not in this test'))
    // Each read of a report of the draft waits until the test answers it.
    const pending = new Map<string, (report: DriftReport) => void>()
    const draftReports: Pick<ReportSource, 'get'> = {
      get: (id: string) =>
        new Promise<DriftReport>(resolve => pending.set(id, resolve)),
    }
    const view = (draft: DraftState) => (
      <DraftContext.Provider
        value={{
          draft,
          check: reject,
          anchor: reject,
          init: reject,
          accept: reject,
          validateRules: reject,
          feature: reject,
          actions: new Set(['accepts'] as const),
          showReport: () => {},
          selectDraft: () => {},
        }}
      >
        <DecisionsView
          report={report}
          selected={37}
          onSelect={() => {}}
          draftReports={draftReports}
        />
      </DraftContext.Provider>
    )

    const { rerender } = render(view(draftAt('shop--draft.1', 1)))
    // The page shows no step while it reads the draft.
    expect(screen.getByText('Loading the draft…')).toBeTruthy()
    expect(
      screen.queryByText('The code already applies this decision')
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Accept the decision' })
    ).toBeNull()
    // The draft leaves the decision proposed: the page offers the step.
    pending.get('shop--draft.1')!(report)
    expect(
      await screen.findByRole('button', { name: 'Accept the decision' })
    ).toBeTruthy()

    // Another page adds a commit: the tip of the draft has a new report.
    rerender(view(draftAt('shop--draft.2', 2)))
    expect(
      screen.queryByRole('button', { name: 'Accept the decision' })
    ).toBeNull()
    // In that report, the decision is accepted.
    pending.get('shop--draft.2')!(cited)
    expect(
      await screen.findByRole('heading', {
        name: 'Accepted in the draft console',
      })
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Accept the decision' })
    ).toBeNull()

    // A report of the draft that cannot be read leaves the step offered.
    draftReports.get = () => Promise.reject(new Error('unreadable'))
    rerender(view(draftAt('shop--draft.3', 3)))
    expect(
      await screen.findByRole('button', { name: 'Accept the decision' })
    ).toBeTruthy()
  })

  it('shows the whole file of the decision when the server serves it', async () => {
    const user = userEvent.setup()
    const asked: [string, number][] = []
    const source = {
      decisionFile: (id: string, decision: number) => {
        asked.push([id, decision])
        return Promise.resolve(
          decision === 37
            ? {
                path: 'docs/adr/0037-payment-provider.md',
                commit: 'b'.repeat(40),
                text: '# ADR-0037 Payment provider\n\nThe whole record.\n',
              }
            : null
        )
      },
    } as unknown as ReportSource
    const { rerender } = render(
      <DecisionsView
        report={makeCitedReport()}
        selected={37}
        onSelect={() => {}}
        fileOf={{ source, id: 'shop' }}
      />
    )
    const card = within(
      await screen.findByRole('region', { name: 'Record file' })
    )
    expect(card.getByText('docs/adr/0037-payment-provider.md')).toBeTruthy()
    await user.click(card.getByText('Show the whole file'))
    expect(card.getByText(/The whole record\./)).toBeTruthy()
    expect(asked).toEqual([['shop', 37]])

    // A decision whose file the server does not serve has no card.
    rerender(
      <DecisionsView
        report={makeCitedReport()}
        selected={27}
        onSelect={() => {}}
        fileOf={{ source, id: 'shop' }}
      />
    )
    await screen.findByRole('article', { name: 'ADR-0027' })
    await Promise.resolve()
    expect(screen.queryByRole('region', { name: 'Record file' })).toBeNull()
    expect(asked).toEqual([
      ['shop', 37],
      ['shop', 27],
    ])
  })

  it('names the links whose cited lines changed, and reopens a filter on each click', async () => {
    const user = userEvent.setup()
    const cited = makeCitedReport()
    // Without its broken link, the decision has links to review only.
    const report: DriftReport = {
      ...cited,
      signals: cited.signals.filter(
        signal => !('reference' in signal) || signal.level !== 'broken'
      ),
      decisions: cited.decisions.map(d =>
        d.number === 37 ? { ...d, date: '2026-10-01' } : d
      ),
    }
    render(<Controlled report={report} />)
    await user.click(screen.getByRole('button', { name: /Payment provider/ }))
    expect(screen.getByText('Decided on')).toBeTruthy()
    expect(
      screen.getByText(/^The cited lines of \d+ links? changed$/)
    ).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Review the links' }))
    const pressed = (name: RegExp) =>
      screen.getByRole('button', { name }).getAttribute('aria-pressed')
    expect(pressed(/^To review/)).toBe('true')
    await user.click(screen.getByRole('button', { name: /^All/ }))
    expect(pressed(/^To review/)).toBe('false')
    await user.click(screen.getByRole('button', { name: 'Review the links' }))
    expect(pressed(/^To review/)).toBe('true')
  })

  it('keeps the next step that a check to the draft did not do', async () => {
    const user = userEvent.setup()
    const draft = {
      name: 'console',
      repository: '/repo',
      baseReportId: 'shop',
      reportId: null,
      base: null,
      baseBranch: null,
      commits: [],
      drafts: [],
    } satisfies DraftState
    const reject = () => Promise.reject(new Error('not in this test'))
    render(
      <DraftContext.Provider
        value={{
          draft,
          check: () =>
            Promise.resolve({
              ...draft,
              commits: [
                {
                  commit: 'a'.repeat(40),
                  subject: 'check',
                  author: 'Ana',
                  authorEmail: 'ana@example.com',
                },
              ],
            }),
          anchor: reject,
          init: reject,
          accept: reject,
          actions: new Set(['checks']),
          validateRules: reject,
          feature: reject,
          showReport: () => {},
          selectDraft: () => {},
        }}
      >
        <DecisionsView
          report={makeCitedReport()}
          selected={37}
          onSelect={() => {}}
        />
      </DraftContext.Provider>
    )
    await user.click(screen.getByRole('tab', { name: /^Code links/ }))
    await user.click(
      screen.getAllByRole('checkbox', { name: /^Select services/ })[0]!
    )
    await user.click(screen.getByRole('button', { name: 'Mark as checked' }))
    expect(
      await screen.findByRole('heading', { name: 'Added to the draft console' })
    ).toBeTruthy()
    // The broken link still needs a repair: its banner stays.
    expect(screen.getByText('1 link no longer matches the code')).toBeTruthy()
  })

  it('says when a card selects no decision, apart from a search that finds none', async () => {
    const user = userEvent.setup()
    // No decision of this report is proposed.
    render(<Controlled report={makeCitedReport()} />)
    const cards = within(screen.getByRole('group', { name: 'Show' }))
    await user.click(cards.getByRole('button', { name: /Proposed/ }))
    expect(screen.getByText('No decision is proposed.')).toBeTruthy()
    await user.click(cards.getByRole('button', { name: /All decisions/ }))
    await user.type(screen.getByLabelText(SEARCH), 'zzz')
    expect(screen.getByText('No decision matches the search.')).toBeTruthy()
  })

  it('filters the list from its cards and searches the text of the decisions', async () => {
    const user = userEvent.setup()
    const cited = makeCitedReport()
    const report: DriftReport = {
      ...cited,
      decisions: cited.decisions.map(d =>
        d.number === 37
          ? { ...d, status: 'proposed' }
          : d.number === 27
            ? {
                ...d,
                text: {
                  relations: [],
                  sections: [
                    {
                      heading: null,
                      line: 5,
                      markdown: 'Files go to object storage with replication.',
                    },
                  ],
                },
              }
            : d
      ),
    }
    render(<Controlled report={report} />)
    const cards = within(screen.getByRole('group', { name: 'Show' }))
    expect(
      cards.getAllByRole('button').map(button => button.textContent)
    ).toEqual([
      'All decisions 5 No feature',
      'In force 3 Accepted and not replaced',
      'Proposed 1 1 already applied by the code',
      // A link in review order raises no alert: its decision is not counted.
      'With drift 4 4 broken\u00a0· 0 to review\u00a0· 1 review order',
    ])
    const table = () => within(screen.getByRole('table', { name: 'Decisions' }))
    expect(table().getAllByRole('row')).toHaveLength(1 + 5)

    await user.click(cards.getByRole('button', { name: /Proposed/ }))
    expect(
      cards
        .getByRole('button', { name: /Proposed/ })
        .getAttribute('aria-pressed')
    ).toBe('true')
    expect(table().getAllByRole('row')).toHaveLength(1 + 1)
    expect(table().getByText('Payment provider')).toBeTruthy()

    // The search covers the text of a decision, beyond its title.
    await user.click(cards.getByRole('button', { name: /All decisions/ }))
    const words = 'replication'
    await user.type(screen.getByLabelText(SEARCH), words)
    expect(table().getAllByRole('row')).toHaveLength(1 + 1)
    expect(table().getByText('Storage')).toBeTruthy()

    // The search and the card are the same when a person comes back.
    await user.click(table().getByRole('button', { name: /Storage/ }))
    await user.click(screen.getByRole('button', { name: 'Back to the list' }))
    expect(
      screen.getByRole<HTMLInputElement>('searchbox', {
        name: SEARCH,
      }).value
    ).toBe(words)
  })

  it('starts the page of another decision afresh', async () => {
    const user = userEvent.setup()
    render(<Controlled report={makeCitedReport()} />)
    await user.click(screen.getByRole('button', { name: /Old storage/ }))
    await user.click(screen.getByRole('tab', { name: /^History/ }))
    // The banner stays above every tab and leads to the replacing decision.
    await user.click(screen.getByRole('button', { name: 'Open ADR-0027' }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(
      /^ADR-0027/
    )
    expect(
      screen
        .getByRole('tab', { name: 'Decision' })
        .getAttribute('aria-selected')
    ).toBe('true')
  })

  it('shows the commits of the record and the checks in History', async () => {
    const user = userEvent.setup()
    const report = makeCitedReport()
    const cited = {
      ...report,
      decisions: report.decisions.map(d =>
        d.number === 37
          ? {
              ...d,
              history: [
                {
                  commit: 'a'.repeat(40),
                  date: '2026-10-04T20:46:49Z',
                  subject: 'docs(adr): payment provider',
                },
              ],
            }
          : d
      ),
      references: report.references.map(r =>
        r.id === '0037:services/search.ts:20:1'
          ? { ...r, checkedAt: '2026-11-04T09:12:00Z' }
          : r
      ),
    }
    render(<Controlled report={cited} />)
    await user.click(screen.getByRole('button', { name: /Payment provider/ }))
    await user.click(screen.getByRole('tab', { name: /^Code links/ }))
    expect(lastCheck('services/search.ts:20')).toBe('Nov 4, 2026')
    await user.click(screen.getByRole('tab', { name: /^History/ }))
    const rows = within(
      screen.getByRole('table', { name: 'History of the record' })
    ).getAllByRole('row')
    expect(rows.map(row => row.textContent)).toEqual([
      'Date↓EventBy',
      'Nov 4, 2026✓ Checked services/search.ts:20–',
      'Oct 4, 2026docs(adr): payment provider aaaaaaaa–',
    ])
  })

  it('names who decided, who wrote the commits and who checked', async () => {
    const user = userEvent.setup()
    const report = makeCitedReport()
    const cited = {
      ...report,
      decisions: report.decisions.map(d =>
        d.number === 37
          ? {
              ...d,
              attribution: {
                names: ['Ana Martin', 'Bo Lee'],
                source: 'declared' as const,
              },
              history: [
                {
                  commit: 'a'.repeat(40),
                  date: '2026-10-04T20:46:49Z',
                  subject: 'docs(adr): payment provider',
                  author: 'Bo Lee',
                },
              ],
            }
          : d
      ),
      references: report.references.map(r =>
        r.id === '0037:services/search.ts:20:1'
          ? {
              ...r,
              checkedAt: '2026-11-04T09:12:00Z',
              checkedBy: { names: ['Chloé Durand'], source: 'commit' as const },
            }
          : r
      ),
    }
    render(<Controlled report={cited} />)
    await user.click(screen.getByRole('button', { name: /Payment provider/ }))
    expect(screen.getByText('Decided by')).toBeTruthy()
    expect(screen.getByText('Ana Martin, Bo Lee')).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: /^Code links/ }))
    expect(lastCheck('services/search.ts:20')).toBe(
      'Nov 4, 2026by Chloé Durand (commit author)'
    )
    await user.click(screen.getByRole('tab', { name: /^History/ }))
    const rows = within(
      screen.getByRole('table', { name: 'History of the record' })
    ).getAllByRole('row')
    expect(rows.map(row => row.textContent)).toEqual([
      'Date↓EventBy',
      'Nov 4, 2026✓ Checked services/search.ts:20Chloé Durand (commit author)',
      'Oct 4, 2026docs(adr): payment provider aaaaaaaaBo Lee',
    ])
  })

  it('links the pull request that approved a record or a check', async () => {
    const user = userEvent.setup()
    const report = makeCitedReport()
    const pullRequest = {
      number: 12,
      title: 'Choose the payment provider',
      url: 'https://github.com/acme/shop/pull/12',
    }
    const cited = {
      ...report,
      decisions: report.decisions.map(d =>
        d.number === 37
          ? {
              ...d,
              attribution: {
                names: ['ana'],
                source: 'pull-request' as const,
                commit: 'b'.repeat(40),
                pullRequest: { ...pullRequest, role: 'approved' as const },
              },
            }
          : d
      ),
      references: report.references.map(r =>
        r.id === '0037:services/search.ts:20:1'
          ? {
              ...r,
              checkedAt: '2026-11-04T09:12:00Z',
              checkedBy: {
                names: ['bo'],
                source: 'pull-request' as const,
                commit: 'c'.repeat(40),
                pullRequest: { ...pullRequest, role: 'merged' as const },
              },
            }
          : r
      ),
    }
    render(<Controlled report={cited} />)
    await user.click(screen.getByRole('button', { name: /Payment provider/ }))
    expect(screen.getByText('Approved by')).toBeTruthy()
    expect(screen.getByText(/^ana \(pull request/).textContent).toBe(
      'ana (pull request #12)'
    )
    expect(screen.getByRole('link', { name: '#12' }).getAttribute('href')).toBe(
      pullRequest.url
    )
    await user.click(screen.getByRole('tab', { name: /^Code links/ }))
    expect(screen.getByRole('link', { name: '#12' }).getAttribute('href')).toBe(
      pullRequest.url
    )
    expect(lastCheck('services/search.ts:20')).toBe(
      'Nov 4, 2026by bo (merged #12)'
    )
  })

  it('leads from a superseded decision to its successor', async () => {
    const user = userEvent.setup()
    render(<Controlled report={makeCitedReport()} />)
    await user.click(screen.getByRole('button', { name: /Old storage/ }))
    await user.click(screen.getByRole('button', { name: 'ADR-0027' }))
    expect(screen.getByRole('article', { name: 'ADR-0027' })).toBeTruthy()
  })
})

describe('the empty Decisions page', () => {
  const reject = () => Promise.reject(new Error('not in this test'))
  const empty = {
    ...makeReport({}, { decisions: [] }),
    signals: [
      {
        id: 'u1',
        decision: 3,
        type: 'unknown-decision-cited',
        level: 'broken',
        file: 'src/a.ts',
        line: 1,
      },
    ],
  } as unknown as DriftReport
  const context = (over: object) => ({
    draft: null,
    check: reject,
    anchor: reject,
    init: reject,
    accept: reject,
    validateRules: reject,
    feature: reject,
    actions: new Set(['init'] as const),
    showReport: () => {},
    selectDraft: () => {},
    ...over,
  })

  it('offers the step of a first record, with the choice of its start', async () => {
    const asked: unknown[] = []
    let opened = false
    render(
      <DraftContext.Provider
        value={context({
          init: (id: string, request: unknown) => {
            asked.push([id, request])
            return Promise.resolve({} as DraftState)
          },
        })}
      >
        <DecisionsView
          report={empty}
          reportId="shop"
          selected={undefined}
          onSelect={() => {}}
          onOpenDraft={() => {
            opened = true
          }}
        />
      </DraftContext.Provider>
    )
    expect(screen.getByText('No decision record yet')).toBeTruthy()
    const select = screen.getByRole('combobox', { name: 'Start from' })
    expect(
      within(select).getByRole('option', {
        name: 'ADR-0003, cited once by the code without a record',
      })
    ).toBeTruthy()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Write the first record' }))
    expect(asked).toEqual([
      ['shop', { kind: 'template', start: { number: 3 } }],
    ])
    expect(opened).toBe(true)
  })

  it('names the draft that holds the first record instead', async () => {
    const draft = {
      name: 'console',
      repository: '/repo',
      baseReportId: 'shop',
      reportId: 'shop--draft.console',
      base: null,
      baseBranch: null,
      commits: [],
      drafts: [],
    } satisfies DraftState
    render(
      <DraftContext.Provider value={context({ draft })}>
        <DecisionsView
          report={empty}
          reportId="shop"
          selected={undefined}
          onSelect={() => {}}
          onOpenDraft={() => {}}
          draftReports={{
            get: () =>
              Promise.resolve(makeReport({}, { decisions: [makeDecision(3)] })),
          }}
        />
      </DraftContext.Provider>
    )
    const open = await screen.findByRole('button', { name: 'Open the draft' })
    expect(open.parentElement?.textContent).toContain(
      'The draft console holds the first record of this repository.'
    )
    expect(screen.queryByRole('combobox', { name: 'Start from' })).toBeNull()
  })

  it('offers nothing to write when the server writes no first record', () => {
    render(
      <DraftContext.Provider value={context({ actions: new Set() })}>
        <DecisionsView
          report={empty}
          reportId="shop"
          selected={undefined}
          onSelect={() => {}}
        />
      </DraftContext.Provider>
    )
    expect(screen.getByText('No decision record yet')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /first record/ })).toBeNull()
  })
})
