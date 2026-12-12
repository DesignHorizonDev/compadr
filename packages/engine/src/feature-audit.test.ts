import type { Feature } from '@compadr/format'
import { DriftReportSchema } from '@compadr/format'
import { afterAll, describe, expect, it } from 'vitest'
import {
  auditOf,
  MAX_AUDIT_FILES,
  namesPath,
  searchedPath,
  withAudit,
  type DocumentLine,
} from './feature-audit.ts'
import { createDriftReport } from './report.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

describe('searchedPath', () => {
  it('gives the text of a file or of a folder of two names or more', () => {
    expect(searchedPath('src/billing')).toBe('src/billing')
    expect(searchedPath('./src/billing/')).toBe('src/billing')
    expect(searchedPath('src/billing/**')).toBe('src/billing')
    expect(searchedPath('src/checkout/totals.ts')).toBe(
      'src/checkout/totals.ts'
    )
  })

  it('searches neither a wildcard nor a single folder', () => {
    expect(searchedPath('src/**/billing*')).toBeNull()
    expect(searchedPath('src/billing/*')).toBeNull()
    expect(searchedPath('src')).toBeNull()
    expect(searchedPath('billing/**')).toBeNull()
    expect(searchedPath('*')).toBeNull()
  })
})

describe('namesPath', () => {
  it('finds the path as a whole', () => {
    const cases: [string, boolean][] = [
      ['The totals live in src/billing.', true],
      ['See `src/billing/` and its tests.', true],
      ['See ./src/billing for the rest.', true],
      ['(src/billing/invoice.ts)', true],
      ['The folder app/src/billing is another one.', false],
      ['src/billing-old is kept for the migration.', false],
      ['src/billing.ts is a single file.', false],
      ['src/billings', false],
      ['my-src/billing', false],
      // A second occurrence can be the one that names the path.
      ['app/src/billing was moved to src/billing', true],
    ]
    for (const [line, expected] of cases) {
      expect([line, namesPath(line, 'src/billing')]).toEqual([line, expected])
    }
  })
})

const feature = (paths: string[]): Pick<Feature, 'paths'> => ({ paths })

const line = (file: string, n: number, content: string): DocumentLine => ({
  file,
  line: n,
  content,
})

describe('auditOf', () => {
  const tracked = [
    'README.md',
    'docs/adr/0001-billing.md',
    'docs/design/billing.md',
    'e2e/billing.ts',
    'src/billing/README.md',
    'src/billing/__tests__/proration.ts',
    'src/billing/invoice.test.ts',
    'src/billing/invoice.ts',
    'src/billing/tests/data.json',
    'src/checkout/cart.test.ts',
  ]

  it('counts the test files and the documents under the paths', () => {
    const audit = auditOf(feature(['src/billing']), tracked, [], 'docs/adr')
    expect(audit.tests).toEqual({
      files: 2,
      listed: [
        'src/billing/__tests__/proration.ts',
        'src/billing/invoice.test.ts',
      ],
    })
    expect(audit.documents.under).toEqual({
      files: 1,
      listed: ['src/billing/README.md'],
    })
  })

  it('counts a test folder that the paths name', () => {
    const audit = auditOf(
      feature(['src/billing', 'e2e/billing.ts']),
      tracked,
      [],
      'docs/adr'
    )
    expect(audit.tests.files).toBe(3)
    expect(audit.tests.listed[0]).toBe('e2e/billing.ts')
  })

  it('counts the documents that name a path, by number of lines', () => {
    const lines = [
      line('README.md', 12, 'The billing lives in src/billing.'),
      line('docs/design/billing.md', 3, 'See src/billing/invoice.ts.'),
      line('docs/design/billing.md', 9, 'src/billing/ and src/billing again'),
      // The text of the path inside a longer path names another folder.
      line('docs/design/legacy.md', 4, 'app/src/billing is frozen.'),
      // A record is a decision, and a document under the paths is counted there.
      line('docs/adr/0001-billing.md', 7, 'The code is in src/billing.'),
      line('src/billing/README.md', 1, 'src/billing holds the invoices.'),
    ]
    const audit = auditOf(
      feature(['src/billing/**']),
      tracked,
      lines,
      'docs/adr'
    )
    expect(audit.documents.naming).toEqual({
      files: 2,
      listed: [
        { path: 'docs/design/billing.md', lines: 2 },
        { path: 'README.md', lines: 1 },
      ],
    })
    expect(audit.documents.searched).toBe(true)
  })

  it('says when no path of the feature could be searched', () => {
    const lines = [line('README.md', 1, 'src/checkout/cart.ts')]
    const audit = auditOf(
      feature(['src/**/cart*', 'src']),
      tracked,
      lines,
      'docs/adr'
    )
    expect(audit.documents.searched).toBe(false)
    expect(audit.documents.naming).toEqual({ files: 0, listed: [] })
    expect(audit.tests.files).toBe(3)
  })

  it('lists the first files only, and counts them all', () => {
    const many = Array.from(
      { length: MAX_AUDIT_FILES + 5 },
      (_, i) => `src/billing/case-${String(i).padStart(2, '0')}.test.ts`
    )
    const audit = auditOf(feature(['src/billing']), many, [], 'docs/adr')
    expect(audit.tests.files).toBe(MAX_AUDIT_FILES + 5)
    expect(audit.tests.listed).toHaveLength(MAX_AUDIT_FILES)
  })
})

