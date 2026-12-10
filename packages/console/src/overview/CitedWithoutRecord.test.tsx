import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SIGNAL_TITLES } from '../drift/signals.ts'
import type { QueueRow, RepositoryOverview } from '../portal.ts'
import { CitedWithoutRecord } from './CitedWithoutRecord.tsx'

afterEach(cleanup)

const repository = (reportId: string, total: number): RepositoryOverview => ({
  reportId,
  name: `${reportId}-repo`,
  ref: 'main',
  commit: '4f1c2a9e0000000000000000000000000000000',
  generatedAt: '2026-11-02T10:00:00Z',
  decisions: { total, inForce: total, proposed: 0 },
  signals: { broken: 0, review: 0, order: 0 },
  zones: null,
  refreshedAt: null,
  refreshError: null,
})

const cited = (
  reportId: string,
  decision: number,
  target: string
): QueueRow => ({
  reportId,
  repository: `${reportId}-repo`,
  signalId: `${decision}:${target}`,
  level: 'broken',
  title: SIGNAL_TITLES['unknown-decision-cited'],
  target,
  note: null,
  decision,
  decisionTitle: null,
  area: null,
  citedAt: null,
})

const ROWS = [
  cited('web', 1, 'src/a.ts:3'),
  cited('web', 5, 'src/a.ts:4'),
  cited('web', 5, 'src/a.ts:9'),
  cited('web', 5, 'src/b.ts:2'),
  cited('api', 7, 'src/c.ts:1'),
]

const lines = () =>
  screen.getAllByRole('listitem').map(item => item.textContent)

describe('CitedWithoutRecord', () => {
  it('lists the numbers that the code cites, the most cited first', () => {
    render(
      <CitedWithoutRecord rows={ROWS} repositories={[repository('web', 0)]} />
    )
    expect(
      screen.getByRole('region', {
        name: /^Decision numbers cited without a record/,
      })
    ).toBeTruthy()
    expect(lines()).toEqual([
      'ADR-0005 in 2 code files3 citations',
      'ADR-0001 in 1 code file1 citation',
    ])
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull()
  })

  it('leaves out a repository that holds records', () => {
    const { container } = render(
      <CitedWithoutRecord rows={ROWS} repositories={[repository('web', 4)]} />
    )
    expect(container.textContent).toBe('')
  })

  it('names each repository without a record when the overview covers several', () => {
    render(
      <CitedWithoutRecord
        rows={ROWS}
        repositories={[
          repository('web', 0),
          repository('api', 0),
          repository('docs', 3),
        ]}
      />
    )
    const api = screen.getByRole('region', { name: 'api-repo' })
    expect(within(api).getByRole('listitem').textContent).toBe(
      'ADR-0007 in 1 code file1 citation'
    )
    expect(
      screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)
    ).toEqual(['web-repo', 'api-repo'])
  })
})
