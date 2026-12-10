import { describe, expect, it } from 'vitest'
import { DRAFT_ACTIONS, httpDraftSource } from './drafts.ts'

describe('httpDraftSource', () => {
  it('posts each action of correction to its route', async () => {
    const posted: string[] = []
    const fetch = ((url: string) => {
      posted.push(url)
      return Promise.resolve(
        new Response('{}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    }) as unknown as typeof globalThis.fetch
    const source = httpDraftSource(fetch)
    await source.check('a b', { references: ['x'] })
    await source.anchor('a b', { references: ['x'], withLines: false })
    await source.accept('a b', { decision: 3 })
    await source.validateRules('a b', { feature: 'f' })
    await source.init('a b', { kind: 'template' })
    await source.feature('a b', {
      feature: 'f',
      label: 'F',
      description: '',
      paths: [],
      main: null,
    })
    expect(posted).toEqual(
      Object.keys(DRAFT_ACTIONS).map(action => `/api/drafts/a%20b/${action}`)
    )
  })
})

describe('DRAFT_ACTIONS', () => {
  it('names a person as the origin of the actions of the pages', () => {
    for (const { origin } of Object.values(DRAFT_ACTIONS)) {
      expect(origin).toBe('person')
    }
  })
})
