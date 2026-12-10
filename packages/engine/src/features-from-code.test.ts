import { afterAll, describe, expect, it } from 'vitest'
import {
  isSourceFile,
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
    ).toEqual(['.', 'packages/billing', 'services/tax'])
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
        paths: ['packages/billing/**'],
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
    ]
    const features = proposeFeaturesFromCode(files, [
      { dir: '.', name: 'github.com/acme/pebble' },
      { dir: 'internal/devtools', name: null },
    ])
    expect(features.map(f => [f.id, f.label, f.paths, f.basis?.files])).toEqual(
      [
        ['pebble', 'github.com/acme/pebble', ['*'], 40],
        ['sstable-block', 'sstable/block', ['sstable/block/**'], 7],
        ['sstable', 'sstable', ['sstable/*'], 6],
      ]
    )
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
