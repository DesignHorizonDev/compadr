import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import type { ReportFolder } from '../../dev/reports-api.ts'
import { unknownRepository } from '../unknown-repository.ts'
import { serveReviews } from './reviews.ts'

async function answer(url: string, problems: (asked?: string) => string[]) {
  const asked: (string | undefined)[] = []
  let body = ''
  const response = {
    statusCode: 0,
    setHeader: () => {},
    end: (text: string) => {
      body = text
    },
  }
  const warnings: string[] = []
  await serveReviews(
    {
      reviews: (repositoryId?: string) => {
        asked.push(repositoryId)
        return Promise.resolve({
          reviews: [],
          changes: [],
          problems: problems(repositoryId),
        })
      },
    } as unknown as ReportFolder & Parameters<typeof serveReviews>[0],
    { method: 'GET', url } as IncomingMessage,
    response as unknown as ServerResponse,
    message => warnings.push(message)
  )
  return {
    status: response.statusCode,
    body: JSON.parse(body) as unknown,
    asked,
    warnings,
  }
}

describe('GET /api/reviews', () => {
  it('reads every repository, or the one that the request names', async () => {
    const every = await answer('/api/reviews', () => [])
    expect(every.status).toBe(200)
    expect(every.asked).toEqual([undefined])
    const one = await answer('/api/reviews?repository=acme%2Fapp', () => [])
    expect(one.asked).toEqual(['acme/app'])
    expect(one.body).toEqual({ reviews: [], changes: [] })
  })

  it('writes the problems, except an identifier that is not a repository', async () => {
    // A page asks with the identifier of the report it shows: a draft has
    // no reviews, and the server writes no line about it.
    const draft = await answer('/api/reviews?repository=app--draft', id => [
      unknownRepository(id!),
    ])
    expect(draft.status).toBe(200)
    expect(draft.warnings).toEqual([])
    const failing = await answer('/api/reviews?repository=app', () => [
      'app: the clone is missing',
    ])
    expect(failing.warnings).toEqual(['app: the clone is missing'])
    const unnamed = await answer('/api/reviews', () => [
      unknownRepository('app'),
    ])
    expect(unnamed.warnings).toEqual([unknownRepository('app')])
  })
})
