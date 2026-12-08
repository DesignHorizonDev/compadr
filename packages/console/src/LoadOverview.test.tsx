import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { LoadOverview } from './LoadOverview.tsx'
import type { PortalOverview } from './portal.ts'
import { fakePortal } from './testing/portal.ts'

afterEach(cleanup)

const OVERVIEW: PortalOverview = {
  repositories: [],
  problems: [],
  refreshIntervalSeconds: 0,
}

function show(overview: () => Promise<PortalOverview | null>) {
  render(
    <LoadOverview portal={fakePortal({ overview })}>
      {value => <p>{value.repositories.length} repositories</p>}
    </LoadOverview>
  )
}

describe('LoadOverview', () => {
  it('says that it reads the reports, then shows the overview', async () => {
    show(() => Promise.resolve(OVERVIEW))
    expect(screen.getByText('Reading the reports…')).toBeTruthy()
    expect(await screen.findByText('0 repositories')).toBeTruthy()
  })

  it('says why the overview cannot be read', async () => {
    show(() => Promise.reject(new Error('down')))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The overview cannot be read: down'
    )
  })

  it('says that a server without overview gives none', async () => {
    show(() => Promise.resolve(null))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The overview cannot be read: The server gives no overview.'
    )
  })
})
