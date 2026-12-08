// The reports of the repositories, as `dev/reports-api.ts` serves them.
import { handleReportRequest } from '../../dev/reports-api.ts'
import { REPORTS_API } from '../../src/reports.ts'
import type { ConsoleRoute } from './route.ts'

export const reportsRoute: ConsoleRoute = {
  path: REPORTS_API,
  handle: ({ path, search, reports, request, response, warn }) => {
    // The report routes read the path after REPORTS_API.
    request.url = `${path.slice(REPORTS_API.length) || '/'}${search}`
    return handleReportRequest(reports, request, response, warn)
  },
}
