import { describe, expect, it } from 'vitest'
import { navCounts, navigation } from './navigation.ts'
import {
  makeDecision,
  makeDriftReport,
  makeFeatureReport,
  makeReport,
} from './testing/report.ts'

describe('navigation', () => {
  it('follows the work on a repository: start, understand, fix, publish', () => {
    const groups = navigation(false)
    expect(groups.map(({ group }) => group)).toEqual([
      'Start',
      'Understand',
      'Fix',
      'Publish',
    ])
    expect(groups.map(({ views }) => views.map(view => view.label))).toEqual([
      ['Overview'],
      ['Decisions', 'Feature map', 'Documents', 'Files', 'Coverage'],
      ['Drift', 'Links to repair', 'Reviews'],
      ['Draft changes'],
    ])
    // The overview speaks for itself: its group has no visible title.
    expect(groups.map(({ titled }) => titled)).toEqual([
      false,
      true,
      true,
      true,
    ])
  })

  it('adds the settings of a portal after the publication', () => {
    const groups = navigation(true)
    expect(groups.at(-1)?.group).toBe('Settings')
    expect(groups.at(-1)?.views.map(view => view.label)).toEqual([
      'Account',
      'People',
      'Integrations',
      'AI credits',
    ])
  })
})

describe('navCounts', () => {
  it('counts the decisions, the broken signals and the proposed decisions', () => {
    const report = makeDriftReport()
    const broken = report.signals.filter(s => s.level === 'broken').length
    const proposed = report.decisions.filter(
      d => d.status === 'proposed'
    ).length
    const counts = navCounts(report, 2)
    expect(counts.decisions?.value).toBe(report.decisions.length)
    expect(counts.drift).toEqual(
      broken === 0
        ? undefined
        : {
            value: broken,
            label: broken === 1 ? 'broken signal' : 'broken signals',
            broken: true,
          }
    )
    expect(counts.reviews?.value).toBe(proposed === 0 ? undefined : proposed)
    expect(counts.draft).toEqual({ value: 2, label: 'commits in the draft' })
  })

  it('leaves out a count of zero, but keeps the draft at zero', () => {
    const report = makeReport({}, { decisions: [makeDecision(1)] })
    expect(navCounts(report, 0)).toEqual({
      decisions: { value: 1, label: 'decision' },
      draft: { value: 0, label: 'commits in the draft' },
    })
  })

  it('counts the declared features, and not the proposals', () => {
    const report = makeFeatureReport()
    const declared = report.features![0]!
    expect(navCounts(report, undefined)['feature-map']).toEqual({
      value: 1,
      label: 'declared feature',
    })
    const proposals = {
      ...report,
      features: [{ ...declared, source: 'proposed' as const }],
    }
    expect(navCounts(proposals, undefined)['feature-map']).toBeUndefined()
  })

  it('counts the declared features of a repository without a decision', () => {
    const report = makeFeatureReport()
    const withoutRecords = { ...report, decisions: [] }
    expect(navCounts(withoutRecords, 1)).toEqual({
      'feature-map': { value: 1, label: 'declared feature' },
      draft: { value: 1, label: 'commit in the draft' },
    })
  })

  it('counts only the draft of a repository without a decision', () => {
    const report = makeReport(
      {},
      {
        signals: makeDriftReport().signals.filter(s => s.level === 'broken'),
      }
    )
    expect(navCounts(report, 1)).toEqual({
      draft: { value: 1, label: 'commit in the draft' },
    })
    expect(navCounts(undefined, undefined)).toEqual({})
  })
})
