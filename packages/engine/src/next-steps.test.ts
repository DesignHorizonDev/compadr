import { describe, expect, it } from 'vitest'
import {
  NextStepListSchema,
  REPORT_SCHEMA_VERSION,
  type Decision,
  type DecisionStatus,
  type DriftReport,
  type Signal,
  type Zone,
  type ZoneCoverage,
} from '@compadr/format'
import {
  COVERAGE_STEP_THRESHOLD,
  nextStepList,
  nextSteps,
} from './next-steps.ts'

function decision(number: number, status: DecisionStatus): Decision {
  return {
    number,
    file: `docs/adr/${String(number).padStart(4, '0')}-d.md`,
    title: `Decision ${number}`,
    status,
    rawStatus: status,
    date: null,
    revisedAt: null,
    lineCount: 10,
    feature: null,
    parent: null,
    amends: [],
    amendedBy: [],
    supersededBy: [],
    codeArea: null,
  }
}

function signal(id: string, level: Signal['level']): Signal {
  return {
    id,
    type: 'path-missing',
    level,
    decision: 1,
    reference: 'r1',
    message: 'The cited path no longer exists.',
  } as Signal
}

function zone(path: string, coverage: ZoneCoverage): Zone {
  return {
    path,
    own: false,
    files: 4,
    linkedFiles: 0,
    crossChecked: 0,
    weight: 0,
    decisions: [],
    folderCited: [],
    coverage,
  }
}

function report(parts: Partial<DriftReport> = {}): DriftReport {
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    generator: { name: 'compadr', version: '0.0.0' },
    repository: {
      name: 'example',
      ref: 'origin/HEAD',
      commit: 'a1b2c3d',
      adrDir: 'architecture/decisions',
    },
    generatedAt: '2026-12-08T09:00:00Z',
    decisions: [],
    references: [],
    citations: [],
    signals: [],
    families: [],
    ...parts,
  }
}

const kinds = (r: DriftReport) => nextSteps(r).map(step => step.kind)

