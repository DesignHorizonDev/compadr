import type { NextStep, NextStepList } from '@compadr/format'
import { describe, expect, it } from 'vitest'
import {
  foldFirstRecord,
  nextStepText,
  nextStepTexts,
  noStepText,
  proposedInDraft,
} from './next-step-text.ts'
import { servedView } from '../served-views.ts'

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
      text: 'This repository has no decision record in docs/decisions. Write a first record in this folder, or create one from a template. 2 other files of the folder are not named like a record (NNNN-title.md or YYYYMMDD-title.md).',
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

describe('the second line of a step', () => {
  const context = (s: NextStep) => nextStepText(s, list(s))?.context

  it('gives the oldest citation of the broken signals and of the signals to review', () => {
    expect(
      context(
        step('fix-broken', { broken: 2, oldestCitedAt: '2024-05-14T08:12:00Z' })
      )
    ).toBe('oldest citation May 14, 2024')
    expect(
      context(
        step('review-signals', {
          review: 2,
          oldestCitedAt: '2025-01-30T16:40:11Z',
        })
      )
    ).toBe('oldest citation Jan 30, 2025')
    // Without the field, or with a date that does not read, the line gives
    // the repository alone.
    expect(context(step('fix-broken', { broken: 2 }))).toBeUndefined()
    expect(
      context(step('fix-broken', { broken: 2, oldestCitedAt: 'soon' }))
    ).toBeUndefined()
  })

  it('names the proposed decisions, at most three, then an ellipsis', () => {
    const target = { kind: 'decision', number: 35 } as const
    expect(
      context(
        step(
          'accept-proposed',
          { proposed: 2, proposedDecisions: '35,41' },
          target
        )
      )
    ).toBe('ADR-0035, ADR-0041')
    expect(
      context(
        step(
          'accept-decision',
          { proposed: 5, proposedDecisions: '3,35,41,43,50' },
          target
        )
      )
    ).toBe('ADR-0003, ADR-0035, ADR-0041, …')
    // Without the field, or with a list that does not read, the line names
    // the decision of the target.
    expect(context(step('accept-proposed', { proposed: 2 }, target))).toBe(
      'ADR-0035'
    )
    expect(
      context(
        step(
          'accept-proposed',
          { proposed: 2, proposedDecisions: '35, x' },
          target
        )
      )
    ).toBe('ADR-0035')
  })

  it('names the largest zone without a decision, with its files', () => {
    expect(
      context(
        step('read-coverage', {
          covered: 51,
          zones: 79,
          largestUncoveredZone: 'src/billing',
          largestUncoveredZoneFiles: 42,
          largestUncoveredZoneCoverage: 'none',
        })
      )
    ).toBe(
      '51 of 79 zones covered\u00a0· largest: src/billing (42 files, no decision)'
    )
    expect(
      context(
        step('read-coverage', {
          covered: 1,
          zones: 2,
          largestUncoveredZone: 'lib',
          largestUncoveredZoneFiles: 1,
        })
      )
    ).toBe('1 of 2 zones covered\u00a0· largest: lib (1 file)')
    expect(context(step('read-coverage', { covered: 1, zones: 2 }))).toBe(
      '1 of 2 zones covered'
    )
  })
})

describe('a proposed decision that the draft accepts', () => {
  const draft = { name: 'console', decisions: new Set([35]) }
  const target = { kind: 'decision', number: 35 } as const

  it('counts and opens the decisions that the draft does not accept', () => {
    const accept = step(
      'accept-proposed',
      { proposed: 2, proposedDecisions: '35,43' },
      target
    )
    const text = nextStepText(accept, list(accept), draft)!
    expect(text.text).toBe('1 proposed decision waits for acceptance.')
    expect(text.context).toBe('ADR-0043\u00a0· 1 accepted in the draft console')
    expect(text.action).toEqual({
      view: 'decisions',
      label: 'Open ADR-0043',
      decision: 43,
    })
    const first = step(
      'accept-decision',
      { proposed: 3, proposedDecisions: '35,41,43' },
      target
    )
    expect(nextStepText(first, list(first), draft)?.text).toBe(
      '2 proposed decisions wait for acceptance. The coverage stays at zero until a decision is accepted.'
    )
  })

  it('keeps the step as the server gives it when the draft accepts none of them', () => {
    const accept = step(
      'accept-proposed',
      { proposed: 1, proposedDecisions: '43' },
      { kind: 'decision', number: 43 }
    )
    expect(nextStepText(accept, list(accept), draft)?.text).toBe(
      '1 proposed decision waits for acceptance.'
    )
    // Without the list of the proposed decisions, the draft changes nothing.
    const bare = step('accept-proposed', { proposed: 2 }, target)
    expect(nextStepText(bare, list(bare), draft)?.action?.decision).toBe(35)
  })

  it('asks for the review and the publication of a draft that accepts them all', () => {
    const one = step(
      'accept-proposed',
      { proposed: 1, proposedDecisions: '35' },
      target
    )
    expect(nextStepText(one, list(one), draft)).toEqual({
      text: 'The draft console accepts the proposed decision.',
      context:
        'ADR-0035\u00a0· a person reviews the draft, then publishes it to accept this decision',
      action: { view: 'draft', label: 'Open the draft' },
      blocking: false,
      pill: { tone: 'info', label: 'In the draft' },
      rank: 3,
    })
    const both = { name: 'console', decisions: new Set([35, 43]) }
    const two = step(
      'accept-decision',
      { proposed: 2, proposedDecisions: '35,43' },
      target
    )
    const text = nextStepText(two, list(two), both)!
    expect(text.text).toBe(
      'The draft console accepts the 2 proposed decisions.'
    )
    expect(text.context).toBe(
      'ADR-0035, ADR-0043\u00a0· a person reviews the draft, then publishes it to accept these decisions'
    )
    expect(text.action).toEqual({ view: 'draft', label: 'Open the draft' })
  })
})

