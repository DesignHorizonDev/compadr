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

  it('gives no base for a server that does not send them', async () => {
    const list = await httpReviewSource(answer({ reviews: [] })).list()
    expect(list?.bases).toEqual([])
  })
})
