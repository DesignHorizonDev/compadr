// The branches that propose decisions.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { FAULT, type ReportFolder } from '../../dev/reports-api.ts'
import {
  REVIEWS_API,
  REVIEWS_REPOSITORY,
  type ReviewList,
} from '../../src/reviews.ts'
import { unknownRepository } from '../unknown-repository.ts'
import type { ConsoleRoute } from './route.ts'

/**
 * Answers REVIEWS_API with the branches under review: those of every
 * repository, or of the repository that the request names.
 */
export async function serveReviews(
  reports: ReportFolder & {
    reviews(repositoryId?: string): Promise<ReviewList & { problems: string[] }>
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
    // A page that shows one repository asks for its reviews only. The
    // identifier of another report, such as a draft, has no reviews: the
    // lists are empty, and this is no problem of the server.
    const asked = new URL(
      request.url ?? '/',
      'http://localhost'
    ).searchParams.get(REVIEWS_REPOSITORY)
    const { reviews, changes, bases, problems } = await reports.reviews(
      asked ?? undefined
    )
    for (const problem of problems) {
      if (asked === null || problem !== unknownRepository(asked)) warn(problem)
    }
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
