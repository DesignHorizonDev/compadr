import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Inventory } from '@compadr/format'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DraftState } from '../drafts.ts'
import { FirstRecordStep } from './FirstRecordStep.tsx'
import type { StepText } from './next-step-text.ts'

afterEach(cleanup)

const STEP: StepText = {
  text: 'This repository has no decision record in docs/adr.',
  action: { view: 'decisions', label: 'See how to start' },
  blocking: false,
  firstRecord: true,
  candidates: { documents: 2, citations: 5 },
  pill: { tone: 'info', label: 'New' },
  rank: 4,
}

function document(path: string, cited: number) {
  return {
    path,
    title: null,
    class: 'probable-decision',
    marks: [],
    status: null,
    citations: { count: cited, files: cited, sections: [], zones: [] },
  }
}

const INVENTORY = {
  documents: [
    document('docs/cache.md', 1),
    document('docs/architecture/mail.md', 4),
    { ...document('README.md', 9), class: 'guide' },
  ],
} as unknown as Inventory

function renderStep(init = vi.fn(() => Promise.resolve({} as DraftState))) {
  const onAction = vi.fn()
  render(
    <FirstRecordStep
      reportId="shop"
      repository="shop"
      step={STEP}
      cited={[{ decision: 5, citations: 3 }]}
      kicker="Next step"
      action={{ init }}
      onAction={onAction}
      loadInventory={() => Promise.resolve(INVENTORY)}
    />
  )
  return { user: userEvent.setup(), init, onAction }
}

describe('the step of a first record', () => {
  it('offers the documents that look like decisions, the cited numbers and the template', async () => {
    renderStep()
    const start = screen.getByRole<HTMLSelectElement>('combobox', {
      name: 'Start from',
    })
    await within(start).findByRole('option', { name: /docs\/cache\.md/ })
    expect(
      within(start)
        .getAllByRole('option')
        .map(option => option.textContent)
    ).toEqual([
      'docs/architecture/mail.md, cited 4 times',
      'docs/cache.md, cited once',
      'ADR-0005, cited 3 times by the code without a record',
      'An empty record from the template',
    ])
    // The most cited document is chosen first.
    expect(start.value).toBe('document:docs/architecture/mail.md')
  })

  it('writes the record from the chosen start, then opens the draft', async () => {
    const { user, init, onAction } = renderStep()
    await screen.findByRole('option', { name: /mail\.md/ })
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Start from' }),
      'number:5'
    )
    await user.click(
      screen.getByRole('button', { name: 'Write the first record' })
    )
    expect(init).toHaveBeenCalledWith('shop', { number: 5 })
    await vi.waitFor(() =>
      expect(onAction).toHaveBeenCalledWith({
        view: 'draft',
        label: 'Open the draft',
      })
    )
  })

  it('writes the template alone without a document or a cited number', async () => {
    const init = vi.fn(() => Promise.resolve({} as DraftState))
    const user = userEvent.setup()
    render(
      <FirstRecordStep
        reportId="shop"
        repository="shop"
        step={{ ...STEP, candidates: undefined }}
        cited={[]}
        kicker="Next step"
        action={{ init }}
        onAction={() => {}}
        loadInventory={() => Promise.resolve(null)}
      />
    )
    expect(screen.queryByRole('button', { name: /^See the/ })).toBeNull()
    await user.click(
      screen.getByRole('button', { name: 'Write the first record' })
    )
    expect(init).toHaveBeenCalledWith('shop', undefined)
  })

  it('asks for another start when the server refuses the chosen one', async () => {
    const init = vi.fn(() =>
      Promise.reject(
        new Error(
          'docs/architecture/mail.md holds more than 200000 characters, and a first record copies a shorter document'
        )
      )
    )
    const { user, onAction } = renderStep(init)
    await screen.findByRole('option', { name: /mail\.md/ })
    await user.click(
      screen.getByRole('button', { name: 'Write the first record' })
    )
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The record cannot be written: docs/architecture/mail.md holds more than 200000 characters, and a first record copies a shorter document. Choose another start, or an empty record from the template.'
    )
    expect(onAction).not.toHaveBeenCalled()
    // The button writes again from the start that the person chooses then.
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Write the first record',
      }).disabled
    ).toBe(false)
  })

  it('links to the documents and to the way to start', async () => {
    const { user, onAction } = renderStep()
    await user.click(
      screen.getByRole('button', { name: 'See the 2 documents' })
    )
    expect(onAction).toHaveBeenCalledWith({
      view: 'documents',
      label: 'Open Documents',
    })
    await user.click(screen.getByRole('button', { name: 'See how to start' }))
    expect(onAction).toHaveBeenCalledWith(STEP.action)
  })
})
