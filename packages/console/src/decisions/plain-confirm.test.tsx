import type { PlainSuggestion } from '@compadr/format'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  AssistRefusedError,
  type AssistEstimate,
  type EstimateAnswer,
  type PlainSource,
} from '../assist.ts'
import { installModalDialog } from '../testing/dialog.ts'
import { PlainSection } from './PlainSection.tsx'

afterEach(cleanup)
beforeAll(installModalDialog)

const version: PlainSuggestion = {
  kind: 'plain',
  schemaVersion: 1,
  status: 'suggested',
  provenance: {
    model: 'compadr-assist-1',
    promptVersion: 'plain-2',
    inputHash: 'd'.repeat(64),
    createdAt: '2026-11-17T10:00:00Z',
  },
  summary: 'Invoices go out once.',
}

const known = (values: Partial<AssistEstimate> = {}): EstimateAnswer => ({
  state: 'known',
  estimate: {
    kind: 'plain',
    credits: 1,
    replay: false,
    remaining: 47,
    ...values,
  },
})

/** A source that counts the costs and the versions that the section asks for. */
function counting(
  quote: () => Promise<EstimateAnswer> = () => Promise.resolve(known()),
  read: () => Promise<PlainSuggestion> = () => Promise.resolve(version)
) {
  const quoted: string[] = []
  const asked: string[] = []
  const source: PlainSource = {
    available: () => Promise.resolve(true),
    cached: () => Promise.resolve(null),
    read: (id, decision) => {
      asked.push(`${id}:${decision}`)
      return read()
    },
    quote: (id, decision) => {
      quoted.push(`${id}:${decision}`)
      return quote()
    },
  }
  return { source, quoted, asked }
}

const section = (
  source: PlainSource,
  props: Partial<Parameters<typeof PlainSection>[0]> = {}
) => (
  <PlainSection
    source={source}
    id="shop"
    decision={4}
    label="ADR-0004"
    {...props}
  />
)

const opener = () =>
  screen.findByRole('button', { name: 'Read in plain language' })
const confirmButton = () =>
  within(screen.getByRole('dialog')).getByRole('button', {
    name: /^Read in plain language/,
  })

describe('the section in plain language before a click', () => {
  it('asks for no cost, and shows none', async () => {
    const { source, quoted, asked } = counting()
    render(section(source))
    const button = await opener()
    expect(button.textContent).toBe('Read in plain language')
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    expect(button.className).toContain('ui-assist')
    expect(screen.queryByText(/credit/)).toBeNull()
    expect(screen.queryByText(/loading the cost/)).toBeNull()
    expect(quoted).toEqual([])
    expect(asked).toEqual([])
  })
})

describe('where the text of a record goes', () => {
  it('names the machine in a local console only', async () => {
    const { source } = counting()
    const { unmount } = render(section(source, { local: true }))
    await opener()
    expect(
      screen.getByText(/The text of the record leaves the machine\./)
    ).toBeTruthy()
    unmount()

    render(section(source))
    await opener()
    expect(screen.queryByText(/leaves the machine/)).toBeNull()
    expect(
      screen.getByText(/The text of the record is sent to the assist service\./)
    ).toBeTruthy()
  })
})

