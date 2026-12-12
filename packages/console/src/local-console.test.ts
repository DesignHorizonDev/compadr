import { describe, expect, it } from 'vitest'
import { draftNoun, sentToAssist } from './local-console.ts'

describe('the texts that depend on what the server is', () => {
  it('names the machine and a local draft for a local console', () => {
    expect(sentToAssist('The change', true)).toBe(
      'The change leaves the machine.'
    )
    expect(draftNoun(true)).toBe('local draft')
  })

  it('names no machine for a portal, whose server holds the drafts', () => {
    expect(sentToAssist('The change', false)).toBe(
      'The change is sent to the assist service.'
    )
    expect(draftNoun(false)).toBe('draft')
  })
})