describe('the proposed decisions in a draft', () => {
  it('counts the listed proposed decisions that the draft accepts', () => {
    const two = step('accept-proposed', {
      proposed: 2,
      proposedDecisions: '35,43',
    })
    const draft = { name: 'console', decisions: new Set([35, 7]) }
    expect(proposedInDraft(list(two), draft)).toBe(1)
    expect(proposedInDraft(list(two), undefined)).toBe(0)
    // Without the list of the proposed decisions, the draft counts none.
    const bare = step('accept-proposed', { proposed: 2 })
    expect(proposedInDraft(list(bare), draft)).toBe(0)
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

describe('the step of the documents that look like decisions', () => {
  it('counts the documents and their citations, and opens Documents', () => {
    const found = step('candidate-documents', {
      probableDecisions: 3,
      drafts: 1,
      citations: 40,
      citingFiles: 12,
    })
    expect(nextStepText(found, list(found))).toMatchObject({
      text: '4 documents of the repository look like they hold decisions, and 12 code files cite them 40 times. A first record can start from them.',
      action: { view: 'documents', label: 'Open Documents' },
      blocking: false,
      rank: 4,
    })
  })

  it('writes one uncited document in the singular', () => {
    const found = step('candidate-documents', {
      probableDecisions: 1,
      drafts: 0,
      citations: 0,
      citingFiles: 0,
    })
    expect(nextStepText(found, list(found))?.text).toBe(
      '1 document of the repository looks like it holds decisions. A first record can start from it.'
    )
  })

  it('leaves the step out when the server does not serve Documents', () => {
    const steps = list(
      step('candidate-documents', { probableDecisions: 2 }),
      step('write-first-decision')
    )
    const views = (served?: readonly string[]) =>
      nextStepTexts(steps, undefined, view => servedView(view, served)).map(
        s => s.action?.view
      )
    expect(views(undefined)).toEqual(['documents', 'decisions'])
    expect(views(['documents'])).toEqual(['documents', 'decisions'])
    expect(views([])).toEqual(['decisions'])
  })

  it('keeps the order of the server before the first record', () => {
    const steps = nextStepTexts(
      list(
        step('candidate-documents', { probableDecisions: 2 }),
        step('write-first-decision')
      )
    )
    expect(steps.map(s => s.action?.view)).toEqual(['documents', 'decisions'])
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

describe('the first record of a repository without a record', () => {
  const documents = step('candidate-documents', {
    probableDecisions: 2,
    drafts: 1,
    citations: 4,
    citingFiles: 2,
  })
  const first = step('write-first-decision', { decisionsDir: 'docs/adr' })

  it('folds the documents that look like decisions into the step of the first record', () => {
    const texts = foldFirstRecord(nextStepTexts(list(documents, first)))
    expect(texts).toHaveLength(1)
    expect(texts[0]!.firstRecord).toBe(true)
    expect(texts[0]!.candidates).toEqual({ documents: 3, citations: 4 })
  })

  it('opens the draft once the draft holds the first record', () => {
    const draft = {
      name: 'console',
      decisions: new Set<number>(),
      records: new Set([1]),
    }
    const texts = foldFirstRecord(nextStepTexts(list(documents, first), draft))
    expect(texts).toEqual([
      expect.objectContaining({
        text: 'The draft console holds the first record, ADR-0001. A person fills in its sections, then publishes the draft.',
        action: { view: 'draft', label: 'Open the draft' },
        pill: { tone: 'info', label: 'In the draft' },
      }),
    ])
    expect(texts[0]!.firstRecord).toBeUndefined()
  })
})