describe('the dialog of a version in plain language', () => {
  it('names the decision, reads the cost once, and sends nothing', async () => {
    let answer: (value: EstimateAnswer) => void = () => {}
    const { source, quoted, asked } = counting(
      () => new Promise(done => (answer = done))
    )
    const user = userEvent.setup()
    render(section(source))
    await user.click(await opener())
    const dialog = within(screen.getByRole('dialog'))
    const title = dialog.getByRole('heading', {
      name: 'Read ADR-0004 in plain language',
    })
    expect(document.activeElement).toBe(title)
    expect(
      dialog.getByText(
        'The assist service writes this record in plain language. The text of the record is sent to the assist service. The record stays the reference.'
      )
    ).toBeTruthy()
    // While the cost is read, the confirmation takes no click, and no step
    // of another page shows.
    expect(confirmButton().getAttribute('aria-disabled')).toBe('true')
    expect(dialog.queryByText(/Reading the change/)).toBeNull()
    await user.click(confirmButton())
    expect(asked).toEqual([])
    answer(known())
    expect((await dialog.findByText('1 credit')).tagName).toBe('DD')
    expect(dialog.getByText('47 credits')).toBeTruthy()
    expect(confirmButton().textContent).toBe(
      'Read in plain language · 1 credit'
    )
    expect(confirmButton().getAttribute('aria-disabled')).toBeNull()
    expect(quoted).toEqual(['shop:4'])
    expect(asked).toEqual([])
  })

  it('starts no call on Cancel or Escape, and gives the focus back', async () => {
    const { source, asked } = counting()
    const user = userEvent.setup()
    render(section(source))
    const button = await opener()
    await user.click(button)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
    await user.click(button)
    // The browser closes a modal dialog on Escape, and says so.
    screen.getByRole<HTMLDialogElement>('dialog').close()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
    expect(asked).toEqual([])
  })

  it('says that a version already kept uses no credit', async () => {
    const { source } = counting(() =>
      Promise.resolve(known({ credits: 0, replay: true, sufficient: false }))
    )
    const user = userEvent.setup()
    render(section(source))
    await user.click(await opener())
    expect(await screen.findByText('No credit')).toBeTruthy()
    expect(
      screen.getByText(
        'The assist service keeps an answer for this record. This call uses no credit.'
      )
    ).toBeTruthy()
    expect(confirmButton().textContent).toBe(
      'Read in plain language · no credit'
    )
    expect(confirmButton().getAttribute('aria-disabled')).toBeNull()
  })

  it('still offers the call when the cost cannot be read, and reads it again', async () => {
    const answers: EstimateAnswer[] = [{ state: 'unavailable' }, known()]
    const { source, quoted } = counting(() => Promise.resolve(answers.shift()!))
    const user = userEvent.setup()
    render(section(source))
    await user.click(await opener())
    expect(
      await screen.findByText(/The cost cannot be read now\./)
    ).toBeTruthy()
    expect(confirmButton().textContent).toBe('Read in plain language')
    expect(confirmButton().getAttribute('aria-disabled')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('1 credit')).toBeTruthy()
    expect(quoted).toEqual(['shop:4', 'shop:4'])
  })

  it('names the setting of a local console only, when the server gives no cost', async () => {
    const told = counting(() => Promise.resolve({ state: 'none' }))
    const silent: PlainSource = {
      available: () => Promise.resolve(true),
      cached: () => Promise.resolve(null),
      read: () => Promise.resolve(version),
    }
    const user = userEvent.setup()
    for (const source of [told.source, silent]) {
      const local = render(section(source, { local: true }))
      await user.click(await opener())
      expect(await screen.findByText(/COMPADR_ASSIST_URL names/)).toBeTruthy()
      expect(confirmButton().getAttribute('aria-disabled')).toBeNull()
      local.unmount()

      const other = render(section(source))
      await user.click(await opener())
      expect(
        await screen.findByText('This server gives no cost for this call.')
      ).toBeTruthy()
      expect(screen.queryByText(/COMPADR_ASSIST_URL/)).toBeNull()
      expect(confirmButton().textContent).toBe('Read in plain language')
      other.unmount()
    }
  })

  it('holds the call back when the server says the credits do not cover it', async () => {
    const { source, asked } = counting(() =>
      Promise.resolve(known({ remaining: 0, sufficient: false }))
    )
    const manage = vi.fn()
    const user = userEvent.setup()
    const { unmount } = render(
      section(source, { credits: { href: '/usage', manage } })
    )
    await user.click(await opener())
    await screen.findByText(/The credits left do not cover this call\./)
    expect(confirmButton().getAttribute('aria-disabled')).toBe('true')
    await user.click(confirmButton())
    expect(asked).toEqual([])
    await user.click(
      screen.getByRole('link', { name: 'Manage the AI credits' })
    )
    expect(manage).toHaveBeenCalledOnce()
    unmount()

    render(section(source, { credits: 'administrator' }))
    await user.click(await opener())
    expect(
      await screen.findByText(
        /An administrator of the portal manages the AI credits\./
      )
    ).toBeTruthy()
  })

  it('shows why the call cannot be made, then lets the section ask again', async () => {
    const { source, quoted, asked } = counting(() =>
      Promise.resolve({ state: 'excluded', message: 'the record stays' })
    )
    const user = userEvent.setup()
    render(section(source))
    const button = await opener()
    await user.click(button)
    const dialog = within(screen.getByRole('dialog'))
    expect(await dialog.findByText('The record stays.')).toBeTruthy()
    expect(
      dialog.queryByRole('button', { name: /^Read in plain language/ })
    ).toBeNull()
    await user.click(dialog.getByRole('button', { name: 'Close' }))
    expect(screen.getByText('The record stays.')).toBeTruthy()
    expect(document.activeElement).toBe(await opener())
    await user.click(await opener())
    expect(quoted).toEqual(['shop:4', 'shop:4'])
    expect(asked).toEqual([])
  })
})

