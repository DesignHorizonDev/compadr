import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { NextStepList } from '@compadr/format'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DraftState } from '../drafts.ts'
import type { PortalOverview } from '../portal.ts'
import {
  NextStepsSection,
  useRepositorySteps,
  type NextStepsSectionProps,
} from './NextStepsSection.tsx'

afterEach(cleanup)

const OVERVIEW: PortalOverview = {
  repositories: [
    {
      reportId: 'shop',
      name: 'shop',
      ref: 'main',
      commit: '4f1c2a9e0000000000000000000000000000000',
      generatedAt: '2026-11-02T10:00:00Z',
      decisions: { total: 0, inForce: 0, proposed: 0, accepted: 0 },
      signals: { broken: 0, review: 0, order: 0 },
      zones: { total: 2, covered: 0 },
      refreshedAt: null,
      refreshError: null,
      steps: [
        {
          kind: 'write-first-decision',
          target: { kind: 'repository' },
          method: 'automatic',
          verification: 'has-decision',
          data: { decisionsDir: 'docs/adr' },
        },
      ],
    },
  ],
  problems: [],
  refreshIntervalSeconds: 0,
}

const noRoute = () => Promise.resolve<NextStepList | null>(null)

/** The section with the steps that the overview carries. */
function Section(props: Omit<NextStepsSectionProps, 'steps'>) {
  const steps = useRepositorySteps(props.overview, noRoute)
  return <NextStepsSection {...props} steps={steps} />
}

function renderSection(init?: (reportId: string) => Promise<DraftState>) {
  const onAction = vi.fn()
  render(
    <Section
      overview={OVERVIEW}
      onAction={onAction}
      firstRecord={init && { init }}
    />
  )
  const card = screen.getByRole('region', { name: /^Next steps/ })
  return { user: userEvent.setup(), onAction, card }
}

describe('the button of a first record', () => {
  it('stays away when the server does not accept the action', () => {
    const { card } = renderSection()
    expect(
      within(card).getByRole('button', { name: 'See how to start' })
    ).toBeTruthy()
    expect(
      within(card).queryByRole('button', { name: /first record/ })
    ).toBeNull()
  })

  it('writes the template in the draft of the repository, then opens the draft', async () => {
    const init = vi.fn(() => Promise.resolve({} as DraftState))
    const { user, onAction, card } = renderSection(init)
    await user.click(
      within(card).getByRole('button', {
        name: 'Write a first record from a template',
      })
    )
    expect(init).toHaveBeenCalledWith('shop')
    await vi.waitFor(() =>
      expect(onAction).toHaveBeenCalledWith('shop', {
        view: 'draft',
        label: 'Open the draft',
      })
    )
  })

  it('shows the text of the server when it refuses', async () => {
    const init = vi.fn(() =>
      Promise.reject(new Error('docs/adr already holds 1 decision record'))
    )
    const { user, onAction, card } = renderSection(init)
    await user.click(
      within(card).getByRole('button', {
        name: 'Write a first record from a template',
      })
    )
    expect((await within(card).findByRole('alert')).textContent).toBe(
      'The record cannot be written: docs/adr already holds 1 decision record'
    )
    expect(onAction).not.toHaveBeenCalled()
  })
})
