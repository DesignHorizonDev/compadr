import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { LevelLegend } from './LevelLegend.tsx'

afterEach(cleanup)

describe('LevelLegend', () => {
  it('folds the three levels and what each one means under one summary', async () => {
    const { container } = render(<LevelLegend />)
    const details = container.querySelector('details')!
    expect(details.open).toBe(false)
    await userEvent.setup().click(screen.getByText('What the levels mean'))
    expect(details.open).toBe(true)
    expect(
      [...container.querySelectorAll('dt')].map(term => term.textContent)
    ).toEqual(['✗ Broken', '⚠ To review', '↻ Review order'])
    expect(
      screen.getByText('Changes that order the review, without alert.')
    ).toBeTruthy()
  })
})
