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
        data: { proposed: 2 },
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
      ['accept-proposed', { proposed: 1 }],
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
        data: { covered: 1, zones: 4 },
      },
    ])
    const half = report({
      decisions,
      zones: [zone('a', 'strong'), zone('b', 'partial'), zone('c', 'none')],
    })
    expect(kinds(half)).toEqual([])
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
