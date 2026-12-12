import type { Feature } from '@compadr/format'
import { DriftReportSchema } from '@compadr/format'
import { afterAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseCodeowners } from './codeowners.ts'
import {
  auditOf,
  authoredCommits,
  authorsOf,
  authorsSince,
  isAutomatedAuthor,
  MAX_AUDIT_FILES,
  MAX_AUDIT_OWNERS,
  namesPath,
  ownersOf,
  searchedPath,
  withAudit,
  type DocumentLine,
} from './feature-audit.ts'
import { isSourceFile } from './features-from-code.ts'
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

describe('ownersOf', () => {
  const tracked = [
    'README.md',
    'src/billing/generated/client.ts',
    'src/billing/invoice.test.ts',
    'src/billing/invoice.ts',
    'src/billing/tax/rates.ts',
    'src/search/index.ts',
  ]
  const owners = parseCodeowners(
    [
      '/src/billing/ @acme/payments',
      '/src/billing/tax/ @acme/payments @ada',
      '/src/billing/generated/',
      '/src/search/ @acme/search',
    ].join('\n')
  )

  it('counts the source files of each owner, and those without owner', () => {
    // The test `invoice.test.ts` is not a source file: no owner counts it.
    expect(
      ownersOf({ paths: ['src/billing'] }, tracked, 'CODEOWNERS', owners)
    ).toEqual({
      file: 'CODEOWNERS',
      count: 2,
      owners: [
        { owner: '@acme/payments', files: 2 },
        { owner: '@ada', files: 1 },
      ],
      unowned: 1,
    })
  })

  it('counts the same files as the paths of the feature', () => {
    const feature = { paths: ['src/billing', 'README.md'] }
    const audit = ownersOf(feature, tracked, 'CODEOWNERS', () => ['@ada'])
    const sources = tracked.filter(
      file => file.startsWith('src/billing/') && isSourceFile(file)
    )
    expect(audit.owners).toEqual([{ owner: '@ada', files: sources.length }])
    expect(sources).toHaveLength(3)
  })

  it('gives no owner and counts every source file when no rule matches', () => {
    expect(
      ownersOf({ paths: ['src/search'] }, tracked, 'CODEOWNERS', () => [])
    ).toEqual({ file: 'CODEOWNERS', count: 0, owners: [], unowned: 1 })
    // A document under the paths is not counted.
    expect(
      ownersOf({ paths: ['README.md'] }, tracked, 'CODEOWNERS', owners)
    ).toEqual({ file: 'CODEOWNERS', count: 0, owners: [], unowned: 0 })
  })

  it('lists the first owners only, and counts them all', () => {
    const many = Array.from(
      { length: MAX_AUDIT_OWNERS + 4 },
      (_, i) => `@user-${String(i).padStart(2, '0')}`
    )
    const audit = ownersOf(
      { paths: ['src/billing'] },
      tracked,
      'CODEOWNERS',
      () => many
    )
    expect(audit.count).toBe(MAX_AUDIT_OWNERS + 4)
    expect(audit.owners).toHaveLength(MAX_AUDIT_OWNERS)
    expect(audit.owners[0]).toEqual({ owner: '@user-00', files: 3 })
  })
})

describe('authorsOf', () => {
  it('counts the commits that changed a file under the paths, by author', () => {
    const commits = [
      { author: 'Ada Moreau', files: ['src/billing/invoice.ts', 'README.md'] },
      { author: 'Ada Moreau', files: ['src/billing/removed.ts'] },
      { author: 'Lin Okafor', files: ['src/billing/tax/rates.ts'] },
      { author: 'Sam Vidal', files: ['src/billing/invoice.ts'] },
      { author: 'Zoe Hart', files: ['src/billing/invoice.ts'] },
      { author: 'Kim Doe', files: ['src/search/index.ts'] },
    ]
    expect(
      authorsOf({ paths: ['src/billing/**'] }, commits, '2025-02-01')
    ).toEqual({
      since: '2025-02-01',
      commits: 5,
      people: 4,
      top: [
        { name: 'Ada Moreau', commits: 2 },
        { name: 'Lin Okafor', commits: 1 },
        { name: 'Sam Vidal', commits: 1 },
      ],
    })
  })

  it('reads an automated account from its name', () => {
    for (const name of [
      'dependabot[bot]',
      'renovate[bot]',
      'Renovate Bot',
      'github-actions',
      'acme-release[bot]',
    ]) {
      expect([name, isAutomatedAuthor(name)]).toEqual([name, true])
    }
    for (const name of ['Ada Moreau', 'Renovator Smith', 'Bot Any']) {
      expect([name, isAutomatedAuthor(name)]).toEqual([name, false])
    }
  })

  it('starts 12 months before the report', () => {
    expect(authorsSince(new Date('2026-02-01T08:00:00Z'))).toBe('2025-02-01')
    expect(authorsSince(new Date('2024-02-29T23:59:59Z'))).toBe('2023-03-01')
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
      read: () => Promise.reject(new Error('no file is read')),
    }
    const features: Feature[] = [
      declared,
      { ...declared, id: 'tax', source: 'proposed', paths: ['src/tax/**'] },
    ]
    expect(await withAudit(features, repo, 'docs/adr', new Date())).toEqual(
      features
    )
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
      now: new Date('2026-02-01T00:00:00Z'),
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
      authors: {
        since: '2025-02-01',
        commits: 1,
        people: 1,
        top: [{ name: 'Compadr', commits: 1 }],
      },
    })
    expect(byId.get('search')).toBeDefined()
    expect(byId.get('search')?.audit).toBeUndefined()
  })
})

