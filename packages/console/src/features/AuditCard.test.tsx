import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Feature, FeatureAudit } from '@compadr/format'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalConsoleContext } from '../local-console.ts'
import type { BranchChange, ReviewSummary } from '../reviews.ts'
import { AuditCard } from './AuditCard.tsx'
import { featurePulls } from './feature-page.ts'

afterEach(cleanup)

const AUDIT: FeatureAudit = {
  tests: {
    files: 2,
    listed: ['src/billing/invoice.test.ts', 'src/billing/tax.test.ts'],
  },
  documents: {
    under: { files: 1, listed: ['src/billing/README.md'] },
    naming: {
      files: 2,
      listed: [
        { path: 'docs/design/invoices.md', lines: 4 },
        { path: 'README.md', lines: 1 },
      ],
    },
    searched: true,
  },
  owners: {
    file: '.github/CODEOWNERS',
    count: 2,
    owners: [
      { owner: '@acme/payments', files: 212 },
      { owner: '@acme/platform', files: 1 },
    ],
    unowned: 9,
  },
  authors: {
    since: '2025-12-12',
    commits: 78,
    people: 12,
    top: [
      { name: 'Ada Moreau', commits: 21 },
      { name: 'Lin Okafor', commits: 16 },
      { name: 'Sam Vidal', commits: 1 },
    ],
  },
}

function feature(change: Partial<Feature> = {}): Feature {
  return {
    id: 'billing',
    label: 'Billing',
    main: 1,
    source: 'declared',
    decisions: [1],
    paths: ['src/billing/'],
    pathFiles: {
      paths: [{ path: 'src/billing/', files: 12 }],
      cited: 4,
      uncited: 8,
      uncitedFiles: [],
    },
    audit: AUDIT,
    ...change,
  }
}

/** The text of the row that a label names. */
function row(label: string): HTMLElement {
  return screen.getByRole('heading', { level: 3, name: label }).parentElement!
}