describe('the section after the confirmation', () => {
  it('closes the dialog, says that a call runs, then shows the version', async () => {
    let answer: (value: PlainSuggestion) => void = () => {}
    const { source, asked } = counting(
      undefined,
      () => new Promise(done => (answer = done))
    )
    const user = userEvent.setup()
    render(section(source))
    await user.click(await opener())
    await screen.findByText('1 credit')
    await user.click(confirmButton())
    expect(screen.queryByRole('dialog')).toBeNull()
    // The text and the name of the button both say that a call runs.
    const busy = screen.getByRole('button', {
      name: 'Asking the assist service…',
    })
    expect(busy.textContent).toBe('Asking the assist service…')
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(
      screen.queryByRole('button', { name: 'Read in plain language' })
    ).toBeNull()
    await user.click(busy)
    expect(asked).toEqual(['shop:4'])
    answer(version)
    expect(await screen.findByText('Invoices go out once.')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows the refusal of the service, and reads the cost again at the next opening', async () => {
    const refusals = [
      new AssistRefusedError('1 credit remains of the cap', 'cap', null),
      new AssistRefusedError('ask again in 40 seconds', 'rate', 40),
      new Error('the service answered 503'),
    ]
    const costs = [known(), known({ remaining: 0, sufficient: false })]
    const { source, quoted } = counting(
      () => Promise.resolve(costs.shift() ?? known()),
      () => Promise.reject(refusals.shift()!)
    )
    const user = userEvent.setup()
    render(section(source))
    await user.click(await opener())
    await screen.findByText('47 credits')
    await user.click(confirmButton())
    expect((await screen.findByRole('alert')).textContent).toBe(
      'No version: 1 credit remains of the cap'
    )
    // No cost stays on the page after the refusal.
    expect((await opener()).textContent).toBe('Read in plain language')
    expect(screen.queryByText(/47 credits/)).toBeNull()
    // The next dialog shows the new answer of the server, not the old one.
    await user.click(await opener())
    expect(await screen.findByText('0 credits')).toBeTruthy()
    expect(screen.queryByText('47 credits')).toBeNull()
    expect(quoted).toEqual(['shop:4', 'shop:4'])
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    for (const message of [
      'ask again in 40 seconds',
      'the service answered 503',
    ]) {
      await user.click(await opener())
      await screen.findByText('1 credit')
      await user.click(confirmButton())
      expect((await screen.findByRole('alert')).textContent).toBe(
        `No version: ${message}`
      )
    }
  })
})
