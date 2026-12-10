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
  })
})

describe('packageFolders and packageName', () => {
  it('finds the folders of the manifests, outside the root', () => {
    expect(
      packageFolders([
        'package.json',
        'packages/billing/package.json',
        'services/tax/pyproject.toml',
        'node_modules/x/package.json',
        'packages/billing/src/a.ts',
      ])
    ).toEqual(['packages/billing', 'services/tax'])
  })

  it('reads the name of a package, if any', () => {
    expect(packageName('{"name": "@atlas/billing"}')).toBe('@atlas/billing')
    expect(packageName('{"private": true}')).toBeNull()
    expect(packageName('not json')).toBeNull()
  })
})

describe('proposeFeaturesFromCode', () => {
  it('proposes one feature per package, then per zone of the other files', () => {
    const files = [
      ...sources('packages/billing/src', 23),
      ...sources('packages/billing/plugins/pdf', 3),
      ...sources('src/invoices', 11),
      ...sources('src/menu', 2),
      ...sources('scripts', 4),
      'index.ts',
    ]
    expect(
      proposeFeaturesFromCode(files, [
        { dir: 'packages/billing', name: '@atlas/billing' },
        { dir: 'packages/billing/plugins/pdf', name: null },
        { dir: 'packages/empty', name: '@atlas/empty' },
      ])
    ).toEqual([
      {
        id: 'billing',
        label: 'Billing',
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
        id: 'pdf',
        label: 'Pdf',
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
      {
        id: 'invoices',
        label: 'Invoices',
        main: null,
        paths: ['src/invoices/**'],
        source: 'proposed',
        decisions: [],
        basis: { kind: 'zone', path: 'src/invoices', files: 11 },
      },
    ])
  })

  it('suffixes a repeated identifier', () => {
    const features = proposeFeaturesFromCode(
      [...sources('a/billing', 1), ...sources('b/billing', 1)],
      [
        { dir: 'a/billing', name: null },
        { dir: 'b/billing', name: null },
      ]
    )
    expect(features.map(f => [f.id, f.label])).toEqual([
      ['billing', 'Billing'],
      ['billing-2', 'Billing'],
    ])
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
    expect(report.features?.map(f => ({ id: f.id, basis: f.basis }))).toEqual([
      {
        id: 'billing',
        basis: {
          kind: 'package',
          path: 'packages/billing',
          name: '@atlas/billing',
          files: 2,
        },
      },
      { id: 'trash', basis: { kind: 'zone', path: 'server/trash', files: 5 } },
    ])
  })
})
