// The routes of the console server, before its pages. A new group of routes
// adds its module to this list. The paths of the groups do not overlap.
import { assistRoute } from './assist.ts'
import { capabilitiesRoute } from './capabilities.ts'
import { draftsRoute } from './drafts.ts'
import { inventoryRoute } from './inventory.ts'
import { nextStepsRoute } from './next-steps.ts'
import { reportsRoute } from './reports.ts'
import { reviewsRoute } from './reviews.ts'
import type { ConsoleRoute } from './route.ts'

export const CONSOLE_ROUTES: readonly ConsoleRoute[] = [
  reportsRoute,
  draftsRoute,
  assistRoute,
  reviewsRoute,
  nextStepsRoute,
  capabilitiesRoute,
  inventoryRoute,
]
