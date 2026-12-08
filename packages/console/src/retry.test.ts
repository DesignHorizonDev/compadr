import { describe, expect, it } from 'vitest'
import { AnswerError } from './portal.ts'
import { transient, withRetry } from './retry.ts'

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

  it('does not try again an answer that will not change', async () => {
    let calls = 0
    const read = () => {
      calls += 1
      return Promise.reject(new AnswerError('forbidden', 403))
    }
    await expect(withRetry(read, () => true, [0, 0])).rejects.toThrow(
      'forbidden'
    )
    expect(calls).toBe(1)
  })

  it('tells a passing failure from a lasting one', () => {
    expect(transient(new TypeError('Failed to fetch'))).toBe(true)
    expect(transient(new AnswerError('down', 502))).toBe(true)
    expect(transient(new AnswerError('later', 429))).toBe(true)
    expect(transient(new AnswerError('signed out', 401))).toBe(false)
    expect(transient(new AnswerError('forbidden', 403))).toBe(false)
  })
})
