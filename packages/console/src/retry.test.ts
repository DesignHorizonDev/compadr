import { describe, expect, it } from 'vitest'
import { withRetry } from './retry.ts'

describe('withRetry', () => {
  it('tries a failed read again until it succeeds', async () => {
    let calls = 0
    const read = () =>
      ++calls < 3 ? Promise.reject(new Error('busy')) : Promise.resolve('ok')
    await expect(withRetry(read, () => true, [0, 0, 0])).resolves.toBe('ok')
    expect(calls).toBe(3)
  })

  it('gives the last failure once the delays run out', async () => {
    let calls = 0
    const read = () => Promise.reject(new Error(`failure ${++calls}`))
    await expect(withRetry(read, () => true, [0, 0])).rejects.toThrow(
      'failure 3'
    )
  })

  it('stops when the caller is gone', async () => {
    let calls = 0
    const read = () => Promise.reject(new Error(`failure ${++calls}`))
    await expect(withRetry(read, () => false, [0, 0])).rejects.toThrow(
      'failure 1'
    )
  })
})