describe('withAudit', () => {
  const declared: Feature = {
    id: 'billing',
    label: 'Billing',
    main: null,
    source: 'declared',
    decisions: [],
  }

  it('runs no git command without a declared feature with paths', async () => {
    // A path that is no repository: a git command would fail.
    const repo = {
      path: '/nonexistent',
      commit: 'HEAD',
      files: new Set<string>(),
    }
    const features: Feature[] = [
      declared,
      { ...declared, id: 'tax', source: 'proposed', paths: ['src/tax/**'] },
    ]
    expect(await withAudit(features, repo, 'docs/adr')).toEqual(features)
  })
})

describe('the audit in the drift report', () => {
  let fixture: FixtureRepo | undefined
  afterAll(() => fixture?.remove())

  it('audits a declared feature with paths, and no other', async () => {
    const record = (title: string) =>
      [
        `# ${title}`,
        '',
        '- **Status:** Accepted',
        '',
        '## Decision',
        '',
        'Text.',
        '',
      ].join('\n')
    fixture = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/0001-billing.md': [
            '# Billing',
            '',
            '- **Status:** Accepted',
            '',
            '## Decision',
            '',
            'The invoices live in `src/billing/invoice.ts`.',
            '',
          ].join('\n'),
          'docs/adr/0002-search.md': record('Search'),
          'docs/adr/features.yml': [
            'billing:',
            '  main: 1',
            '  paths:',
            '    - src/billing',
            'search:',
            '  main: 2',
            '',
          ].join('\n'),
          'src/billing/invoice.ts': 'export {}\n',
          'src/billing/invoice.test.ts': 'export {}\n',
          'src/billing/NOTES.MD': '# Notes\n',
          'docs/design/invoices.md': [
            '# Invoices',
            '',
            'The numbering is in src/billing/invoice.ts.',
            'The folder src/billing-old is frozen.',
            '',
          ].join('\n'),
          'docs/guide.rst': 'Open src/billing/ first.\n',
          'docs/unrelated.md': '# Nothing here\n',
        },
      },
    ])
    const report = await createDriftReport(fixture.path, {
      generatorVersion: '0.0.0',
    })
    expect(() => DriftReportSchema.parse(report)).not.toThrow()
    const byId = new Map(report.features?.map(f => [f.id, f]))
    expect(byId.get('billing')?.audit).toEqual({
      tests: { files: 1, listed: ['src/billing/invoice.test.ts'] },
      documents: {
        under: { files: 1, listed: ['src/billing/NOTES.MD'] },
        naming: {
          files: 2,
          listed: [
            { path: 'docs/design/invoices.md', lines: 1 },
            { path: 'docs/guide.rst', lines: 1 },
          ],
        },
        searched: true,
      },
    })
    expect(byId.get('search')).toBeDefined()
    expect(byId.get('search')?.audit).toBeUndefined()
  })
})