describe('nextSteps', () => {
  it('asks for a first record when the folder holds none', () => {
    const steps = nextSteps(report({ zones: [zone('src/a', 'none')] }))
    expect(steps).toEqual([
      {
        kind: 'write-first-decision',
        target: { kind: 'repository' },
        method: 'automatic',
        verification: 'has-decision',
        data: { decisionsDir: 'architecture/decisions' },
      },
    ])
  })

  it('names the documents that look like decisions before the first record', () => {
    const steps = nextSteps(
      report({
        inventory: {
          documents: 20,
          probableDecisions: 8,
          drafts: 4,
          citations: 600,
          citingFiles: 216,
          brokenCitations: 3,
        },
      })
    )
    expect(steps.map(s => s.kind)).toEqual([
      'candidate-documents',
      'write-first-decision',
    ])
    expect(steps[0]).toEqual({
      kind: 'candidate-documents',
      target: { kind: 'repository' },
      method: 'automatic',
      verification: 'has-decision',
      data: {
        probableDecisions: 8,
        drafts: 4,
        citations: 600,
        citingFiles: 216,
      },
    })
  })

  it('gives no step of documents when the inventory finds none', () => {
    const inventory = {
      documents: 5,
      probableDecisions: 0,
      drafts: 0,
      citations: 0,
      citingFiles: 0,
      brokenCitations: 0,
    }
    expect(kinds(report({ inventory }))).toEqual(['write-first-decision'])
  })

  it('asks to accept a decision when none is accepted', () => {
    const steps = nextSteps(
      report({ decisions: [decision(4, 'proposed'), decision(2, 'proposed')] })
    )
    expect(steps).toEqual([
      {
        kind: 'accept-decision',
        target: { kind: 'decision', number: 2 },
        method: 'automatic',
        verification: 'has-accepted-decision',
        data: { proposed: 2, proposedDecisions: '2,4' },
      },
    ])
  })

  it('orders broken signals, signals to review, then proposed decisions', () => {
    const r = report({
      decisions: [decision(1, 'accepted'), decision(7, 'proposed')],
      signals: [
        signal('s1', 'review'),
        signal('s2', 'broken'),
        signal('s3', 'broken'),
        signal('s4', 'order'),
        signal('s5', 'info'),
      ],
    })
    const steps = nextSteps(r)
    expect(steps.map(s => [s.kind, s.data])).toEqual([
      ['fix-broken', { broken: 2 }],
      ['review-signals', { review: 1 }],
      ['accept-proposed', { proposed: 1, proposedDecisions: '7' }],
    ])
    expect(steps[2]!.target).toEqual({ kind: 'decision', number: 7 })
  })

  it('proposes to read the coverage below half of the zones covered', () => {
    const decisions = [decision(1, 'accepted')]
    expect(COVERAGE_STEP_THRESHOLD).toBe(0.5)
    const low = report({
      decisions,
      zones: [
        zone('a', 'strong'),
        zone('b', 'thin'),
        zone('c', 'folder-only'),
        zone('d', 'none'),
      ],
    })
    expect(nextSteps(low)).toEqual([
      {
        kind: 'read-coverage',
        target: { kind: 'repository' },
        method: 'automatic',
        verification: 'half-zones-covered',
        data: {
          covered: 1,
          zones: 4,
          largestUncoveredZone: 'b',
          largestUncoveredZoneFiles: 4,
          largestUncoveredZoneCoverage: 'thin',
        },
      },
    ])
    const half = report({
      decisions,
      zones: [zone('a', 'strong'), zone('b', 'partial'), zone('c', 'none')],
    })
    expect(kinds(half)).toEqual([])
  })

  it('dates the oldest citation of the broken signals and of those to review', () => {
    const reference = (id: string, citedAt: string | null) =>
      ({ id, citedAt }) as DriftReport['references'][number]
    const r = report({
      decisions: [decision(1, 'accepted')],
      references: [
        reference('r1', '2025-03-02T09:00:00Z'),
        reference('r2', '2024-11-20T08:00:00Z'),
        reference('r3', null),
      ],
      signals: [
        { ...signal('s1', 'broken'), reference: 'r1' } as Signal,
        { ...signal('s2', 'broken'), reference: 'r2' } as Signal,
        // A broken signal without a reference has no date of citation.
        {
          id: 's3',
          type: 'unknown-decision-cited',
          level: 'broken',
          decision: 9,
          file: 'src/a.ts',
          line: 1,
        },
        // A signal to review carries its own date of citation.
        {
          id: 's4',
          type: 'cited-line-changed',
          level: 'review',
          decision: 1,
          reference: 'r3',
          citedAt: '2025-06-01T10:00:00Z',
          lineChangedAt: '2025-07-01T10:00:00Z',
        },
      ],
    })
    expect(nextSteps(r).map(s => [s.kind, s.data])).toEqual([
      ['fix-broken', { broken: 3, oldestCitedAt: '2024-11-20T08:00:00Z' }],
      ['review-signals', { review: 1, oldestCitedAt: '2025-06-01T10:00:00Z' }],
    ])
  })

  it('leaves out the date when no signal carries one', () => {
    const r = report({
      decisions: [decision(1, 'accepted')],
      references: [
        { id: 'r1', citedAt: null } as DriftReport['references'][number],
      ],
      signals: [signal('s1', 'broken')],
    })
    expect(nextSteps(r)[0]!.data).toEqual({ broken: 1 })
  })

  it('names the largest uncovered zone, the first path on a tie', () => {
    const decisions = [decision(1, 'accepted')]
    const sized = (path: string, coverage: ZoneCoverage, files: number) => ({
      ...zone(path, coverage),
      files,
    })
    const tie = report({
      decisions,
      zones: [
        sized('src/web', 'none', 9),
        sized('src/api', 'folder-only', 9),
        sized('src/core', 'strong', 30),
        sized('lib', 'thin', 2),
      ],
    })
    expect(nextSteps(tie)[0]!.data).toMatchObject({
      largestUncoveredZone: 'src/api',
      largestUncoveredZoneFiles: 9,
      largestUncoveredZoneCoverage: 'folder-only',
    })
    const empty = report({
      decisions,
      zones: [
        sized('a', 'strong', 3),
        sized('b', 'none', 0),
        sized('c', 'none', 0),
      ],
    })
    expect(nextSteps(empty)[0]!.data).toEqual({ covered: 1, zones: 3 })
  })

  it('gives no step for a report without zones', () => {
    expect(kinds(report({ decisions: [decision(1, 'accepted')] }))).toEqual([])
    expect(
      kinds(report({ decisions: [decision(1, 'accepted')], zones: [] }))
    ).toEqual([])
  })

  it('counts a rejected or superseded decision as no accepted decision', () => {
    const r = report({
      decisions: [decision(1, 'superseded'), decision(2, 'rejected')],
    })
    expect(kinds(r)).toEqual([])
  })
})

describe('nextStepList', () => {
  it('names the folder of the records and follows the schema', () => {
    const list = nextStepList(report())
    expect(list.repository).toEqual({
      name: 'example',
      ref: 'origin/HEAD',
      commit: 'a1b2c3d',
      decisionsDir: 'architecture/decisions',
    })
    expect(NextStepListSchema.parse(list)).toEqual(list)
  })
})
