// A read of the server that fails is tried again a few times before the
// console gives up. A short failure of the server, such as a restart, then
// leaves no trace in the pages. An answer that will not change, such as a
// refused access, is not tried again.
import { AnswerError } from './portal.ts'

/** Milliseconds to wait before each new attempt. */
export const RETRY_DELAYS: readonly number[] = [2_000, 10_000, 30_000]

/**
 * Whether a new attempt can succeed: the server did not answer, failed, or
 * asked to come back later. A 4xx answer such as 401 or 403 stays the same.
 */
export function transient(error: unknown): boolean {
  if (!(error instanceof AnswerError)) return true
  return error.status >= 500 || error.status === 408 || error.status === 429
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

/**
 * Calls `read` until it succeeds, waiting `delays[i]` before attempt i + 2.
 * The last failure rejects, and so does a failure that is not transient. A caller that `active` declares gone stops the
 * attempts: the promise then rejects with the last failure.
 */
export async function withRetry<T>(
  read: () => Promise<T>,
  active: () => boolean = () => true,
  delays: readonly number[] = RETRY_DELAYS
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read()
    } catch (error) {
      const delay = delays[attempt]
      if (delay === undefined || !transient(error) || !active()) throw error
      await sleep(delay)
      if (!active()) throw error
    }
  }
}