describe('the card of the audit', () => {
  it('gives the tests, the documents and the people of a feature', () => {
    render(<AuditCard feature={feature()} />)
    const card = screen.getByRole('region', { name: 'Audit' })
    expect(card.textContent).toContain(
      'What the repository holds for the code under the paths of this feature. Automatic.'
    )
    expect(row('Tests').textContent).toContain('2 test files under the paths')
    expect(row('Documents').textContent).toContain(
      '1 document under the paths · 2 documents name a path of the feature'
    )
    const people = row('People')
    expect(people.textContent).toContain('Owners in .github/CODEOWNERS')
    expect(
      within(people)
        .getAllByRole('term')
        .map(term => `${term.textContent} ${term.nextSibling?.textContent}`)
    ).toEqual([
      '@acme/payments 212 files',
      '@acme/platform 1 file',
      'Ada Moreau 21 commits',
      'Lin Okafor 16 commits',
      'Sam Vidal 1 commit',
    ])
    expect(people.textContent).toContain(
      '9 files have no owner in .github/CODEOWNERS.'
    )
    expect(people.textContent).toContain('Most active in the last 12 months')
    expect(people.textContent).toContain(
      '78 commits by 12 people changed this code. The count reads the author name of each commit. It leaves out merges and automated accounts.'
    )
  })

  it('keeps the lists folded until a person opens them', async () => {
    const user = userEvent.setup()
    render(<AuditCard feature={feature()} />)
    expect(screen.queryByText('src/billing/tax.test.ts')).toBeNull()
    const show = screen.getByRole('button', { name: 'Show the files' })
    expect(show.getAttribute('aria-expanded')).toBe('false')
    await user.click(show)
    const hide = screen.getByRole('button', { name: 'Hide the files' })
    expect(hide.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('src/billing/tax.test.ts')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Show the documents' }))
    expect(
      within(row('Documents'))
        .getAllByRole('listitem')
        .map(item => item.textContent)
    ).toEqual([
      'src/billing/README.mdunder the paths',
      'docs/design/invoices.md4 lines',
      'README.md1 line',
    ])
    await user.click(hide)
    expect(screen.queryByText('src/billing/tax.test.ts')).toBeNull()
  })

  it('says how many files the report lists when it lists the first only', async () => {
    const user = userEvent.setup()
    render(
      <AuditCard
        feature={feature({
          audit: {
            ...AUDIT,
            tests: { files: 148, listed: AUDIT.tests.listed },
            documents: {
              ...AUDIT.documents,
              naming: { files: 30, listed: AUDIT.documents.naming.listed },
            },
            owners: { ...AUDIT.owners!, count: 25 },
          },
        })}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Show the files' }))
    await user.click(screen.getByRole('button', { name: 'Show the documents' }))
    expect(row('Tests').textContent).toContain(
      'The report lists the first 2 of 148 files.'
    )
    expect(row('Documents').textContent).toContain(
      'The report lists the first 3 of 31 documents.'
    )
    expect(row('People').textContent).toContain(
      'The report lists the first 2 of 25 owners.'
    )
  })

  it('gives a count of zero as a result, with what the count leaves out', async () => {
    const user = userEvent.setup()
    const onEditPaths = vi.fn()
    render(
      <AuditCard
        onEditPaths={onEditPaths}
        feature={feature({
          audit: {
            tests: { files: 0, listed: [] },
            documents: {
              under: { files: 0, listed: [] },
              naming: { files: 0, listed: [] },
              searched: true,
            },
            owners: {
              file: 'CODEOWNERS',
              count: 1,
              owners: [{ owner: '@acme/engineering', files: 41 }],
              unowned: 0,
            },
            authors: { since: '2025-12-12', commits: 0, people: 0, top: [] },
          },
        })}
      />
    )
    expect(row('Tests').textContent).toContain(
      'No test file under the paths.Compadr counts the files that a name or a folder marks as tests, such as billing.test.ts, billing_test.go or tests/. It does not count a test kept outside the paths.'
    )
    expect(row('Documents').textContent).toBe(
      'DocumentsNo document under the paths, and no document names a path of the feature.'
    )
    expect(row('People').textContent).toContain(
      'No commit changed this code in the last 12 months.'
    )
    expect(row('People').textContent).not.toContain('no owner')
    expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Edit the paths' }))
    expect(onEditPaths).toHaveBeenCalledOnce()
  })

  it('says why a reading is absent, without a count of zero', () => {
    const { container } = render(
      <AuditCard
        feature={feature({
          paths: ['src/**/billing*'],
          audit: {
            tests: AUDIT.tests,
            documents: {
              under: { files: 0, listed: [] },
              naming: { files: 0, listed: [] },
              searched: false,
            },
            partialHistory: true,
          },
        })}
      />
    )
    expect(row('Documents').textContent).toBe(
      'DocumentsNo document under the paths.The paths of this feature hold a wildcard or a single folder: Compadr does not search the documents for them.'
    )
    expect(
      [...container.querySelectorAll('.feature-audit-absent')].map(
        absent => absent.textContent
      )
    ).toEqual([
      'The repository has no CODEOWNERS file.',
      'The history of this clone is partial: the authors are not counted.',
    ])
    expect(row('People').textContent).not.toMatch(/\d/)
  })

  it('names a single author as one person', () => {
    render(
      <AuditCard
        feature={feature({
          audit: {
            ...AUDIT,
            owners: undefined,
            authors: {
              since: '2025-12-12',
              commits: 126,
              people: 1,
              top: [{ name: 'Ada Moreau', commits: 126 }],
            },
          },
        })}
      />
    )
    expect(row('People').textContent).toBe(
      'PeopleThe repository has no CODEOWNERS file.One person wrote the 126 commits that changed this code in the last 12 months.The count reads the author name of each commit. It leaves out merges and automated accounts.'
    )
  })

  it('asks for the paths of a feature that has none', async () => {
    const user = userEvent.setup()
    const onEditPaths = vi.fn()
    const without = feature({
      paths: undefined,
      pathFiles: undefined,
      audit: undefined,
    })
    const { unmount } = render(
      <AuditCard feature={without} onEditPaths={onEditPaths} />
    )
    expect(
      screen.getByText('The audit needs the paths of this feature')
    ).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Add paths' }))
    expect(onEditPaths).toHaveBeenCalledOnce()
    unmount()
    // A page that cannot correct says who can.
    render(<AuditCard feature={without} />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(
      screen.getByText(
        'A person who can edit the draft adds them with "Edit the feature".'
      )
    ).toBeTruthy()
  })

  it('sends to the card of the paths when they match no file', () => {
    render(
      <AuditCard
        feature={feature({
          pathFiles: {
            paths: [{ path: 'src/billing/', files: 0 }],
            cited: 0,
            uncited: 0,
            uncitedFiles: [],
          },
          audit: {
            tests: { files: 0, listed: [] },
            documents: {
              under: { files: 0, listed: [] },
              naming: { files: 0, listed: [] },
              searched: true,
            },
            authors: { since: '2025-12-12', commits: 0, people: 0, top: [] },
          },
        })}
      />
    )
    expect(
      screen.getByText('The paths of this feature match no file')
    ).toBeTruthy()
    expect(
      screen.getByText(
        'The audit has nothing to read. Check the paths in the card "Paths".'
      )
    ).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull()
  })

  it('shows nothing for a proposal, nor for a report without audit', () => {
    const { container } = render(
      <>
        <AuditCard feature={feature({ source: 'proposed' })} />
        <AuditCard feature={feature({ audit: undefined })} />
      </>
    )
    expect(container.textContent).toBe('')
  })
})

describe('the owners of the audit', () => {
  it('says when the paths hold no source file to own', () => {
    render(
      <AuditCard
        feature={feature({
          audit: {
            ...AUDIT,
            owners: { file: 'CODEOWNERS', count: 0, owners: [], unowned: 0 },
          },
        })}
      />
    )
    expect(row('People').textContent).toContain(
      'No source file under the paths has an owner to read in CODEOWNERS.'
    )
  })
})

describe('the open pull requests of the audit', () => {
  const PULLS = [
    {
      number: 431,
      title: 'Prorate a plan change in the middle of a period',
      url: 'https://github.com/acme/atlas/pull/431',
      draft: false,
      branch: 'feat/proration-mid-period',
      lastCommitAt: '2026-12-10T09:00:00+01:00',
    },
    {
      number: 427,
      title: 'Round the VAT of a credit note by line',
      url: 'javascript:alert(1)',
      draft: true,
      branch: 'fix/credit-note-vat',
      lastCommitAt: null,
    },
  ]

  it('shows no row on a page that reads no pull request', () => {
    render(<AuditCard feature={feature()} />)
    expect(
      screen.queryByRole('heading', { level: 3, name: 'Open pull requests' })
    ).toBeNull()
  })

  it('lists the open pull requests that change the code', async () => {
    const user = userEvent.setup()
    const onOpenReviews = vi.fn()
    render(
      <AuditCard
        feature={feature()}
        pulls={{ state: 'ready', pulls: PULLS }}
        onOpenReviews={onOpenReviews}
      />
    )
    const pulls = row('Open pull requests')
    expect(pulls.textContent).toContain('2 open pull requests change this code')
    expect(
      within(pulls)
        .getAllByRole('listitem')
        .map(item => item.textContent)
    ).toEqual([
      '#431 Prorate a plan change in the middle of a periodfeat/proration-mid-period · last commit Dec 10, 2026',
      '#427 Round the VAT of a credit note by linefix/credit-note-vat · draft',
    ])
    expect(
      within(pulls).getByRole('link', { name: /^#431/ }).getAttribute('href')
    ).toBe('https://github.com/acme/atlas/pull/431')
    // An address that is not https gives no link.
    expect(within(pulls).queryByRole('link', { name: /^#427/ })).toBeNull()
    await user.click(
      within(pulls).getByRole('button', { name: 'Open Reviews' })
    )
    expect(onOpenReviews).toHaveBeenCalledOnce()
  })

  it('counts one pull request, and none', () => {
    const { unmount } = render(
      <AuditCard
        feature={feature()}
        pulls={{ state: 'ready', pulls: [PULLS[0]!] }}
      />
    )
    expect(row('Open pull requests').textContent).toContain(
      '1 open pull request changes this code'
    )
    unmount()
    render(
      <AuditCard feature={feature()} pulls={{ state: 'ready', pulls: [] }} />
    )
    expect(row('Open pull requests').textContent).toBe(
      'Open pull requestsNo open pull request changes this code.'
    )
  })

  it('says that the pull requests are read, or that they could not be', () => {
    const { unmount } = render(
      <AuditCard feature={feature()} pulls={{ state: 'loading' }} />
    )
    expect(screen.getByRole('status').textContent).toBe(
      'Reading the pull requests…'
    )
    unmount()
    const unread = (
      <AuditCard
        feature={feature()}
        pulls={{ state: 'unread' }}
        onOpenReviews={vi.fn()}
      />
    )
    // A portal does not read them with the GitHub CLI: the text names none.
    const portal = render(unread)
    expect(row('Open pull requests').textContent).toBe(
      'Open pull requestsThe pull requests could not be read.Open Reviews'
    )
    portal.unmount()
    render(
      <LocalConsoleContext.Provider value={true}>
        {unread}
      </LocalConsoleContext.Provider>
    )
    expect(row('Open pull requests').textContent).toBe(
      'Open pull requestsThe pull requests could not be read. The console reads them with the GitHub CLI.Open Reviews'
    )
  })

  it('names the pull requests in what the audit of a feature without paths reads', () => {
    render(
      <AuditCard
        feature={feature({
          paths: undefined,
          pathFiles: undefined,
          audit: undefined,
        })}
        pulls={{ state: 'loading' }}
      />
    )
    expect(
      screen.getByText(
        'The audit reads the tests, the documents, the people and the open pull requests of the code under the paths of a feature. The glossary gives no path for this feature.'
      )
    ).toBeTruthy()
  })
})

describe('featurePulls', () => {
  const branch = (
    name: string,
    change: Partial<BranchChange> = {}
  ): BranchChange => ({
    reportId: `atlas--${name}`,
    baseReportId: 'atlas',
    branch: name,
    commit: 'c'.repeat(40),
    pullRequest: null,
    lastCommitAt: '2026-12-01T10:00:00Z',
    ...change,
  })
  const pr = (number: number) => ({
    number,
    title: `Pull request ${number}`,
    url: `https://github.com/acme/atlas/pull/${number}`,
    draft: false,
  })

  it('keeps the open pull requests of the report that change the feature', () => {
    const review: ReviewSummary = {
      ...branch('feat/a', { pullRequest: pr(9), features: ['billing'] }),
      proposed: [],
    }
    const changes = [
      branch('feat/b', { pullRequest: pr(12), features: ['billing', 'tax'] }),
      branch('feat/c', { pullRequest: pr(13), features: ['search'] }),
      branch('feat/d', { pullRequest: pr(14), features: [] }),
      // A branch without a pull request carries no feature.
      branch('feat/e'),
      // Another repository.
      branch('feat/f', {
        baseReportId: 'other',
        pullRequest: pr(2),
        features: ['billing'],
      }),
    ]
    expect(
      featurePulls({ reviews: [review], changes }, 'atlas', 'billing')
    ).toEqual({
      state: 'ready',
      pulls: [
        {
          ...pr(12),
          branch: 'feat/b',
          lastCommitAt: '2026-12-01T10:00:00Z',
        },
        { ...pr(9), branch: 'feat/a', lastCommitAt: '2026-12-01T10:00:00Z' },
      ],
    })
    expect(
      featurePulls({ reviews: [], changes: [] }, 'atlas', 'billing')
    ).toEqual({ state: 'ready', pulls: [] })
  })

  it('gives nothing when the server does not say which features a branch changes', () => {
    const changes = [branch('feat/b', { pullRequest: pr(12) })]
    expect(
      featurePulls({ reviews: [], changes }, 'atlas', 'billing')
    ).toBeUndefined()
  })

  it('says when the pull requests were not read', () => {
    const changes = [
      branch('feat/b', {
        pullRequest: pr(12),
        features: ['billing'],
        pullRequestUnreadable: true,
      }),
    ]
    expect(featurePulls({ reviews: [], changes }, 'atlas', 'billing')).toEqual({
      state: 'unread',
    })
  })
})
