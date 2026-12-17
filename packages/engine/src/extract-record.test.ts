import type { DriftReport, ExtractedDecision } from '@compadr/format'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { draftExtractedDecisions, plainMarkdown } from './extract-record.ts'
import { readExtractSource, type ExtractSource } from './extract.ts'
import { createDriftReport } from './report.ts'
import { Repository } from './repository.ts'
import { createFixtureRepo, type FixtureRepo } from './testing/fixture-repo.ts'

// A fictitious repository whose design note holds the decisions of the
// offline sync. Section 2 only holds a heading: its subsections carry its
// decisions, and the files that cite it.
const SYNC = `# Sync design

Status: Approved on 2026-03-02

## 1. Purpose

This note states how the client writes while the network is away.

## 2. Queue

### 2.1 Order of the writes

The client must queue every write while it is offline, and it sends them in
the order of their creation.

### 2.2 Retries

A failed write is sent again three times at most, then the client shows it
to the person.
`

const CACHE = `# Cache design

Status: approved

## Rules

The decision: the cache must expire after one hour. This rule is
authoritative, and the client must not read an expired entry.
`

const FILES = {
  'docs/design/sync.md': SYNC,
  'docs/design/cache.md': CACHE,
  'src/queue.ts':
    '// docs/design/sync.md §2.1\n// docs/design/sync.md §2\nexport {}\n',
  'src/retry.ts': '// docs/design/sync.md §2.2\nexport {}\n',
  'src/cache.ts': '// docs/design/cache.md\nexport {}\n',
  // Files that hold secrets by their nature cite the note too.
  '.env': '# docs/design/sync.md §2.1\nTOKEN=x\n',
  'deploy/server.key': 'docs/design/sync.md §2.1\n',
}

const decision = (
  fields: Partial<ExtractedDecision> & Pick<ExtractedDecision, 'section'>
): ExtractedDecision => ({
  title: 'Queue the writes',
  rule: 'The client queues every write while it is offline.',
  quote: 'The client must queue every write while it is offline',
  sourceStatus: 'Approved on 2026-03-02',
  feature: 'offline-sync',
  relations: [],
  decision: 'The client queues every write while it is offline.',
  ...fields,
})

