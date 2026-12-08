import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Introduction, INTRODUCTION_KEY } from './Introduction.tsx'

afterEach(cleanup)
beforeEach(() => localStorage.clear())

describe('Introduction', () => {
  it('explains the terms until a person closes it, and keeps it closed', async () => {
    const user = userEvent.setup()
    render(<Introduction />)
    expect(
      screen.getByRole('heading', {
        name: 'How Compadr reads your repositories',
      })
    ).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(6)
    await user.click(
      screen.getByRole('button', { name: 'Close the introduction' })
    )
    expect(localStorage.getItem(INTRODUCTION_KEY)).toBe('closed')
    expect(screen.queryByRole('heading')).toBeNull()

    // A new visit finds it closed.
    cleanup()
    render(<Introduction />)
    expect(screen.queryByRole('heading')).toBeNull()
    await user.click(
      screen.getByRole('button', {
        name: 'How Compadr reads your repositories',
      })
    )
    expect(screen.getByRole('heading')).toBeTruthy()
    expect(localStorage.getItem(INTRODUCTION_KEY)).toBeNull()
  })
})
