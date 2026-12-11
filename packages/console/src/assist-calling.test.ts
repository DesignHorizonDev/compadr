import { describe, expect, it } from 'vitest'
import {
  draftingCalling,
  plainCalling,
  type DraftDecisionSource,
  type PlainSource,
} from './assist.ts'

describe('the sources that read the credits again', () => {
  it('calls after each request to the service, answered or not', async () => {
    let calls = 0
    const after = () => (calls += 1)
    const plain = plainCalling(
      {
        available: () => Promise.resolve(true),
        cached: () => Promise.resolve(null),
        read: () => Promise.reject(new Error('The service is away')),
      } satisfies PlainSource,
      after
    )
    await expect(plain.read('shop', 4)).rejects.toThrow('The service is away')
    await plain.cached('shop', 4)
    expect(calls).toBe(1)
    expect('estimate' in plain).toBe(false)
  })

  it('keeps the list and the cost of the drafting', async () => {
    let calls = 0
    const source: DraftDecisionSource = {
      available: () => Promise.resolve(true),
      cached: () => Promise.resolve(null),
      keptAll: () => Promise.resolve(null),
      draft: () => Promise.reject(new Error('not in this test')),
      quote: () => Promise.resolve({ state: 'none' }),
    }
    const drafting = draftingCalling(source, () => (calls += 1))
    expect(await drafting.keptAll!('shop')).toBeNull()
    expect(await drafting.quote!('shop--feature')).toEqual({ state: 'none' })
    await expect(drafting.draft('shop--feature')).rejects.toThrow()
    expect(calls).toBe(1)
  })
})
