// The branches that propose decisions.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { FAULT, type ReportFolder } from '../../dev/reports-api.ts'
import { REVIEWS_API, type ReviewList } from '../../src/reviews.ts'
import type { ConsoleRoute } from './route.ts'

/** Answers REVIEWS_API with the branches that propose decisions. */
async function serveReviews(
  reports: ReportFolder & {
    reviews(): Promise<ReviewList & { problems: string[] }>
  },
  request: IncomingMessage,
  response: ServerResponse,
  warn: (message: string) => void
): Promise<void> {
  response.setHeader('content-type', 'application/json')
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.statusCode = 405
    response.setHeader('allow', 'GET, HEAD')
    response.end(JSON.stringify({ error: 'Method not allowed' }))
    return
  }
  try {
    const { reviews, changes, bases, problems } = await reports.reviews()
    for (const problem of problems) warn(problem)
    response.statusCode = 200
    response.end(
      JSON.stringify({ reviews, changes, bases } satisfies ReviewList)
    )
  } catch (error) {
    warn((error as Error).message)
    response.statusCode = 500
    response.end(JSON.stringify({ error: FAULT }))
  }
}

export const reviewsRoute: ConsoleRoute = {
  path: REVIEWS_API,
  exact: true,
  handle: ({ reports, request, response, warn }) =>
    serveReviews(reports, request, response, warn),
}
