import { describe, expect, it } from 'vitest'
import { findView, VIEW_GROUPS, VIEWS, viewEntry } from './views.ts'

describe('VIEWS', () => {
  it('gives each view a name and an alias that no other view uses', () => {
    const names = VIEWS.flatMap(view => [
      view.id,
      ...('aliases' in view ? view.aliases : []),
    ])
    expect(new Set(names).size).toBe(names.length)
  })

  it('puts a view in each group of the sidebar', () => {
    for (const group of VIEW_GROUPS) {
      expect(VIEWS.some(view => view.group === group)).toBe(true)
    }
  })

  it('finds a view by its name or its alias', () => {
    expect(findView('decisions')).toBe('decisions')
    expect(findView('ai-credits')).toBe('usage')
    expect(findView('nowhere')).toBeUndefined()
    expect(findView(null)).toBeUndefined()
    expect(viewEntry('decisions').item).toBe('decision')
  })
})
