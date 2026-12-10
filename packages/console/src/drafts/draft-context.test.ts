import { describe, expect, it } from 'vitest'
import {
  DRAFT_ACTIONS,
  type DraftSource,
  type DraftState,
  type InitDraftRequest,
} from '../drafts.ts'
import { repositoryDraftActions } from './draft-context.tsx'

const state = (reportId: string): DraftState => ({
  name: 'start',
  repository: 'billing-api',
  baseReportId: reportId,
  reportId: null,
  base: null,
  baseBranch: null,
  commits: [],
  drafts: [],
})

const unused = () => Promise.reject(new Error('not in this test'))

function source(
  sent: Array<[string, InitDraftRequest]>,
  get: DraftSource['get']
): DraftSource {
  return {
    get,
    check: unused,
    anchor: unused,
    accept: unused,
    validateRules: unused,
    feature: unused,
    init: (reportId, request) => {
      sent.push([reportId, request])
      return Promise.resolve(state(reportId))
    },
  }
}

describe('repositoryDraftActions', () => {
  it('writes the first record of the named repository into the selected draft', async () => {
    const sent: Array<[string, InitDraftRequest]> = []
    const changed: string[] = []
    const actions = repositoryDraftActions(
      source(sent, () => Promise.resolve(null)),
      'start',
      reportId => draft => {
        changed.push(reportId)
        return draft
      }
    )
    const draft = await actions.init('other-main', { kind: 'template' })
    expect(sent).toEqual([['other-main', { kind: 'template', draft: 'start' }]])
    expect(changed).toEqual(['other-main'])
    expect(draft.baseReportId).toBe('other-main')
  })

  it('reads the default draft of a repository, whatever the selected draft', async () => {
    const asked: Array<[string, string | undefined]> = []
    const actions = repositoryDraftActions(
      source([], (reportId, name) => {
        asked.push([reportId, name])
        return Promise.resolve(null)
      }),
      'start',
      () => draft => draft
    )
    await actions.read!('other-main')
    expect(asked).toEqual([['other-main', undefined]])
  })

  it('accepts every action when the server keeps drafts', () => {
    const actions = repositoryDraftActions(
      source([], () => Promise.resolve(null)),
      undefined,
      () => draft => draft
    )
    expect([...actions.actions].sort()).toEqual(
      Object.keys(DRAFT_ACTIONS).sort()
    )
    expect(actions.actions.has('init')).toBe(true)
  })

  it('gives the actions that the server accepts, when it says so', () => {
    const actions = repositoryDraftActions(
      source([], () => Promise.resolve(null)),
      undefined,
      () => draft => draft,
      new Set(['checks'])
    )
    expect([...actions.actions]).toEqual(['checks'])
  })

  it('refuses the first record without drafts', async () => {
    const actions = repositoryDraftActions(undefined, undefined, () => d => d)
    await expect(actions.init('a', { kind: 'classic' })).rejects.toThrow(
      'The console keeps no draft'
    )
    expect(actions.actions.size).toBe(0)
  })
})
