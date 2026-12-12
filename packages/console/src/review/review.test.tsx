import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CodeReference, Decision, DriftReport } from '@compadr/format'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type {
  DraftDecisionOutcome,
  DraftDecisionSource,
  KeptDraft,
} from '../assist.ts'
import type { ReportSource } from '../reports.ts'
import type {
  BranchChange,
  ReviewBase,
  ReviewSource,
  ReviewSummary,
} from '../reviews.ts'
import { installModalDialog } from '../testing/dialog.ts'
import { makeDecision, makeReport } from '../testing/report.ts'
import { HintsContext } from '../hints.tsx'
import { reviewCommands, shellQuote } from './commands.ts'
import { reviewPage } from './overlaps.ts'
import { ReviewsView } from './ReviewsView.tsx'
import { LocalCommandsContext } from '../ui/index.ts'

afterEach(cleanup)
beforeAll(installModalDialog)

/** Confirms the draft in the dialog that the button of a branch opened. */
const confirmDraft = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Suggest the record' }))

const text = (markdown: string): Decision['text'] => ({
  relations: [],
  sections: [{ heading: null, line: 10, markdown }],
})

function cites(decision: number, path: string): CodeReference {
  return {
    kind: 'path',
    id: `${decision}:${path}:1`,
    decision,
    adrLine: 12,
    column: 1,
    text: path,
    citedAt: null,
    path,
    lines: null,
    resolvedPaths: [path],
    anchor: null,
  }
}

function branchReport(): DriftReport {
  return makeReport(
    { ref: 'refs/heads/feat/reply-to' },
    {
      decisions: [
        makeDecision(16, { title: 'Grouped mails' }),
        makeDecision(20, { title: 'Mail templates' }),
        makeDecision(53, {
          title: 'Reply address of mails',
          status: 'proposed',
          rawStatus: 'Proposed',
          text: text('Set `Reply-To` when a contact exists.'),
        }),
        makeDecision(30, {
          title: 'Old sender',
          status: 'superseded',
          text: text('Uses `Reply-To`.'),
        }),
        makeDecision(41, { title: 'Sender', text: text('See `mail.ts`.') }),
        makeDecision(58, {
          title: 'Reply address of team mails',
          status: 'proposed',
          rawStatus: 'Proposed',
          amends: [20],
          text: text(
            'A team mail carries the `Reply-To` of its author. See `mail.ts`.'
          ),
        }),
      ],
      references: [cites(41, 'src/mail.ts'), cites(58, 'src/mail.ts')],
      features: [
        {
          id: 'mails',
          label: 'Mails',
          main: 16,
          source: 'declared',
          decisions: [16, 20, 53, 58],
        },
      ],
    }
  )
}

const review: ReviewSummary = {
  reportId: 'app--feat-reply-to',
  baseReportId: 'app',
  branch: 'feat/reply-to',
  commit: '9478833e619ea5eeea3c3df2bf4361a0c0db974c',
  pullRequest: {
    number: 12,
    title: 'Reply-to of team mails',
    url: 'https://github.com/o/r/pull/12',
    draft: false,
  },
  proposed: [
    {
      number: 58,
      title: 'Reply address of team mails',
      file: 'docs/adr/0058-reply.md',
      change: 'added',
    },
  ],
}

describe('reviewPage', () => {
  it('lists the overlaps by weight, and the rest of the feature apart', () => {
    const page = reviewPage(branchReport(), 58)!
    expect(page.detailOf?.number).toBe(16)
    expect(
      page.overlaps.map(o => [o.decision.number, o.reasons.map(r => r.kind)])
    ).toEqual([
      [20, ['relation']],
      [41, ['files', 'terms']],
      [53, ['terms']],
    ])
    // A superseded decision is history: it does not overlap.
    expect(page.overlaps.some(o => o.decision.number === 30)).toBe(false)
    expect(page.sameFeature.map(d => d.number)).toEqual([16])
    expect(page.files).toEqual(['src/mail.ts'])
    expect(reviewPage(branchReport(), 99)).toBeUndefined()
  })

  it('names a dated record by its date in the relations of a proposal', () => {
    const report = makeReport(
      {},
      {
        decisions: [
          makeDecision(1, { title: 'Pool', name: '20240110-pool' }),
          makeDecision(2, {
            title: 'Pool size',
            name: '20240302-pool-size',
            status: 'proposed',
            amends: [1],
          }),
        ],
      }
    )
    const page = reviewPage(report, 2)!
    expect(page.overlaps[0]!.reasons).toContainEqual({
      kind: 'relation',
      text: 'This proposal amends 2024-01-10',
    })
    expect(reviewPage(report, 1)!.overlaps[0]!.reasons).toContainEqual({
      kind: 'relation',
      text: '2024-03-02 amends this proposal',
    })
  })
})

