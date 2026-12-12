import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Feature, FeatureAudit } from '@compadr/format'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuditCard } from './AuditCard.tsx'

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
