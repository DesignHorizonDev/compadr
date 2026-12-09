import { describe, expect, it } from 'vitest'
import { servedView } from './served-views.ts'

describe('servedView', () => {
  it('serves every view when the capabilities name no optional view', () => {
    expect(servedView('documents', undefined)).toBe(true)
    expect(servedView('decisions', undefined)).toBe(true)
  })

  it('serves an optional view that the capabilities name', () => {
    expect(servedView('documents', ['documents'])).toBe(true)
  })

  it('leaves out an optional view that the capabilities do not name, and keeps the others', () => {
    expect(servedView('documents', [])).toBe(false)
    expect(servedView('decisions', [])).toBe(true)
  })
})
