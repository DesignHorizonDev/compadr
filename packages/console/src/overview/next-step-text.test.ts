import type { NextStep, NextStepList } from '@compadr/format'
import { describe, expect, it } from 'vitest'
import { nextStepText, nextStepTexts, noStepText } from './next-step-text.ts'

const repository = { kind: 'repository' } as const

function list(...steps: NextStep[]): NextStepList {
  return {
    schemaVersion: 1,
    repository: {
      name: 'billing-api',
      ref: 'main',
      commit: '4f1c2a9e0000000000000000000000000000000',
      decisionsDir: 'docs/decisions',
    },
    steps,
  }
}

function step(
  kind: string,
  data: NextStep['data'] = {},
  target: NextStep['target'] = repository
): NextStep {
  return { kind, target, method: 'automatic', verification: 'check', data }
}

describe('nextStepText', () => {
  it('names the folder that was read, and the files that are not records', () => {
    const first = step('write-first-decision', {
      decisionsDir: 'docs/decisions',
      decisionsDirSource: 'detected',
      ignoredFiles: 2,
    })
    expect(nextStepText(first, list(first))).toEqual({
      text: 'billing-api has no decision record in docs/decisions. Write a first record in this folder, or create one from a template. 2 other files of the folder are not named like a record (NNNN-title.md).',
      action: { view: 'decisions', label: 'Open Decisions' },
      blocking: false,
      firstRecord: true,
    })
  })

  it('opens the first proposed decision', () => {
    const accept = step(
      'accept-decision',
      { proposed: 3 },
      {
        kind: 'decision',
        number: 4,
      }
    )
    expect(nextStepText(accept, list(accept))).toEqual({
      text: 'billing-api has 3 proposed decisions and none accepted. The coverage stays at zero until a decision is accepted.',
      action: { view: 'decisions', label: 'Open ADR 0004', decision: 4 },
      blocking: false,
    })
  })

  it('writes each known kind, and nothing for an unknown kind', () => {
    const steps = [
      step('fix-broken', { broken: 1 }),
      step('review-signals', { review: 4 }),
      step(
        'accept-proposed',
        { proposed: 1 },
        { kind: 'decision', number: 12 }
      ),
      step('read-coverage', { covered: 1, zones: 6 }),
      step('declare-features'),
    ]
    expect(
      steps.map(s => {
        const text = nextStepText(s, list(...steps))
        return text && [text.text, text.action?.view]
      })
    ).toEqual([
      [
        'billing-api has 1 broken signal. Each one marks a decision that no longer matches the code.',
        'drift',
      ],
      [
        'billing-api has 4 signals to review. A person checks that the cited code still follows its decision.',
        'drift',
      ],
      [
        'billing-api has 1 proposed decision that waits for acceptance.',
        'decisions',
      ],
      [
        '1 of 6 zones of billing-api are covered. The Coverage view lists the zones without a decision.',
        'coverage',
      ],
      null,
    ])
  })

  it('shows the sentence of the server under a failed computation, and nothing else', () => {
    const failed = step('report-failed', { message: ' git failed ' })
    expect(nextStepText(failed, list(failed))).toEqual({
      text: 'The last computation of the report of billing-api failed.',
      action: null,
      blocking: true,
      pill: { tone: 'broken', label: 'Failed' },
      detail: 'git failed',
    })
    const bare = step('report-failed', { reason: 'timeout' })
    expect(nextStepText(bare, list(bare))).toEqual({
      text: 'The last computation of the report of billing-api failed.',
      action: null,
      blocking: true,
      pill: { tone: 'broken', label: 'Failed' },
    })
  })

  it('names the folder of the records when no data names it', () => {
    const first = step('write-first-decision')
    const bare = { ...list(first) }
    bare.repository = { ...bare.repository, decisionsDir: '' }
    expect(nextStepText(first, bare)?.text).toBe(
      'billing-api has no decision record in the folder of the records. Write a first record in this folder, or create one from a template.'
    )
  })
})

describe('a repository that the server does not read', () => {
  it('blocks the steps, and shows no reason that the server did not write', () => {
    const unserved = step('repository-unserved', { reason: 'size' })
    expect(nextStepText(unserved, list(unserved))).toEqual({
      text: 'The server does not read billing-api, so Compadr gives no step for it.',
      action: null,
      blocking: true,
      pill: { tone: 'info', label: 'Not read' },
    })
    const told = step('repository-unserved', {
      reason: 'size',
      message: 'An administrator can change the installation.',
    })
    expect(nextStepText(told, list(told))?.detail).toBe(
      'An administrator can change the installation.'
    )
  })
})

describe('the coverage of a repository with one zone', () => {
  it('agrees the verb with the single zone', () => {
    const coverage = step('read-coverage', { covered: 0, zones: 1 })
    expect(nextStepText(coverage, list(coverage))?.text).toBe(
      '0 of 1 zone of billing-api is covered. The Coverage view lists the zones without a decision.'
    )
  })
})

describe('nextStepTexts', () => {
  it('keeps the blocking steps alone, since the others come from an older report', () => {
    const texts = nextStepTexts(
      list(step('report-pending'), step('fix-broken', { broken: 2 }))
    )
    expect(texts).toEqual([
      {
        text: 'Compadr is computing the report of billing-api. The steps appear once the report is ready.',
        action: null,
        blocking: true,
        pill: { tone: 'review', label: 'Computing' },
      },
    ])
  })

  it('gives nothing for a list without a known step', () => {
    expect(nextStepTexts(list(step('declare-features')))).toEqual([])
    expect(noStepText('billing-api')).toBe(
      'billing-api has no broken signal and no signal to review.'
    )
  })
})
