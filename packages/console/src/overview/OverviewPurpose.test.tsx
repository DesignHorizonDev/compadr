import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { RepositoryOverview } from '../portal.ts'
import { OverviewPurpose } from './OverviewPurpose.tsx'

afterEach(cleanup)

const repository = (
  over: Partial<RepositoryOverview> = {}
): RepositoryOverview => ({
  reportId: 'api',
  name: 'billing-api',
  ref: 'main',
  commit: '4f1c2a9e0000000000000000000000000000000',
  generatedAt: '2026-11-02T10:00:00Z',
  decisions: { total: 43, inForce: 40, proposed: 3 },
  signals: { broken: 37, review: 5, order: 8 },
  decisionStates: { broken: 9, review: 4, order: 8, inSync: 22 },
  zones: { total: 8, covered: 5 },
  refreshedAt: null,
  refreshError: null,
  ...over,
})

const empty = (name: string) =>
  repository({
    reportId: name,
    name,
    decisions: { total: 0, inForce: 0, proposed: 0 },
    signals: { broken: 0, review: 0, order: 0 },
    decisionStates: { broken: 0, review: 0, order: 0, inSync: 0 },
  })

const heading = () => screen.getByRole('heading', { level: 2 }).textContent
const pills = (container: HTMLElement) =>
  [...container.querySelectorAll('.ui-pill')].map(pill => pill.textContent)

describe('OverviewPurpose', () => {
  it('counts the decisions that the code departs from, by state', () => {
    const { container } = render(
      <OverviewPurpose repositories={[repository()]} drafts />
    )
    expect(heading()).toBe('The code departs from 13 of 43 decisions')
    expect(pills(container)).toEqual([
      '✗ 9 broken',
      '⚠ 4 to review',
      '↻ 8 review order',
      '✓ 22 in sync',
    ])
    expect(
      screen.getByText(
        'Each correction adds a commit to the draft. A person publishes the draft as one pull request.'
      )
    ).toBeTruthy()
  })

  it('folds the terms of the page under a summary', async () => {
    const user = userEvent.setup()
    render(<OverviewPurpose repositories={[repository()]} drafts />)
    const summary = screen.getByText('How Compadr reads a repository')
    const details = summary.closest('details')!
    expect(details.open).toBe(false)
    await user.click(summary)
    expect(details.open).toBe(true)
    expect(screen.getByText(/A record is a file of the folder/)).toBeTruthy()
  })

  it('says that a repository has no record yet', () => {
    const { container } = render(
      <OverviewPurpose repositories={[empty('atlas-web')]} drafts />
    )
    expect(heading()).toBe(
      'Compadr shows where the code departs from its decisions'
    )
    expect(pills(container)).toEqual([])
    expect(screen.getByText(/This repository has no record yet\./)).toBeTruthy()
    expect(screen.getByText(/Once a first record exists/)).toBeTruthy()
  })

  it('names the first record that the draft holds', () => {
    render(
      <OverviewPurpose
        repositories={[empty('atlas-web')]}
        drafts
        firstInDraft={[
          { draft: 'console', repository: 'atlas-web', record: 1 },
        ]}
      />
    )
    expect(
      screen.getByText(
        /The draft console holds the first record of atlas-web, ADR-0001\. The repository holds it once a person publishes the draft\./
      )
    ).toBeTruthy()
    expect(screen.queryByText(/has no record yet/)).toBeNull()
    expect(screen.queryByText(/Once a first record exists/)).toBeNull()
  })

  it('adds up several repositories and names the one without a record', () => {
    const { container } = render(
      <OverviewPurpose
        repositories={[repository(), empty('atlas-web')]}
        drafts
      />
    )
    expect(heading()).toBe(
      'The code departs from 13 decisions in 1 of 2 repositories'
    )
    expect(pills(container)).toContain('atlas-web has no record yet')
    expect(
      screen.getByText(
        /to the draft of its repository\. A person publishes each/
      )
    ).toBeTruthy()
  })

  it('says that the code matches its decisions when none departs', () => {
    render(
      <OverviewPurpose
        repositories={[
          repository({
            decisionStates: { broken: 0, review: 0, order: 2, inSync: 5 },
          }),
        ]}
        drafts
      />
    )
    expect(heading()).toBe('The code matches its 7 decisions')
  })

  it('leaves the draft out of a console that keeps none', () => {
    render(<OverviewPurpose repositories={[repository()]} drafts={false} />)
    expect(screen.queryByText(/adds a commit to the draft/)).toBeNull()
    expect(screen.queryByText(/The draft holds/)).toBeNull()
  })

  it('keeps the general title when a repository gives no states', () => {
    const { container } = render(
      <OverviewPurpose
        repositories={[repository({ decisionStates: undefined })]}
        drafts
      />
    )
    expect(heading()).toBe(
      'Compadr shows where the code departs from its decisions'
    )
    expect(pills(container)).toEqual([])
  })
})