describe('reviewCommands', () => {
  it('needs a reason to reject, and quotes it for the shell', () => {
    expect(reviewCommands(review, '')).toEqual({
      accept: 'gh pr review 12 --approve',
      requestChanges:
        "gh pr review 12 --request-changes --body '<what to change>'",
      reject: null,
    })
    expect(reviewCommands(review, "Covered by 0053's rule")?.reject).toBe(
      `gh pr close 12 --comment 'Rejected: Covered by 0053'\\''s rule'`
    )
    expect(shellQuote("a'b")).toBe(`'a'\\''b'`)
    expect(reviewCommands({ ...review, pullRequest: null }, 'x')).toBeNull()
  })
})

describe('ReviewsView', () => {
  const reviews: ReviewSource = {
    list: () => Promise.resolve({ reviews: [review], changes: [] }),
  }
  const reports: ReportSource = {
    list: () => Promise.resolve([]),
    get: id =>
      id === review.reportId
        ? Promise.resolve(branchReport())
        : Promise.reject(new Error('unknown')),
  }

  it('opens the review of a proposed decision', async () => {
    const user = userEvent.setup()
    render(
      <ReviewsView reviews={reviews} reports={reports} baseReportId="app" />
    )
    await user.click(await screen.findByRole('button', { name: /ADR-0058/ }))
    const overlaps = await screen.findByRole('region', {
      name: 'Overlaps found',
    })
    expect(within(overlaps).getByText(/Reply address of mails/)).toBeTruthy()
    // No criterion checked: the page proposes a code note.
    expect(screen.getByText(/Make it a code note/)).toBeTruthy()
    await user.click(screen.getByRole('checkbox', { name: 'Hard to reverse' }))
    expect(screen.queryByText(/Make it a code note/)).toBeNull()
    expect(screen.getByText('gh pr review 12 --approve')).toBeTruthy()
    expect(screen.getByText('A rejection carries its reason.')).toBeTruthy()
    await user.type(screen.getByLabelText('Reject'), 'Duplicate')
    expect(
      screen.getByText("gh pr close 12 --comment 'Rejected: Duplicate'")
    ).toBeTruthy()
  })

  it('gives one row per decision, and folds the dependency updates that change a record', async () => {
    const on = (branch: string, change: 'added' | 'changed' = 'changed') => ({
      ...review,
      reportId: `app--${branch}`,
      branch,
      pullRequest: null,
      proposed: [{ ...review.proposed[0]!, change }],
    })
    const many: ReviewSource = {
      list: () =>
        Promise.resolve({
          reviews: [
            review,
            on('feat/other'),
            on('dependabot/npm/vite-7'),
            on('renovate/react'),
          ],
          changes: [],
        }),
    }
    render(<ReviewsView reviews={many} reports={reports} baseReportId="app" />)
    const table = await screen.findByRole('table', {
      name: 'Proposed decisions',
    })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.textContent).toContain(
      'New record on 1 branch\u00a0· Changed record on 1 branch'
    )
    expect(
      within(table)
        .getAllByRole('button')
        .map(button => button.getAttribute('aria-label'))
    ).toEqual([
      // Without a date from the server, the branches follow their names.
      'Review ADR-0058 on feat/other',
      'Review ADR-0058 on feat/reply-to',
    ])
    const folded = screen
      .getByText('Dependency updates that change a record (2)')
      .closest('details')!
    expect(folded.open).toBe(false)
    expect(
      within(folded)
        .getAllByRole('button')
        .map(button => button.getAttribute('aria-label'))
    ).toEqual([
      'Review ADR-0058 on dependabot/npm/vite-7',
      'Review ADR-0058 on renovate/react',
    ])
  })

  it('gives its own row to a record that takes the number of another one', async () => {
    const clash: ReviewSource = {
      list: () =>
        Promise.resolve({
          reviews: [
            review,
            {
              ...review,
              reportId: 'app--feat-queue',
              branch: 'feat/queue',
              pullRequest: null,
              proposed: [
                {
                  ...review.proposed[0]!,
                  title: 'Queue of outgoing mails',
                  file: 'docs/adr/0058-queue.md',
                },
              ],
            },
          ],
          changes: [],
        }),
    }
    render(<ReviewsView reviews={clash} reports={reports} baseReportId="app" />)
    const table = await screen.findByRole('table', {
      name: 'Proposed decisions',
    })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map(row => row.querySelector('td')!.textContent)).toEqual([
      'ADR-0058 Queue of outgoing mailsNew record on 1 branch',
      'ADR-0058 Reply address of team mailsNew record on 1 branch',
    ])
  })

  it('gives its own row to each dated record that two branches rank alike', async () => {
    const dated = (branch: string, name: string, title: string) => ({
      ...review,
      reportId: `app--${branch}`,
      branch,
      pullRequest: null,
      proposed: [
        {
          number: 3,
          name,
          title,
          file: `docs/adr/${name}.md`,
          change: 'added' as const,
        },
      ],
    })
    const two: ReviewSource = {
      list: () =>
        Promise.resolve({
          reviews: [
            dated('feat/pool', '20240110-pool', 'Pool the connections'),
            dated('feat/queue', '20240110-queue', 'Queue the jobs'),
            dated('feat/cache', '20240302-cache', 'Queue the jobs'),
          ],
          changes: [],
        }),
    }
    render(<ReviewsView reviews={two} reports={reports} baseReportId="app" />)
    const table = await screen.findByRole('table', {
      name: 'Proposed decisions',
    })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map(row => row.querySelector('td')!.textContent)).toEqual([
      '2024-01-10 pool Pool the connectionsNew record on 1 branch',
      '2024-01-10 queue Queue the jobsNew record on 1 branch',
      '2024-03-02 Queue the jobsNew record on 1 branch',
    ])
  })

  it('says when the reference that the console reads is behind its remote branch', async () => {
    const withBase = (bases: ReviewBase[] | undefined): ReviewSource => ({
      list: () => Promise.resolve({ reviews: [review], changes: [], bases }),
    })
    const { unmount } = render(
      <ReviewsView
        reviews={withBase([
          {
            baseReportId: 'app',
            ref: 'develop',
            upstream: 'origin/develop',
            behind: 134,
          },
          {
            baseReportId: 'other',
            ref: 'main',
            upstream: 'origin/main',
            behind: 9,
          },
        ])}
        reports={reports}
        baseReportId="app"
      />
    )
    const banner = await screen.findByRole('region', {
      name: 'develop is 134 commits behind origin/develop',
    })
    expect(banner.parentElement?.getAttribute('role')).toBe('status')
    // Two sentences, without a command: the person who reads the page does
    // not always have a hand on the repository.
    expect(banner.textContent).toBe(
      'develop is 134 commits behind origin/developThe branches below can show changes that origin/develop already holds. Compadr compares them again once develop holds these commits.'
    )
    unmount()
    for (const bases of [
      undefined,
      [
        {
          baseReportId: 'app',
          ref: 'develop',
          upstream: 'origin/develop',
          behind: 0,
        },
      ],
    ]) {
      const view = render(
        <ReviewsView
          reviews={withBase(bases)}
          reports={reports}
          baseReportId="app"
        />
      )
      await screen.findByRole('table', { name: 'Proposed decisions' })
      expect(screen.queryByText(/commits? behind/)).toBeNull()
      view.unmount()
    }
    render(
      <ReviewsView
        reviews={withBase([
          {
            baseReportId: 'app',
            ref: 'develop',
            upstream: 'origin/develop',
            behind: 1000,
            limited: true,
          },
        ])}
        reports={reports}
        baseReportId="app"
      />
    )
    expect(
      await screen.findByRole('region', {
        name: 'develop is more than 1,000 commits behind origin/develop',
      })
    ).toBeTruthy()
  })

  it('hides the commands of the pull request when the server leaves out their kind', async () => {
    const user = userEvent.setup()
    render(
      <LocalCommandsContext.Provider value={new Set(['anchor'])}>
        <ReviewsView reviews={reviews} reports={reports} baseReportId="app" />
      </LocalCommandsContext.Provider>
    )
    await user.click(await screen.findByRole('button', { name: /ADR-0058/ }))
    const decide = await screen.findByRole('region', { name: 'Decide' })
    expect(within(decide).getByText(/pull request #12/)).toBeTruthy()
    expect(within(decide).queryByText(/gh pr/)).toBeNull()
    expect(within(decide).queryByLabelText('Reject')).toBeNull()
  })

  it('links the decisions proposed on the reference to the page Decisions', async () => {
    const base = makeReport(
      { ref: 'main' },
      {
        decisions: [
          makeDecision(35, { title: 'Exports', status: 'proposed' }),
          makeDecision(38, { title: 'Imports', status: 'proposed' }),
          makeDecision(40, { title: 'Accounts' }),
        ],
      }
    )
    render(
      <ReviewsView
        reviews={{
          list: () => Promise.resolve({ reviews: [], changes: [] }),
        }}
        reports={{
          list: () => Promise.resolve([]),
          get: id =>
            id === 'app'
              ? Promise.resolve(base)
              : Promise.reject(new Error('unknown')),
        }}
        baseReportId="app"
      />
    )
    const link = await screen.findByRole('link', {
      name: 'See them on the page Decisions',
    })
    expect(link.getAttribute('href')).toMatch(/^\/decisions(\?|$)/)
    expect(link.parentElement?.textContent).toContain(
      '2 decisions of main have the status “proposed”.'
    )
    expect(
      screen.getByText(/No branch adds or changes a decision/)
    ).toBeTruthy()
  })

  it('explains where the reviews come from without the console server', async () => {
    render(
      <ReviewsView
        reviews={{ list: () => Promise.resolve(null) }}
        reports={reports}
        baseReportId="app"
      />
    )
    expect(await screen.findByText(/compadr console/)).toBeTruthy()
  })

  describe('the branches without a proposed decision', () => {
    const change = (branch: string): BranchChange => ({
      reportId: `app--${branch}`,
      baseReportId: 'app',
      branch,
      commit: 'c'.repeat(40),
      pullRequest: null,
    })

    // The branches without a proposed decision show only where the server
    // drafts records.
    const noDrafting: DraftDecisionSource = {
      available: () => Promise.resolve(false),
      cached: () => Promise.resolve(null),
      draft: () => Promise.reject(new Error('not in this test')),
    }

    it('lists the most recent branches first, then those without a date by name', async () => {
      const dated: ReviewSource = {
        list: () =>
          Promise.resolve({
            reviews: [],
            changes: [
              { ...change('fix-old'), lastCommitAt: '2026-12-01T10:00:00Z' },
              { ...change('b-undated'), lastCommitAt: null },
              // 09:30 in Paris is 08:30 UTC: older than fix-new.
              {
                ...change('fix-paris'),
                lastCommitAt: '2026-12-08T09:30:00+01:00',
              },
              { ...change('fix-new'), lastCommitAt: '2026-12-08T09:00:00Z' },
              change('a-undated'),
            ],
          }),
      }
      render(
        <ReviewsView
          reviews={dated}
          reports={reports}
          baseReportId="app"
          drafting={noDrafting}
        />
      )
      const table = await screen.findByRole('table', {
        name: 'Branches that change the code',
      })
      expect(table.className).toContain('ui-table-stack')
      const rows = within(table).getAllByRole('row').slice(1)
      expect(rows.map(row => row.querySelector('code')?.textContent)).toEqual([
        'fix-new',
        'fix-paris',
        'fix-old',
        'a-undated',
        'b-undated',
      ])
      expect(
        within(table).getByRole('columnheader', { name: 'Last commit' })
      ).toBeTruthy()
      expect(rows[0]!.textContent).toContain('Dec 8, 2026')
    })

    it('keeps a hidden column hidden when the page renders again', async () => {
      const dated: ReviewSource = {
        list: () =>
          Promise.resolve({
            reviews: [],
            changes: [
              { ...change('fix-a'), lastCommitAt: '2026-12-01T10:00:00Z' },
              { ...change('fix-b'), lastCommitAt: '2026-12-02T10:00:00Z' },
            ],
          }),
      }
      const page = () => (
        <ReviewsView
          reviews={dated}
          reports={reports}
          baseReportId="app"
          drafting={noDrafting}
        />
      )
      const user = userEvent.setup()
      const { rerender } = render(page())
      const table = await screen.findByRole('table', {
        name: 'Branches that change the code',
      })
      const section = table.closest('section')!
      await user.click(within(section).getByText('Columns'))
      await user.click(
        within(section).getByRole('checkbox', {
          name: 'Show the column Last commit',
        })
      )
      expect(
        within(table).queryByRole('columnheader', { name: 'Last commit' })
      ).toBeNull()
      rerender(page())
      expect(
        within(
          screen.getByRole('table', { name: 'Branches that change the code' })
        ).queryByRole('columnheader', { name: 'Last commit' })
      ).toBeNull()
    })

    it('keeps the columns of an older server, which gives no date', async () => {
      render(
        <ReviewsView
          reviews={{
            list: () =>
              Promise.resolve({
                reviews: [],
                changes: [change('fix-b'), change('fix-a')],
              }),
          }}
          reports={reports}
          baseReportId="app"
          drafting={noDrafting}
        />
      )
      const table = await screen.findByRole('table', {
        name: 'Branches that change the code',
      })
      expect(
        within(table).queryByRole('columnheader', { name: 'Last commit' })
      ).toBeNull()
      const rows = within(table).getAllByRole('row').slice(1)
      expect(rows.map(row => row.querySelector('code')?.textContent)).toEqual([
        'fix-a',
        'fix-b',
      ])
      expect(rows[0]!.textContent).toContain('None')
      expect(screen.queryByText(/could not read the pull requests/)).toBeNull()
    })

    it('names the machine and a local draft in a local console only', async () => {
      const view = (local?: boolean) => (
        <ReviewsView
          reviews={{
            list: () =>
              Promise.resolve({ reviews: [], changes: [change('fix-a')] }),
          }}
          reports={reports}
          baseReportId="app"
          drafting={noDrafting}
          local={local}
        />
      )
      const { unmount } = render(view(true))
      const local = await screen.findByText(/suggest a record from the change/)
      expect(local.textContent).toContain('The change leaves the machine.')
      expect(local.textContent).toContain('goes into a new local draft that')
      unmount()

      render(view())
      const hosted = await screen.findByText(/suggest a record from the change/)
      expect(hosted.textContent).toContain(
        'The change is sent to the assist service.'
      )
      expect(hosted.textContent).toContain('goes into a new draft that')
      expect(hosted.textContent).not.toMatch(/machine|local/)
    })

    it('shows the title of a pull request after its number', async () => {
      render(
        <ReviewsView
          reviews={{
            list: () =>
              Promise.resolve({
                reviews: [],
                changes: [
                  {
                    ...change('fix-b'),
                    pullRequest: {
                      number: 7,
                      title: 'Retry a failed payment',
                      url: 'https://github.com/acme/app/pull/7',
                      draft: false,
                    },
                  },
                ],
              }),
          }}
          reports={reports}
          baseReportId="app"
          drafting={noDrafting}
        />
      )
      const link = await screen.findByRole('link', { name: '#7' })
      expect(link.getAttribute('href')).toBe(
        'https://github.com/acme/app/pull/7'
      )
      expect(link.parentElement?.textContent).toBe('#7 Retry a failed payment')
    })

    it('says when the server could not read the pull requests', async () => {
      render(
        <ReviewsView
          reviews={{
            list: () =>
              Promise.resolve({
                reviews: [],
                changes: [
                  { ...change('fix-a'), pullRequestUnreadable: true },
                  {
                    ...change('fix-b'),
                    pullRequestUnreadable: true,
                    pullRequest: {
                      number: 7,
                      title: 'Fix b',
                      url: 'https://github.com/acme/app/pull/7',
                      draft: false,
                    },
                  },
                ],
              }),
          }}
          reports={reports}
          baseReportId="app"
          drafting={noDrafting}
        />
      )
      expect(
        await screen.findByText(
          'The server could not read the pull requests of this repository. Each branch shows the pull request of the previous reading, if any.'
        )
      ).toBeTruthy()
      const table = screen.getByRole('table', {
        name: 'Branches that change the code',
      })
      const rows = within(table).getAllByRole('row').slice(1)
      expect(rows[0]!.textContent).toContain('Pull requests not read')
      expect(rows[0]!.textContent).not.toContain('None')
      expect(rows[1]!.textContent).toContain('#7 Fix b · previous reading')
    })
    const withChanges: ReviewSource = {
      list: () =>
        Promise.resolve({
          reviews: [],
          changes: [change('feat-receipts'), change('fix-secret')],
        }),
    }
    const outcome: DraftDecisionOutcome = {
      model: 'compadr-assist-1',
      promptVersion: 'draft-3',
      createdAt: '2026-11-19T10:00:00Z',
      commit: 'c'.repeat(40),
      excluded: [],
      problems: [
        {
          level: 'notice',
          code: 'close-decision',
          item: 'title',
          message: 'Decision 1 (Billing) shares charge, receipt.',
        },
      ],
      result: {
        kind: 'drafted',
        draft: 'propose-feat-receipts',
        reportId: 'app--draft.propose-feat-receipts',
        number: 2,
        path: 'docs/adr/0002-receipts.md',
        title: 'Receipts of a charge',
        notes: [],
      },
    }

    it('drafts a record on request, and never offers a change that stays', async () => {
      const asked: string[] = []
      const drafting: DraftDecisionSource = {
        available: () => Promise.resolve(true),
        cached: id =>
          Promise.resolve(id === 'app--fix-secret' ? 'excluded' : null),
        draft: id => {
          asked.push(id)
          return Promise.resolve(outcome)
        },
      }
      const user = userEvent.setup()
      render(
        <ReviewsView
          reviews={withChanges}
          reports={reports}
          baseReportId="app"
          drafting={drafting}
        />
      )
      const section = await screen.findByRole('region', {
        name: 'Branches without a proposed decision',
      })
      expect(
        within(section).getByText(
          /suggest a record from the change of a branch/
        )
      ).toBeTruthy()
      // One button: the change of fix-secret never leaves.
      const buttons = await within(section).findAllByRole('button', {
        name: /Suggest a record/,
      })
      expect(buttons).toHaveLength(1)
      expect(
        within(section).getByText(/Every file of the change stays/)
      ).toBeTruthy()
      expect(asked).toEqual([])
      await user.click(buttons[0]!)
      await confirmDraft(user)
      expect(asked).toEqual(['app--feat-receipts'])
      expect(
        await within(section).findByText(/is proposed in the draft/)
      ).toBeTruthy()
      expect(within(section).getByText('propose-feat-receipts')).toBeTruthy()
      expect(within(section).getByText('Points to check (1)')).toBeTruthy()
    })

    it('labels a drafted record named by its date with its date', async () => {
      const dated: DraftDecisionOutcome = {
        ...outcome,
        result: {
          ...(outcome.result as Extract<
            DraftDecisionOutcome['result'],
            { kind: 'drafted' }
          >),
          number: 3,
          path: 'docs/adr/20261119-receipts.md',
        },
      }
      const drafting: DraftDecisionSource = {
        available: () => Promise.resolve(true),
        cached: () => Promise.resolve(null),
        draft: () => Promise.resolve(dated),
      }
      const user = userEvent.setup()
      render(
        <ReviewsView
          reviews={withChanges}
          reports={reports}
          baseReportId="app"
          drafting={drafting}
        />
      )
      const section = await screen.findByRole('region', {
        name: 'Branches without a proposed decision',
      })
      const [button] = await within(section).findAllByRole('button', {
        name: /Suggest a record/,
      })
      await user.click(button!)
      await confirmDraft(user)
      const proposed = await within(section).findByText(
        /is proposed in the draft/
      )
      expect(proposed.textContent).toContain('2026-11-19 Receipts of a charge')
    })

    it('folds the dependency updates and sets aside the branches without code', async () => {
      const list: ReviewSource = {
        list: () =>
          Promise.resolve({
            reviews: [],
            changes: [
              { ...change('feat-receipts'), changesCode: true },
              { ...change('dependabot/npm/left-pad-2'), changesCode: true },
              { ...change('renovate/node-24'), changesCode: true },
              { ...change('docs-typos'), changesCode: false },
              // An older server does not say: the branch counts as code.
              change('fix-secret'),
            ],
          }),
      }
      const drafting: DraftDecisionSource = {
        available: () => Promise.resolve(true),
        cached: () => Promise.resolve(null),
        draft: () => Promise.reject(new Error('not in this test')),
      }
      render(
        <ReviewsView
          reviews={list}
          reports={reports}
          baseReportId="app"
          drafting={drafting}
        />
      )
      const branches = (name: string) =>
        within(screen.getByRole('table', { name }))
          .getAllByRole('code')
          .map(code => code.textContent)
      await screen.findByRole('table', {
        name: 'Branches that change the code',
      })
      expect(branches('Branches that change the code')).toEqual([
        'feat-receipts',
        'fix-secret',
      ])
      expect(screen.getByText('Dependency updates (2)')).toBeTruthy()
      expect(branches('Dependency updates')).toEqual([
        'dependabot/npm/left-pad-2',
        'renovate/node-24',
      ])
      expect(
        screen.getByText('Branches without a change of code (1)')
      ).toBeTruthy()
      const noCode = within(
        screen.getByRole('table', { name: 'Branches without a change of code' })
      )
      expect(noCode.getByText('docs-typos')).toBeTruthy()
      // A branch without code gets no draft of a record.
      expect(noCode.queryByRole('button')).toBeNull()
      expect(
        screen
          .getByText('Dependency updates (2)')
          .closest('details')!
          .hasAttribute('open')
      ).toBe(false)
    })

    it('says which step of the draft runs: the report of the branch, then the service', async () => {
      let loaded: () => void = () => {}
      let answered: (outcome: DraftDecisionOutcome) => void = () => {}
      const prepared: string[] = []
      const branchReports: ReportSource = {
        ...reports,
        prepare: id => {
          prepared.push(id)
          return new Promise(resolve => {
            loaded = resolve
          })
        },
      }
      const drafting: DraftDecisionSource = {
        available: () => Promise.resolve(true),
        cached: () => Promise.resolve(null),
        draft: () =>
          new Promise(resolve => {
            answered = resolve
          }),
      }
      const user = userEvent.setup()
      render(
        <ReviewsView
          reviews={{
            list: () =>
              Promise.resolve({
                reviews: [],
                changes: [change('feat-receipts')],
              }),
          }}
          reports={branchReports}
          baseReportId="app"
          drafting={drafting}
        />
      )
      await user.click(
        await screen.findByRole('button', { name: /Suggest a record/ })
      )
      await confirmDraft(user)
      expect(screen.getByRole('status').textContent).toBe(
        'Step 1 of 2: loading the report of the branch.'
      )
      expect(prepared).toEqual(['app--feat-receipts'])
      loaded()
      expect((await screen.findByRole('status')).textContent).toMatch(
        /^Step 2 of 2/
      )
      answered(outcome)
      expect(await screen.findByText(/is proposed in the draft/)).toBeTruthy()
      expect(screen.queryByRole('status')).toBeNull()
    })

    it('still asks for the draft when the report of the branch fails to load', async () => {
      const asked: string[] = []
      const drafting: DraftDecisionSource = {
        available: () => Promise.resolve(true),
        cached: () => Promise.resolve(null),
        draft: id => {
          asked.push(id)
          return Promise.reject(new Error('The branch is gone'))
        },
      }
      const user = userEvent.setup()
      render(
        <ReviewsView
          reviews={{
            list: () =>
              Promise.resolve({
                reviews: [],
                changes: [change('feat-receipts')],
              }),
          }}
          reports={{
            ...reports,
            prepare: () => Promise.reject(new Error('answered 500')),
          }}
          baseReportId="app"
          drafting={drafting}
        />
      )
      await user.click(
        await screen.findByRole('button', { name: /Suggest a record/ })
      )
      await confirmDraft(user)
      // The request goes out, and its failure gives the reason of the server.
      expect(
        await screen.findByText('No suggested record: The branch is gone')
      ).toBeTruthy()
      expect(asked).toEqual(['app--feat-receipts'])
    })

    it('shows the draft that waits for review instead of the button', async () => {
      const drafting: DraftDecisionSource = {
        available: () => Promise.resolve(true),
        cached: () =>
          Promise.resolve({
            waiting:
              'the draft propose-feat-receipts holds a record for this branch already: review it on the Draft changes page, then publish or discard it',
          }),
        draft: () => Promise.reject(new Error('never asked')),
      }
      render(
        <ReviewsView
          reviews={withChanges}
          reports={reports}
          baseReportId="app"
          drafting={drafting}
        />
      )
      expect(
        await screen.findAllByText(
          /The draft propose-feat-receipts holds a record/
        )
      ).toHaveLength(2)
      expect(
        screen.queryByRole('button', { name: /Suggest a record/ })
      ).toBeNull()
    })

    const never = (): never => {
      throw new Error('the page asked a branch')
    }

    it('reads what is kept for every branch at once, and asks no branch', async () => {
      const lists: string[] = []
      const drafting: DraftDecisionSource = {
        available: () => Promise.resolve(true),
        cached: never,
        keptAll: base => {
          lists.push(base)
          return Promise.resolve(
            new Map<string, KeptDraft>([
              [
                'app--feat-receipts',
                { reportId: 'app--feat-receipts', state: 'kept', outcome },
              ],
              [
                'app--fix-secret',
                { reportId: 'app--fix-secret', state: 'excluded' },
              ],
            ])
          )
        },
        draft: never,
      }
      render(
        <ReviewsView
          reviews={withChanges}
          reports={reports}
          baseReportId="app"
          drafting={drafting}
        />
      )
      const section = await screen.findByRole('region', {
        name: 'Branches without a proposed decision',
      })
      expect(
        await within(section).findByText(/is proposed in the draft/)
      ).toBeTruthy()
      expect(
        within(section).getByText(/Every file of the change stays/)
      ).toBeTruthy()
      expect(
        within(section).queryByRole('button', { name: /Suggest a record/ })
      ).toBeNull()
      expect(lists).toEqual(['app'])
    })

    it('asks each branch when the server has no list', async () => {
      const asked: string[] = []
      const drafting: DraftDecisionSource = {
        available: () => Promise.resolve(true),
        cached: id => {
          asked.push(id)
          return Promise.resolve(null)
        },
        keptAll: () => Promise.resolve(null),
        draft: never,
      }
      render(
        <ReviewsView
          reviews={withChanges}
          reports={reports}
          baseReportId="app"
          drafting={drafting}
        />
      )
      expect(
        await screen.findAllByRole('button', { name: /Suggest a record/ })
      ).toHaveLength(2)
      expect(asked.sort()).toEqual(['app--feat-receipts', 'app--fix-secret'])
    })

    it('shows the failure of the list in each branch, without asking each one', async () => {
      const drafting: DraftDecisionSource = {
        available: () => Promise.resolve(true),
        cached: never,
        keptAll: () => Promise.reject(new Error('git failed')),
        draft: never,
      }
      render(
        <ReviewsView
          reviews={withChanges}
          reports={reports}
          baseReportId="app"
          drafting={drafting}
        />
      )
      expect(
        await screen.findAllByText(
          'The outcome kept cannot be read: git failed'
        )
      ).toHaveLength(2)
      expect(
        screen.getAllByRole('button', { name: /Suggest a record/ })
      ).toHaveLength(2)
    })

    it('says on an empty list what a hosted portal adds, only where a mention shows', async () => {
      const opened: string[] = []
      const page = (
        <ReviewsView
          reviews={withChanges}
          reports={reports}
          baseReportId="app"
        />
      )
      render(page)
      await screen.findByText(/No branch adds or changes a decision/)
      expect(screen.queryByText(/On a hosted portal/)).toBeNull()
      cleanup()
      render(
        <HintsContext.Provider value={() => opened.push('local-and-hosted')}>
          {page}
        </HintsContext.Provider>
      )
      expect(
        await screen.findByText(/On a hosted portal, the GitHub App reads/)
      ).toBeTruthy()
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Local and hosted' }))
      expect(opened).toEqual(['local-and-hosted'])
    })

    it('shows no section without the drafting of the server', async () => {
      render(
        <ReviewsView
          reviews={withChanges}
          reports={reports}
          baseReportId="app"
        />
      )
      expect(
        await screen.findByText(/No branch adds or changes a decision/)
      ).toBeTruthy()
      expect(
        screen.queryByRole('region', {
          name: 'Branches without a proposed decision',
        })
      ).toBeNull()
    })
  })
})
