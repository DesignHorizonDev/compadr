import { afterAll, describe, expect, it } from 'vitest'
import {
  isSourceFile,
  isTestFile,
  packageFolders,
  packageName,
  proposeFeaturesFromCode,
} from './features-from-code.ts'
import { createDriftReport } from './report.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

/** `count` source files in a folder. */
function sources(dir: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${dir}/file-${i}.ts`)
}

describe('isSourceFile', () => {
  it('keeps the source code, and leaves out tests, data and built files', () => {
    expect(isSourceFile('packages/billing/src/invoice.ts')).toBe(true)
    expect(isSourceFile('server/app.py')).toBe(true)
    expect(isSourceFile('packages/billing/src/invoice.test.ts')).toBe(false)
    expect(isSourceFile('packages/billing/package.json')).toBe(false)
    expect(isSourceFile('packages/billing/dist/index.js')).toBe(false)
    expect(isSourceFile('docs/guide.md')).toBe(false)
    expect(isSourceFile('Makefile')).toBe(false)
    expect(isSourceFile('internal/testutils/fake.go')).toBe(false)
    expect(isSourceFile('bench/read.go')).toBe(false)
    // A folder of tools or scripts can be the product.
    expect(isSourceFile('tools/release.ts')).toBe(true)
  })

  it('leaves out a test that only its name marks', () => {
    expect(isSourceFile('vfs/fs_test.go')).toBe(false)
    expect(isSourceFile('billing/test_invoice.py')).toBe(false)
    expect(isSourceFile('lib/billing/invoice_spec.rb')).toBe(false)
    expect(isSourceFile('src/invoice.spec.tsx')).toBe(false)
    // The rule reads the name in any language, and a helper named as a test.
    expect(isSourceFile('src/parser_test.ts')).toBe(false)
    expect(isSourceFile('src/split_test.rs')).toBe(false)
    expect(isSourceFile('billing/test_utils.py')).toBe(false)
    // A name that only holds the word is not a test.
    expect(isSourceFile('billing/testing.py')).toBe(true)
    expect(isSourceFile('src/contest.ts')).toBe(true)
    expect(isSourceFile('src/latest_test_run.go')).toBe(true)
  })
})

describe('isTestFile', () => {
  it('reads a test from its name or from its folder', () => {
    expect(isTestFile('src/billing/invoice.test.ts')).toBe(true)
    expect(isTestFile('src/billing/invoice.spec.tsx')).toBe(true)
    expect(isTestFile('vfs/fs_test.go')).toBe(true)
    expect(isTestFile('billing/test_invoice.py')).toBe(true)
    expect(isTestFile('lib/billing/invoice_spec.rb')).toBe(true)
    expect(isTestFile('src/billing/__tests__/invoice.ts')).toBe(true)
    // A helper of code in a folder of tests, or named as a test, counts.
    expect(isTestFile('billing/tests/conftest.py')).toBe(true)
    expect(isTestFile('billing/test_utils.py')).toBe(true)
    expect(isTestFile('src/parser_test.ts')).toBe(true)
    expect(isTestFile('packages/e2e/checkout.ts')).toBe(true)
  })

  it('leaves out the source code, the data and the fixtures of the tests', () => {
    expect(isTestFile('src/billing/invoice.ts')).toBe(false)
    expect(isTestFile('src/billing/invoice.stories.tsx')).toBe(false)
    expect(isTestFile('src/billing/tests/README.md')).toBe(false)
    expect(isTestFile('src/billing/tests/data.json')).toBe(false)
    expect(isTestFile('src/billing/tests/fixtures/invoice.ts')).toBe(false)
    expect(isTestFile('internal/testdata/sample.go')).toBe(false)
    expect(isTestFile('node_modules/x/test/a.js')).toBe(false)
  })

  it('never keeps a file that isSourceFile keeps', () => {
    for (const file of [
      'src/a.ts',
      'src/a.test.ts',
      'src/__tests__/a.ts',
      'pkg/a_test.go',
      'pkg/test_a.py',
      'tools/a.ts',
    ]) {
      expect([file, isSourceFile(file) && isTestFile(file)]).toEqual([
        file,
        false,
      ])
    }
  })
})

describe('packageFolders and packageName', () => {
  it('finds the folders of the manifests, the root included', () => {
    expect(
      packageFolders([
        'go.mod',
        'packages/billing/package.json',
        'services/tax/pyproject.toml',
        'node_modules/x/package.json',
        'internal/devtools/go.mod',
        'packages/billing/src/a.ts',
      ])
    ).toEqual(['.', 'internal/devtools', 'packages/billing', 'services/tax'])
  })

  it('reads the name of a package or of a Go module, if any', () => {
    expect(packageName('{"name": "@atlas/billing"}')).toBe('@atlas/billing')
    expect(packageName('{"private": true}')).toBeNull()
    expect(packageName('not json')).toBeNull()
    expect(
      packageName('module github.com/acme/pebble\n\ngo 1.22\n', 'go.mod')
    ).toBe('github.com/acme/pebble')
  })
})

describe('proposeFeaturesFromCode', () => {
  it('proposes the packages and the zones, the largest first, named by their path', () => {
    const files = [
      ...sources('packages/billing/src', 23),
      ...sources('packages/billing/plugins/pdf', 3),
      ...sources('src/invoices', 11),
      ...sources('src/menu', 2),
      ...sources('scripts', 6),
      'index.ts',
    ]
    expect(
      proposeFeaturesFromCode(files, [
        { dir: '.', name: 'atlas' },
        { dir: 'packages/billing', name: '@atlas/billing' },
        { dir: 'packages/billing/plugins/pdf', name: null },
        { dir: 'packages/empty', name: '@atlas/empty' },
      ])
    ).toEqual([
      {
        id: 'billing',
        label: '@atlas/billing',
        main: null,
        // The nested package owns its folder: the paths leave it out.
        paths: ['packages/billing/src/**'],
        source: 'proposed',
        decisions: [],
        basis: {
          kind: 'package',
          path: 'packages/billing',
          name: '@atlas/billing',
          files: 23,
        },
      },
      {
        id: 'invoices',
        label: 'src/invoices',
        main: null,
        paths: ['src/invoices/**'],
        source: 'proposed',
        decisions: [],
        basis: { kind: 'zone', path: 'src/invoices', files: 11 },
      },
      {
        id: 'scripts',
        label: 'scripts',
        main: null,
        paths: ['scripts/**'],
        source: 'proposed',
        decisions: [],
        basis: { kind: 'zone', path: 'scripts', files: 6 },
      },
      {
        id: 'billing-plugins-pdf',
        label: 'packages/billing/plugins/pdf',
        main: null,
        paths: ['packages/billing/plugins/pdf/**'],
        source: 'proposed',
        decisions: [],
        basis: {
          kind: 'package',
          path: 'packages/billing/plugins/pdf',
          files: 3,
        },
      },
    ])
  })

  it('proposes the module of the root, and keeps a parent zone to its own folder', () => {
    const files = [
      ...sources('', 0),
      ...Array.from({ length: 40 }, (_, i) => `db-${i}.go`),
      ...Array.from({ length: 6 }, (_, i) => `sstable/table-${i}.go`),
      ...Array.from({ length: 7 }, (_, i) => `sstable/block/block-${i}.go`),
      ...Array.from({ length: 3 }, (_, i) => `internal/devtools/tool-${i}.go`),
      ...Array.from({ length: 5 }, (_, i) => `vfs/fs-${i}.go`),
      ...Array.from({ length: 2 }, (_, i) => `vfs/errorfs/err-${i}.go`),
    ]
    const features = proposeFeaturesFromCode(files, [
      { dir: '.', name: 'github.com/acme/pebble' },
      { dir: 'internal/devtools', name: null },
    ])
    expect(features.map(f => [f.id, f.label, f.paths, f.basis?.files])).toEqual(
      [
        ['pebble', 'pebble', ['*'], 40],
        ['sstable-block', 'sstable/block', ['sstable/block/**'], 7],
        // A subfolder too small for a proposal stays in its parent.
        ['vfs', 'vfs', ['vfs/**'], 7],
        ['sstable', 'sstable', ['sstable/*'], 6],
        ['internal-devtools', 'internal/devtools', ['internal/devtools/**'], 3],
      ]
    )
  })

  it('gives no feature to the root of a monorepo without code at the root', () => {
    const features = proposeFeaturesFromCode(
      [
        ...sources('packages/billing/src', 6),
        ...sources('packages/tax/src', 5),
      ],
      [
        { dir: '.', name: 'atlas' },
        { dir: 'packages/billing', name: '@atlas/billing' },
        { dir: 'packages/tax', name: '@atlas/tax' },
      ]
    )
    expect(features.map(f => [f.id, f.paths])).toEqual([
      ['billing', ['packages/billing/**']],
      ['tax', ['packages/tax/**']],
    ])
  })

  it('keeps in a zone its subfolders that no proposal holds', () => {
    const features = proposeFeaturesFromCode(
      [
        ...Array.from({ length: 6 }, (_, i) => `vfs/fs-${i}.go`),
        ...Array.from({ length: 3 }, (_, i) => `vfs/errorfs/err-${i}.go`),
        ...Array.from({ length: 2 }, (_, i) => `vfs/vfstest/test-${i}.go`),
      ],
      []
    )
    expect(features.map(f => [f.id, f.paths, f.basis?.files])).toEqual([
      ['vfs', ['vfs/**'], 11],
    ])
  })

  it('labels a Go module by its last part, without its major version', () => {
    const features = proposeFeaturesFromCode(
      sources('', 0).concat(
        Array.from({ length: 5 }, (_, i) => `main-${i}.go`)
      ),
      [{ dir: '.', name: 'github.com/acme/pebble/v2' }]
    )
    expect(features.map(f => [f.id, f.label, f.basis?.name])).toEqual([
      ['pebble', 'pebble', 'github.com/acme/pebble/v2'],
    ])
  })

  it('leaves out a root with a few files, as a zone', () => {
    expect(
      proposeFeaturesFromCode(
        ['vite.config.ts', 'eslint.config.js'],
        [{ dir: '.', name: 'atlas' }]
      )
    ).toEqual([])
  })
})

describe('createDriftReport of a repository without a record', () => {
  let fixture: FixtureRepo | undefined
  afterAll(() => fixture?.remove())

  it('proposes the features of its packages and zones', async () => {
    fixture = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'package.json': '{"name": "atlas", "private": true}',
          'packages/billing/package.json': '{"name": "@atlas/billing"}',
          ...Object.fromEntries(
            sources('packages/billing/src', 2).map(f => [f, 'export {}\n'])
          ),
          ...Object.fromEntries(
            sources('server/trash', 5).map(f => [f, 'export {}\n'])
          ),
        },
      },
    ])
    const report = await createDriftReport(fixture.path, {
      generatorVersion: '0.0.0',
    })
    expect(report.decisions).toEqual([])
    // The zone holds more files than the package: it comes first.
    expect(report.features?.map(f => ({ id: f.id, basis: f.basis }))).toEqual([
      {
        id: 'server-trash',
        basis: { kind: 'zone', path: 'server/trash', files: 5 },
      },
      {
        id: 'billing',
        basis: {
          kind: 'package',
          path: 'packages/billing',
          name: '@atlas/billing',
          files: 2,
        },
      },
    ])
  })
})
