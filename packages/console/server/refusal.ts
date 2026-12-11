// The refusals of the assist service that a page tells from a failure: the
// service took the request and answered that it will not serve it now.
import { AssistCapReachedError, AssistRetryLaterError } from '@compadr/assist'
import type { AssistRefusal } from '../src/assist.ts'

/** What a route answers for a refusal of the service. */
export interface RefusalAnswer {
  status: 402 | 429
  refusal: AssistRefusal
  /** Seconds to wait before a new request, when the service gives them. */
  retryAfter?: number
}

function refusalOfClientError(error: unknown): RefusalAnswer | undefined {
  if (error instanceof AssistCapReachedError) {
    return { status: 402, refusal: 'cap' }
  }
  if (error instanceof AssistRetryLaterError) {
    return {
      status: 429,
      refusal: error.limit === 'requests' ? 'rate' : error.limit,
      ...(error.retryAfter !== null && { retryAfter: error.retryAfter }),
    }
  }
  return undefined
}

/**
 * The refusal that an error of a call carries, or nothing for a failure.
 * The error is the one of the client of the service, or an error whose
 * cause it is.
 */
export function refusalOf(error: unknown): RefusalAnswer | undefined {
  return (
    refusalOfClientError(error) ??
    (error instanceof Error ? refusalOfClientError(error.cause) : undefined)
  )
}