describe('draftExtractedDecisions', () => {
  let fixture: FixtureRepo
  let source: ExtractSource
  let report: DriftReport

  beforeAll(async () => {
    fixture = createFixtureRepo([
      { date: '2026-03-02T09:00:00Z', files: FILES },
    ])
    const repo = await Repository.open(fixture.path, 'HEAD')
    source = await readExtractSource(repo, 'docs/design/sync.md', {
      name: 'shop',
    })
    report = await createDriftReport(fixture.path, {
      generatorVersion: '0.0.0',
    })
  }, 30_000)

  afterAll(() => fixture.remove())

  it('keeps the files that hold secrets by their nature out of the citations', () => {
    const files = source.citations.flatMap(entry =>
      entry.files.map(file => file.file)
    )
    expect(files).toContain('src/queue.ts')
    expect(files).not.toContain('.env')
    expect(files).not.toContain('deploy/server.key')
    expect(JSON.stringify(source)).not.toContain('server.key')
  })

  it('writes a proposed record with its source, its status and its files', () => {
    const [record, second] = draftExtractedDecisions(
      report,
      source,
      [
        decision({
          section: '2.1',
          relations: [
            { type: 'amends', section: '2.2', document: null, other: null },
            {
              type: 'supersedes',
              section: null,
              document: 'docs/design/cache.md',
              other: null,
            },
            {
              type: 'amends',
              section: null,
              document: null,
              other: 'Note 12',
            },
          ],
        }),
        decision({
          title: 'Retry three times',
          section: '2.2',
          sourceStatus: null,
        }),
      ],
      null,
      '2026-03-10'
    )
    expect(record!.path).toBe('docs/adr/0001-queue-the-writes.md')
    expect(record!.number).toBe(1)
    expect(record!.section).toBe('2.1')
    expect(record!.notes).toEqual([
      'The repository does not declare the feature "offline-sync" yet.',
    ])
    // The files of the section, then those of its parent, which only holds
    // a heading.
    expect(record!.files).toEqual(['src/queue.ts'])
    expect(record!.content).toBe(`---
status: proposed
date: 2026-03-10
compadr:
  feature: offline-sync
  rule: The client queues every write while it is offline.
---

# 1. Queue the writes


## Context

_To be written._

## Decision

The client queues every write while it is offline.

Source: [Sync design, 2.1 Order of the writes](../design/sync.md#21-order-of-the-writes)

Source status: Approved on 2026-03-02

Relations that the source states:

- Amends section 2.2 of the same document (2.2 Retries).
- Supersedes [docs/design/cache.md](../design/cache.md).
- Amends "Note 12", a document outside the inventory.

Files that cite the source section:

- \`src/queue.ts\` (2 citations)

## Consequences

_To be written._
`)
    // The second record takes the next number, and says that the source
    // states no status.
    expect(second!.path).toBe('docs/adr/0002-retry-three-times.md')
    expect(second!.content).toContain('# 2. Retry three times')
    expect(second!.content).toContain('Source status: not stated')
    expect(second!.content).toContain('- `src/retry.ts` (1 citation)')
    expect(second!.content).not.toContain('Relations that the source states')
  })

  it('numbers after the records that the same extraction wrote already', () => {
    const taken = draftExtractedDecisions(
      report,
      source,
      [decision({ section: '2.1' })],
      null,
      '2026-03-10'
    )
    const [next] = draftExtractedDecisions(
      report,
      source,
      [decision({ section: '2.1' }), decision({ section: '9' })],
      null,
      '2026-03-10',
      taken
    )
    expect(next!.path).toBe('docs/adr/0002-queue-the-writes.md')
  })

  it('writes a record that the report reads without an error, with its code references', async () => {
    const records = draftExtractedDecisions(
      report,
      source,
      [
        decision({
          section: '2.1',
          relations: [
            { type: 'amends', section: '2.2', document: null, other: null },
          ],
        }),
        decision({ title: 'Retry three times', section: '2.2' }),
      ],
      null,
      '2026-03-10'
    )
    const written = createFixtureRepo([
      {
        date: '2026-03-10T09:00:00Z',
        files: {
          ...FILES,
          ...Object.fromEntries(records.map(r => [r.path, r.content])),
        },
      },
    ])
    try {
      const after = await createDriftReport(written.path, {
        generatorVersion: '0.0.0',
      })
      expect(
        after.decisions.map(d => [d.number, d.title, d.status, d.amends])
      ).toEqual([
        [1, 'Queue the writes', 'proposed', []],
        [2, 'Retry three times', 'proposed', []],
      ])
      expect(after.decisions[0]!.rule?.text).toBe(
        'The client queues every write while it is offline.'
      )
      expect(after.features?.map(f => [f.id, f.decisions])).toEqual([
        ['offline-sync', [1, 2]],
      ])
      expect(
        after.references
          .filter(reference => reference.decision === 1)
          .map(reference => (reference.kind === 'path' ? reference.path : null))
      ).toEqual(['src/queue.ts'])
      expect(after.signals).toEqual([])
    } finally {
      written.remove()
    }
  }, 30_000)

  it('keeps a text of the service from opening a section, a front matter or a block', async () => {
    const hostile = [
      'Do it.',
      '',
      '## Consequences',
      '',
      'Injected.',
      '',
      '---',
      'status: accepted',
      '---',
      '',
      'Setext heading',
      '===',
      '',
      '  # Context',
      '',
      '```',
      '## Decision',
      '<!-- the rest of the record',
    ].join('\n')
    expect(plainMarkdown(hostile).split('\n')).toEqual([
      'Do it.',
      '',
      '\\## Consequences',
      '',
      'Injected.',
      '',
      '\\---',
      'status: accepted',
      '\\---',
      '',
      'Setext heading',
      '\\===',
      '',
      '  \\# Context',
      '',
      '\\```',
      '\\## Decision',
      '<\\!-- the rest of the record',
    ])
    // A list, an emphasis and a rule drawn with spaces.
    expect(plainMarkdown('- one\n* * *\n**bold**\n-- two')).toBe(
      '- one\n\\* * *\n**bold**\n-- two'
    )
    const [record] = draftExtractedDecisions(
      report,
      source,
      [
        decision({
          title: 'Queue\n## Status\n\naccepted',
          rule: 'Queue the writes.\n---\nstatus: accepted',
          sourceStatus: 'Approved\n\n## Consequences',
          section: '2.1',
          decision: hostile,
          relations: [
            {
              type: 'amends',
              section: null,
              document: null,
              other: 'Note 12\n\n## Context',
            },
          ],
        }),
      ],
      null,
      '2026-03-10'
    )
    const lines = record!.content.split('\n')
    const headings = lines.filter(line => /^#{1,6}\s/.test(line))
    expect(headings).toEqual([
      '# 1. Queue ## Status accepted',
      '## Context',
      '## Decision',
      '## Consequences',
    ])
    // The front matter of the record, and no other.
    expect(lines.filter(line => line === '---')).toHaveLength(2)
    expect(lines.indexOf('---')).toBe(0)
    expect(lines.filter(line => /^\s*(?:```|~~~)/.test(line))).toEqual([])
    expect(record!.content).not.toContain('<!--')
    const written = createFixtureRepo([
      {
        date: '2026-03-10T09:00:00Z',
        files: { ...FILES, [record!.path]: record!.content },
      },
    ])
    try {
      const after = await createDriftReport(written.path, {
        generatorVersion: '0.0.0',
      })
      expect(after.decisions.map(d => [d.number, d.status])).toEqual([
        [1, 'proposed'],
      ])
      expect(after.decisions[0]!.rule?.text).toBe(
        'Queue the writes. --- status: accepted'
      )
      // The list of the files still follows the text, outside any block.
      expect(
        after.references.map(reference =>
          reference.kind === 'path' ? reference.path : null
        )
      ).toEqual(['src/queue.ts'])
    } finally {
      written.remove()
    }
  }, 30_000)

  it('follows the language of a French document when no record exists', () => {
    const [record] = draftExtractedDecisions(
      report,
      {
        ...source,
        document: { ...source.document, title: 'Conception de la file' },
        sections: source.sections.map(section => ({
          ...section,
          title: section.title === null ? null : `${section.title} de la file`,
        })),
      },
      [decision({ section: '2.2' })],
      null,
      '2026-03-10'
    )
    expect(record!.content).toContain('## Décision')
    expect(record!.content).toContain('Statut de la source : Approved')
    expect(record!.content).toContain('Fichiers qui citent la section source :')
  })
})
