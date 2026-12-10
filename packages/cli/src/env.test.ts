import { describe, expect, it } from 'vitest'
import { hintsHidden, isOn } from './env.ts'

describe('the switches of the environment', () => {
  it('reads any value other than empty, 0 or false as on', () => {
    for (const value of ['1', 'true', 'yes', ' ', 'FALSE ']) {
      expect(isOn(value)).toBe(true)
    }
    for (const value of [undefined, '', '0', 'false', 'False']) {
      expect(isOn(value)).toBe(false)
    }
  })

  it('hides the mentions with COMPADR_NO_HINTS only', () => {
    expect(hintsHidden({ COMPADR_NO_HINTS: ' ' })).toBe(true)
    expect(hintsHidden({ COMPADR_NO_HINTS: '0' })).toBe(false)
    expect(hintsHidden({ CI: '1' })).toBe(false)
  })
})
