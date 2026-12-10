import type { Feature } from '@compadr/format'
import { afterAll, describe, expect, it } from 'vitest'
import {
  MAX_UNCITED_FILES,
  pathMatcher,
  withPathFiles,
} from './feature-paths.ts'
import { createDriftReport } from './report.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

describe('pathMatcher', () => {
  it('reads a folder, a file, and the wildcards of a glob', () => {
    const cases: [string, string, boolean][] = [
      ['packages/server/src/trash', 'packages/server/src/trash/a.ts', true],
      ['packages/server/src/trash/', 'packages/server/src/trash/x/b.ts', true],
      ['packages/server/src/trash', 'packages/server/src/trashcan/a.ts', false],
      ['src/jobs/purge.ts', 'src/jobs/purge.ts', true],
      ['src/trash/**', 'src/trash/a.ts', true],
      ['src/trash/**', 'src/trash/deep/er/a.ts', true],
      ['src/trash/**', 'src/trash.ts', false],
      ['src/trash/*', 'src/trash/a.ts', true],
      ['src/trash/*', 'src/trash/deep/a.ts', false],
      ['*', 'main.go', true],
      ['*', 'vfs/fs.go', false],
      ['src/**/*.test.ts', 'src/a.test.ts', true],
      ['src/**/*.test.ts', 'src/x/y/a.test.ts', true],
      ['src/?.ts', 'src/a.ts', true],
      ['./src/a+b.ts', 'src/a+b.ts', true],
    ]
    for (const [pattern, file, expected] of cases) {
      expect([pattern, file, pathMatcher(pattern)(file)]).toEqual([
        pattern,
        file,
        expected,
      ])
    }
  })
})

function feature(paths: string[] | undefined, decisions: number[]): Feature {
  return {
    id: 'trash',
    label: 'Trash',
    main: decisions[0] ?? null,
    ...(paths === undefined ? {} : { paths }),
    source: 'declared',
    decisions,
  }
}

function pathReference(decision: number, resolvedPaths: string[]) {
  return {
    kind: 'path' as const,
    id: `${decision}:${resolvedPaths[0]}:1`,
    decision,
    adrLine: 1,
    column: 1,
    text: resolvedPaths[0]!,
    citedAt: null,
    path: resolvedPaths[0]!,
    lines: null,
    resolvedPaths,
    anchor: null,
  }
}

describe('withPathFiles', () => {
  const files = [
    'src/trash/restore.ts',
    'src/trash/purge.ts',
    'src/trash/views/list.tsx',
    'src/trash/README.md',
    'src/jobs/purge.ts',
    'src/mail/send.ts',
  ]

  it('counts the files of code of each path, and those that a decision of the feature cites', () => {
    const [trash] = withPathFiles(
      [
        feature(
          ['src/trash/**', 'src/jobs/purge.ts', 'src/legacy/**'],
          [35, 41]
        ),
      ],
      {
        references: [
          // A cited folder covers its files.
          pathReference(35, ['src/trash/views']),
          pathReference(41, ['src/trash/restore.ts']),
          // A decision of another feature does not count.
          pathReference(12, ['src/jobs/purge.ts']),
        ],
        // A file of code that cites a decision of the feature counts too,
        // and one that cites a decision of another feature does not.
        citations: [
          { file: 'src/jobs/purge.ts', line: 3, decision: 41, inCode: true },
          { file: 'src/trash/purge.ts', line: 1, decision: 12, inCode: true },
          { file: 'src/trash/purge.ts', line: 9, decision: 35, inCode: false },
        ],
      },
      files
    )
    expect(trash!.pathFiles).toEqual({
      paths: [
        { path: 'src/trash/**', files: 3 },
        { path: 'src/jobs/purge.ts', files: 1 },
        { path: 'src/legacy/**', files: 0 },
      ],
      cited: 3,
      uncited: 1,
      uncitedFiles: ['src/trash/purge.ts'],
    })
  })

  it('counts a file once when two paths match it', () => {
    const [trash] = withPathFiles(
      [feature(['src/trash/**', 'src/trash/restore.ts'], [])],
      { references: [], citations: [] },
      files
    )
    expect(trash!.pathFiles).toMatchObject({ cited: 0, uncited: 3 })
  })

  it('leaves a feature without paths as it is, and bounds the uncited files', () => {
    const many = Array.from({ length: 30 }, (_, i) => `src/big/f-${i}.ts`)
    const [none, big] = withPathFiles(
      [feature(undefined, [1]), feature(['src/big'], [])],
      { references: [], citations: [] },
      many
    )
    expect(none).toEqual(feature(undefined, [1]))
    expect(big!.pathFiles!.uncited).toBe(30)
    expect(big!.pathFiles!.uncitedFiles).toHaveLength(MAX_UNCITED_FILES)
  })
})

describe('createDriftReport with the paths of a feature', () => {
  let fixture: FixtureRepo | undefined
  afterAll(() => fixture?.remove())

  it('reports the files of code of the paths, and those that the records cite', async () => {
    fixture = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/0001-trash.md': [
            '# Trash',
            '',
            '- **Status:** Accepted',
            '',
            '## Decision',
            '',
            'The restore lives in `src/trash/restore.ts`.',
            '',
          ].join('\n'),
          'docs/adr/features.yml': [
            'trash:',
            '  main: 1',
            '  paths:',
            '    - src/trash/**',
            '',
          ].join('\n'),
          'src/trash/restore.ts': 'export {}\n',
          // The code cites the decision: the file counts as cited.
          'src/trash/purge.ts': '// The purge follows ADR-0001.\nexport {}\n',
          'src/trash/notes.md': '# Notes\n',
        },
      },
    ])
    const report = await createDriftReport(fixture.path, {
      generatorVersion: '0.0.0',
    })
    expect(report.features?.[0]?.pathFiles).toEqual({
      paths: [{ path: 'src/trash/**', files: 2 }],
      cited: 2,
      uncited: 0,
      uncitedFiles: [],
    })
  })
})

describe('withPathFiles on a proposed feature', () => {
  it('counts its files, and lists none of them', () => {
    const [proposal] = withPathFiles(
      [{ ...feature(['src/trash/**'], []), source: 'proposed' }],
      { references: [], citations: [] },
      ['src/trash/a.ts', 'src/trash/b.ts']
    )
    expect(proposal!.pathFiles).toEqual({
      paths: [{ path: 'src/trash/**', files: 2 }],
      cited: 0,
      uncited: 2,
    })
  })
})
