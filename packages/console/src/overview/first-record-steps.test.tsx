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

describe('the step of a first record', () => {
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
      within(card).getByRole('button', { name: 'Write the first record' })
    )
    expect(init).toHaveBeenCalledWith('shop', undefined)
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
      within(card).getByRole('button', { name: 'Write the first record' })
    )
    expect((await within(card).findByRole('alert')).textContent).toBe(
      'The record cannot be written: docs/adr already holds 1 decision record'
    )
    expect(onAction).not.toHaveBeenCalled()
  })

  it('folds the documents that look like decisions into the step of the first record', () => {
    const [shop] = OVERVIEW.repositories
    render(
      <Section
        overview={{
          ...OVERVIEW,
          repositories: [
            {
              ...shop!,
              steps: [
                {
                  kind: 'candidate-documents',
                  target: { kind: 'repository' },
                  method: 'automatic',
                  verification: 'has-decision',
                  data: {
                    probableDecisions: 2,
                    drafts: 1,
                    citations: 4,
                    citingFiles: 2,
                  },
                },
                ...(shop!.steps ?? []),
              ],
            },
          ],
        }}
        onAction={() => {}}
        firstRecord={{ init: () => Promise.resolve({} as DraftState) }}
      />
    )
    const card = screen.getByRole('region', { name: /^Next steps/ })
    expect(
      within(card).getByRole('button', { name: 'See the 3 documents' })
    ).toBeTruthy()
    // The step of the documents is not listed a second time.
    expect(within(card).queryByText(/other step/)).toBeNull()
    expect(
      within(card).queryByRole('button', { name: 'Open Documents' })
    ).toBeNull()
  })

  it('keeps in sight the whole step of a repository whose first record is not the main step', async () => {
    const [shop] = OVERVIEW.repositories
    const onAction = vi.fn()
    render(
      <Section
        overview={{
          ...OVERVIEW,
          repositories: [
            {
              ...shop!,
              reportId: 'api',
              name: 'api',
              decisions: { total: 3, inForce: 3, proposed: 0, accepted: 3 },
              signals: { broken: 1, review: 0, order: 0 },
              steps: [
                {
                  kind: 'fix-broken',
                  target: { kind: 'repository' },
                  method: 'automatic',
                  verification: 'no-broken-signal',
                  data: { broken: 1 },
                },
              ],
            },
            {
              ...shop!,
              steps: [
                {
                  kind: 'candidate-documents',
                  target: { kind: 'repository' },
                  method: 'automatic',
                  verification: 'has-decision',
                  data: {
                    probableDecisions: 1,
                    drafts: 0,
                    citations: 4,
                    citingFiles: 2,
                  },
                },
                ...(shop!.steps ?? []),
              ],
            },
          ],
        }}
        onAction={onAction}
        firstRecord={{ init: () => Promise.resolve({} as DraftState) }}
      />
    )
    const user = userEvent.setup()
    const card = screen.getByRole('region', { name: /^Next steps/ })
    expect(card.querySelector('.ui-banner-kicker')?.textContent).toBe(
      'Next step\u00a0· api'
    )
    // The step keeps its choice of a start, outside the folded steps.
    expect(within(card).queryByText(/other step/)).toBeNull()
    const step = within(card).getByRole('region', {
      name: /Write the first record of shop/,
    })
    expect(
      within(step).getByRole('combobox', {
        name: 'Start the record of shop from',
      })
    ).toBeTruthy()
    expect(
      within(step)
        .getAllByRole('button')
        .map(button => button.textContent)
    ).toEqual([
      'Write the first record',
      'See the 1 document',
      'See how to start',
    ])
    await user.click(
      within(step).getByRole('button', { name: 'See the 1 document' })
    )
    expect(onAction).toHaveBeenCalledWith('shop', {
      view: 'documents',
      label: 'Open Documents',
    })
  })

  it('links the documents once, with Open Documents, when the page writes no record', () => {
    const [shop] = OVERVIEW.repositories
    render(
      <Section
        overview={{
          ...OVERVIEW,
          repositories: [
            {
              ...shop!,
              steps: [
                {
                  kind: 'candidate-documents',
                  target: { kind: 'repository' },
                  method: 'automatic',
                  verification: 'has-decision',
                  data: {
                    probableDecisions: 1,
                    drafts: 0,
                    citations: 0,
                    citingFiles: 0,
                  },
                },
                ...(shop!.steps ?? []),
              ],
            },
          ],
        }}
        onAction={() => {}}
      />
    )
    const card = screen.getByRole('region', { name: /^Next steps/ })
    expect(
      within(card).getByRole('button', { name: 'Open Documents' })
    ).toBeTruthy()
    expect(within(card).queryByRole('button', { name: /^See the/ })).toBeNull()
  })
})
