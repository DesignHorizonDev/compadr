import { describe, expect, it } from 'vitest'
import { CONSOLE_ROUTES } from './index.ts'
import { routeMatches, type ConsoleRoute } from './route.ts'

const route = (path: string, exact?: boolean): ConsoleRoute => ({
  path,
  ...(exact === undefined ? {} : { exact }),
  handle: () => Promise.resolve(),
})

describe('routeMatches', () => {
  it('matches the path of a route and the paths under it', () => {
    expect(routeMatches(route('/api/drafts'), '/api/drafts')).toBe(true)
    expect(routeMatches(route('/api/drafts'), '/api/drafts/a/checks')).toBe(
      true
    )
    expect(routeMatches(route('/api/drafts'), '/api/draftsx')).toBe(false)
  })

  it('matches only the path itself for an exact route', () => {
    expect(routeMatches(route('/api/reviews', true), '/api/reviews')).toBe(true)
    expect(routeMatches(route('/api/reviews', true), '/api/reviews/x')).toBe(
      false
    )
  })

  it('gives each path of the console to one route at most', () => {
    const paths = CONSOLE_ROUTES.map(({ path }) => path)
    for (const path of paths) {
      expect(
        CONSOLE_ROUTES.filter(candidate => routeMatches(candidate, path))
      ).toHaveLength(1)
    }
  })
})
