import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  NEXT_STEP_KINDS,
  NEXT_STEPS_SCHEMA_VERSION,
  NextStepListSchema,
  isKnownNextStepKind,
  nextStepsJsonSchema,
  parseNextSteps,
  type NextStepList,
} from './next-steps.ts'

const list: NextStepList = {
  schemaVersion: NEXT_STEPS_SCHEMA_VERSION,
  repository: {
    name: 'example',
    ref: 'origin/HEAD',
    commit: 'a1b2c3d',
    decisionsDir: 'docs/adr',
  },
  steps: [
    {
      kind: 'fix-broken',
      target: { kind: 'repository' },
      method: 'automatic',
      verification: 'no-broken-signal',
      data: { broken: 3 },
    },
    {
      kind: 'accept-proposed',
      target: { kind: 'decision', number: 12 },
      method: 'automatic',
      verification: 'no-proposed-decision',
      data: { proposed: 2 },
    },
  ],
}

describe('next steps', () => {
  it('reads a list of steps', () => {
    expect(NextStepListSchema.parse(list)).toEqual(list)
  })

  it('accepts a kind that this version does not know', () => {
    const later = {
      ...list.steps[0]!,
      kind: 'merge-features',
      method: 'ai',
      cost: 4,
    }
    expect(parseNextSteps({ ...list, steps: [later] }).steps).toEqual([later])
    expect(isKnownNextStepKind('merge-features')).toBe(false)
    expect(isKnownNextStepKind(NEXT_STEP_KINDS.fixBroken)).toBe(true)
  })

  it('leaves out a step whose target this version cannot read', () => {
    const unknownTarget = {
      ...list.steps[0]!,
      target: { kind: 'test-suite', path: 'tests/e2e' },
    }
    const parsed = parseNextSteps({
      ...list,
      steps: [unknownTarget, list.steps[1]],
    })
    expect(parsed.steps).toEqual([list.steps[1]])
  })

  it('refuses an envelope that is not a list of steps', () => {
    expect(() => parseNextSteps({ ...list, schemaVersion: 2 })).toThrow()
    expect(() => parseNextSteps({ ...list, steps: 'none' })).toThrow()
  })

  it('refuses a kind that is not a lowercase word list', () => {
    const step = { ...list.steps[0]!, kind: 'Fix broken' }
    expect(
      NextStepListSchema.safeParse({ ...list, steps: [step] }).success
    ).toBe(false)
  })

  it('matches the JSON Schema published in schema/', () => {
    const published: unknown = JSON.parse(
      readFileSync(
        new URL('../schema/next-steps.schema.json', import.meta.url),
        'utf8'
      )
    )
    expect(published).toEqual(nextStepsJsonSchema())
  })
})
