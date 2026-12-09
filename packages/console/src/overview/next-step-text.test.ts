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
      text: 'This repository has no decision record in docs/decisions. Write a first record in this folder, or create one from a template. 2 other files of the folder are not named like a record (NNNN-title.md).',
      action: { view: 'decisions', label: 'See how to start' },
      blocking: false,
      firstRecord: true,
      pill: { tone: 'info', label: 'New' },
      rank: 4,
    })
  })

  it('opens the first proposed decision, and names it under the step', () => {
    const accept = step(
      'accept-decision',
      { proposed: 3 },
      { kind: 'decision', number: 4 }
    )
    expect(nextStepText(accept, list(accept))).toEqual({
      text: '3 decisions are proposed and none is accepted. The coverage stays at zero until a decision is accepted.',
      context: 'ADR-0004',
      action: { view: 'decisions', label: 'Open ADR-0004', decision: 4 },
      blocking: false,
      pill: { tone: 'order', label: 'Proposed' },
      rank: 3,
    })
  })

  it('writes each known kind without the name of the repository, and nothing for an unknown kind', () => {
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
        return text && [text.pill.label, text.text, text.action?.label]
      })
    ).toEqual([
      [
        'Broken',
        '1 broken signal marks a decision that no longer matches the code.',
        'Open Drift',
      ],
      [
        'To review',
        '4 signals ask for a review. A person checks that the cited code still follows its decision.',
        'Review the signals',
      ],
      [
        'Proposed',
        '1 proposed decision waits for acceptance.',
        'Open ADR-0012',
      ],
      ['Coverage', '5 zones of the code have no decision.', 'Open Coverage'],
      null,
    ])
  })

  it('opens Drift on the tab that the step names', () => {
    const broken = step('fix-broken', { broken: 2 })
    const review = step('review-signals', { review: 2 })
    expect(nextStepText(broken, list(broken))?.action?.level).toBe('broken')
    expect(nextStepText(review, list(review))?.action?.level).toBe('review')
  })

  it('shows the sentence of the server under a failed computation, and nothing else', () => {
    const failed = step('report-failed', { message: ' git failed ' })
    expect(nextStepText(failed, list(failed))).toEqual({
      text: 'The last computation of the report failed.',
      action: null,
      blocking: true,
      pill: { tone: 'broken', symbol: '✗', label: 'Failed' },
      rank: 0,
      detail: 'git failed',
    })
    const bare = step('report-failed', { reason: 'timeout' })
    expect(nextStepText(bare, list(bare))?.detail).toBeUndefined()
  })

  it('names the folder of the records when no data names it', () => {
    const first = step('write-first-decision')
    const bare = { ...list(first) }
    bare.repository = { ...bare.repository, decisionsDir: '' }
    expect(nextStepText(first, bare)?.text).toBe(
      'This repository has no decision record in the folder of the records. Write a first record in this folder, or create one from a template.'
    )
  })
})

describe('a repository that the server does not read', () => {
  it('blocks the steps, and shows no reason that the server did not write', () => {
    const unserved = step('repository-unserved', { reason: 'size' })
    expect(nextStepText(unserved, list(unserved))).toEqual({
      text: 'The server does not read this repository, so Compadr gives no step for it.',
      action: null,
      blocking: true,
      pill: { tone: 'info', label: 'Not read' },
      rank: 0,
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

describe('the coverage of a repository', () => {
  it('agrees the verb with a single zone, and says when every zone has a decision', () => {
    const one = step('read-coverage', { covered: 0, zones: 1 })
    expect(nextStepText(one, list(one))?.text).toBe(
      '1 zone of the code has no decision.'
    )
    expect(nextStepText(one, list(one))?.context).toBe('0 of 1 zone covered')
    const all = step('read-coverage', { covered: 3, zones: 3 })
    expect(nextStepText(all, list(all))?.text).toBe(
      'Each of the 3 zones of the code has a decision.'
    )
  })
})

describe('nextStepTexts', () => {
  it('keeps the blocking steps alone, since the others come from an older report', () => {
    const texts = nextStepTexts(
      list(step('report-pending'), step('fix-broken', { broken: 2 }))
    )
    expect(texts.map(text => text.text)).toEqual([
      'Compadr is computing the report. The steps appear once the report is ready.',
    ])
  })

  it('carries the method of each step, as the server gives it', () => {
    const texts = nextStepTexts(
      list(step('fix-broken', { broken: 1 }), {
        ...step('review-signals', { review: 2 }),
        method: 'ai',
      })
    )
    expect(texts.map(text => text.method)).toEqual(['automatic', 'ai'])
  })

  it('gives nothing for a list without a known step', () => {
    expect(nextStepTexts(list(step('declare-features')))).toEqual([])
    expect(noStepText().text).toBe('No broken signal and no signal to review.')
  })
})
