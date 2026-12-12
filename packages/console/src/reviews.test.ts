import { describe, expect, it } from 'vitest'
import { httpReviewSource } from './reviews.ts'

const answer = (body: unknown) => () =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))

describe('httpReviewSource', () => {
  it('keeps the bases that read, and leaves out the others', async () => {
    const good = {
      baseReportId: 'app',
      ref: 'develop',
      upstream: 'origin/develop',
      behind: 3,
    }
    const list = await httpReviewSource(
      answer({
        reviews: [],
        bases: [good, { ...good, behind: -1 }, { ...good, ref: 7 }, null],
      })
    ).list()
    expect(list).toEqual({ reviews: [], changes: [], bases: [good] })
  })

  it('asks for the reviews of one repository when the page names it', async () => {
    const asked: string[] = []
    const fetch = ((input: string) => {
      asked.push(input)
      return Promise.resolve(Response.json({ reviews: [] }))
    }) as typeof globalThis.fetch
    const source = httpReviewSource(fetch)
    await source.list()
    await source.list('acme/app & co')
    expect(asked).toEqual([
      '/api/reviews',
      '/api/reviews?repository=acme%2Fapp+%26+co',
    ])
  })

  it('gives no base for a server that does not send them', async () => {
    const list = await httpReviewSource(answer({ reviews: [] })).list()
    expect(list?.bases).toEqual([])
  })
})
