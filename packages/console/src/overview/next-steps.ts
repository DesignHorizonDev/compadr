// The next steps of a report, as the console server serves them:
//
// - `GET /api/next-steps/:id` gives the steps of report `:id`, the first one
//   to take first, as `@compadr/format/next-steps.schema.json` describes
//   them, or 404 for an unknown report.
//
// The page reads the list with `parseNextSteps`, which drops a step that this
// version cannot read.
import { parseNextSteps, type NextStepList } from '@compadr/format'

export const NEXT_STEPS_API = '/api/next-steps'

/** The address of the steps of a report. */
export function nextStepsUrl(reportId: string): string {
  return `${NEXT_STEPS_API}/${encodeURIComponent(reportId)}`
}

/** Reads the steps of a report, or null for an unknown report. */
export async function fetchNextSteps(
  reportId: string,
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): Promise<NextStepList | null> {
  const response = await fetch(nextStepsUrl(reportId))
  if (response.status === 404) return null
  if (!response.ok) {
    throw new Error(`The steps cannot be read (${response.status})`)
  }
  return parseNextSteps(await response.json())
}
