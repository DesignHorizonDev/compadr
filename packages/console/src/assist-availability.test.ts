import { afterEach, describe, expect, it, vi } from 'vitest'
import { httpDraftDecisionSource, httpPlainSource } from './assist.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

function answering(body: unknown) {
  return vi.fn<typeof globalThis.fetch>(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      })
    )
  )
}

describe('what the server offers', () => {
  it('is read once for the sources that a page creates together', async () => {
    const fetch = answering({ plain: true, draft: false })
    vi.stubGlobal('fetch', fetch)

    const answers = await Promise.all([
      httpPlainSource().available(),
      httpDraftDecisionSource().available(),
    ])

    expect(answers).toEqual([true, false])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('is read again once the first read has answered', async () => {
    const fetch = answering({ plain: true, draft: true })
    vi.stubGlobal('fetch', fetch)

    await httpPlainSource().available()
    fetch.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ plain: false })))
    )

    expect(await httpPlainSource().available()).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps the reads of two fetch functions apart', async () => {
    const first = answering({ plain: true })
    const second = answering({ plain: false })

    const answers = await Promise.all([
      httpPlainSource(first).available(),
      httpPlainSource(second).available(),
    ])

    expect(answers).toEqual([true, false])
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })
})