describe('the people in the drift report', () => {
  const fixtures: FixtureRepo[] = []
  const folders: string[] = []
  afterAll(() => {
    for (const fixture of fixtures) fixture.remove()
    for (const folder of folders) {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  const RECORD = [
    '# Billing',
    '',
    '- **Status:** Accepted',
    '',
    '## Decision',
    '',
    'Text.',
    '',
  ].join('\n')
  const GLOSSARY = [
    'billing:',
    '  main: 1',
    '  paths:',
    '    - src/billing',
    '',
  ].join('\n')

  function billingRepo(): FixtureRepo {
    const fixture = createFixtureRepo([
      {
        // Before the 12 months of the report.
        date: '2025-01-05T09:00:00Z',
        author: 'Old Hand',
        files: {
          'docs/adr/0001-billing.md': RECORD,
          'docs/adr/features.yml': GLOSSARY,
          'src/billing/invoice.ts': 'export const a = 1\n',
          'src/billing/generated/client.ts': 'export {}\n',
          'src/search/index.ts': 'export {}\n',
        },
      },
      {
        date: '2025-06-10T09:00:00Z',
        author: 'Ada Moreau',
        files: { 'src/billing/invoice.ts': 'export const a = 2\n' },
      },
      {
        date: '2025-07-10T09:00:00Z',
        author: 'Ada Moreau',
        files: { 'src/billing/tax.ts': 'export {}\n' },
      },
      {
        date: '2025-08-10T09:00:00Z',
        author: 'Lin Okafor',
        files: { 'src/billing/invoice.ts': 'export const a = 3\n' },
      },
      {
        date: '2025-09-10T09:00:00Z',
        author: 'dependabot[bot]',
        files: { 'src/billing/invoice.ts': 'export const a = 4\n' },
      },
      {
        date: '2025-10-10T09:00:00Z',
        author: 'Kim Doe',
        files: {
          'src/search/index.ts': 'export const s = 1\n',
          '.github/CODEOWNERS': [
            '* @acme/platform',
            '/src/billing/ @acme/payments',
            '/src/billing/generated/',
            '',
          ].join('\n'),
        },
      },
    ])
    fixtures.push(fixture)
    return fixture
  }

  const options = {
    generatorVersion: '0.0.0',
    now: new Date('2026-02-01T00:00:00Z'),
  }

  it('gives the owners of CODEOWNERS and the authors of 12 months', async () => {
    const report = await createDriftReport(billingRepo().path, options)
    expect(() => DriftReportSchema.parse(report)).not.toThrow()
    const audit = report.features?.find(f => f.id === 'billing')?.audit
    expect(audit?.owners).toEqual({
      file: '.github/CODEOWNERS',
      count: 1,
      owners: [{ owner: '@acme/payments', files: 2 }],
      unowned: 1,
    })
    // The first commit is older than 12 months, and the automated account
    // and the commit outside the paths are left out.
    expect(audit?.authors).toEqual({
      since: '2025-02-01',
      commits: 3,
      people: 2,
      top: [
        { name: 'Ada Moreau', commits: 2 },
        { name: 'Lin Okafor', commits: 1 },
      ],
    })
    expect(audit?.partialHistory).toBeUndefined()
  })

  it('counts a commit that moves a file out of the paths', async () => {
    const content = 'export const total = 1\n'.repeat(20)
    const fixture = createFixtureRepo([
      {
        date: '2025-01-05T09:00:00Z',
        author: 'Old Hand',
        files: { 'src/billing/totals.ts': content },
      },
      {
        // The same content under another path: git would read a rename.
        date: '2025-06-10T09:00:00Z',
        author: 'Zoe Hart',
        files: {
          'src/billing/totals.ts': null,
          'src/checkout/totals.ts': content,
        },
      },
    ])
    fixtures.push(fixture)
    const commit = fixture.git('rev-parse', 'HEAD').trim()
    const commits = await authoredCommits(
      { path: fixture.path, commit },
      '2025-02-01'
    )
    expect(commits).toEqual([
      {
        author: 'Zoe Hart',
        files: ['src/billing/totals.ts', 'src/checkout/totals.ts'],
      },
    ])
    expect(
      authorsOf({ paths: ['src/billing'] }, commits, '2025-02-01')
    ).toMatchObject({ commits: 1, people: 1 })
  })

  it('counts no author on a clone with a partial history', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'compadr-shallow-'))
    folders.push(folder)
    const clone = join(folder, 'clone')
    execFileSync('git', [
      'clone',
      '-q',
      '--depth',
      '1',
      pathToFileURL(billingRepo().path).href,
      clone,
    ])
    const report = await createDriftReport(clone, options)
    expect(() => DriftReportSchema.parse(report)).not.toThrow()
    const audit = report.features?.find(f => f.id === 'billing')?.audit
    expect(audit?.partialHistory).toBe(true)
    expect(audit?.authors).toBeUndefined()
    // What the tracked files give is still read.
    expect(audit?.owners?.owners).toEqual([
      { owner: '@acme/payments', files: 2 },
    ])
  })
})
