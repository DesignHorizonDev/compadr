import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { UsageInfo } from '../portal.ts'
import { fakePortal } from '../testing/portal.ts'
import { UsageView } from './UsageView.tsx'

afterEach(cleanup)

const USAGE: UsageInfo = {
  month: '2026-11',
  included: 100,
  cap: 100,
  capSet: false,
  used: 12,
  byKind: { plain: 2, check: 10 },
  byRepository: { app: 12 },
}

describe('UsageView', () => {
  it('groups the credits in cards, with setting the cap as the main action', async () => {
    render(
      <UsageView portal={fakePortal({ usage: () => Promise.resolve(USAGE) })} />
    )
    for (const title of [
      'This month',
      'Monthly cap',
      'By kind',
      'By repository',
    ]) {
      expect(await screen.findByRole('region', { name: title })).toBeTruthy()
    }
    expect(
      screen.getByRole('button', { name: 'Set the cap' }).className
    ).toContain('ui-button-primary')
    expect(
      screen.getByRole('table', { name: 'By kind' }).textContent
    ).toContain('Semantic check10')
  })

  it('shows the credits of the month, and sets the cap', async () => {
    const caps: (number | null)[] = []
    let current = USAGE
    const portal = fakePortal({
      usage: () => Promise.resolve(current),
      setUsageCap: cap => {
        caps.push(cap)
        current = {
          ...current,
          cap: cap ?? current.included,
          capSet: cap !== null,
        }
        return Promise.resolve(current)
      },
    })
    const user = userEvent.setup()
    let changes = 0
    render(<UsageView portal={portal} onChange={() => (changes += 1)} />)
    expect(
      await screen.findByText(
        'The credits that the assist service used in November 2026'
      )
    ).toBeTruthy()
    // The bar gives the figures once: the sentence below does not repeat them.
    expect(screen.getAllByText('12 of 100 credits')).toHaveLength(1)
    expect(screen.queryByText(/12 of 100 credits used/)).toBeNull()
    expect(screen.getByText('Semantic check')).toBeTruthy()
    expect(
      screen.getByText(
        /No administrator set a cap. The cap equals the included volume of the month\./
      )
    ).toBeTruthy()
    expect(screen.queryByText(/pack/)).toBeNull()
    const field = screen.getByLabelText('Cap of the month')
    await user.clear(field)
    await user.type(field, '150')
    await user.click(screen.getByRole('button', { name: 'Set the cap' }))
    expect(await screen.findByText('12 of 150 credits')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Remove the cap' }))
    expect(await screen.findByText('12 of 100 credits')).toBeTruthy()
    expect(caps).toEqual([150, null])
    expect(changes).toBe(2)
  })

  it('shows the failure of a setting in the card of that setting', async () => {
    const user = userEvent.setup()
    render(
      <UsageView
        portal={fakePortal({
          usage: () => Promise.resolve({ ...USAGE, outcomes: true }),
          setUsageOutcomes: () => Promise.reject(new Error('Service down')),
        })}
      />
    )
    await user.click(
      await screen.findByLabelText('Send the outcome of each suggestion')
    )
    const signal = screen.getByRole('region', { name: 'Outcome signal' })
    expect((await within(signal).findByRole('alert')).textContent).toContain(
      'Service down'
    )
    const cap = screen.getByRole('region', { name: 'Monthly cap' })
    expect(within(cap).queryByRole('alert')).toBeNull()
  })

  it('offers the outcome signal only when the service records outcomes, and sets it', async () => {
    const settings: boolean[] = []
    let current: UsageInfo = { ...USAGE, outcomes: true }
    const user = userEvent.setup()
    render(
      <UsageView
        portal={fakePortal({
          usage: () => Promise.resolve(current),
          setUsageOutcomes: on => {
            settings.push(on)
            current = { ...current, outcomes: on }
            return Promise.resolve(current)
          },
        })}
      />
    )
    const box = await screen.findByLabelText<HTMLInputElement>(
      'Send the outcome of each suggestion'
    )
    expect(box.checked).toBe(true)
    expect(
      screen.getByText(/holds no code and no text of a record/)
    ).toBeTruthy()
    await user.click(box)
    expect(settings).toEqual([false])
    expect(
      (
        await screen.findByLabelText<HTMLInputElement>(
          'Send the outcome of each suggestion'
        )
      ).checked
    ).toBe(false)
    cleanup()
    render(
      <UsageView portal={fakePortal({ usage: () => Promise.resolve(USAGE) })} />
    )
    await screen.findByText(/November 2026/)
    expect(
      screen.queryByLabelText('Send the outcome of each suggestion')
    ).toBeNull()
  })

  it('names the packs only when the service gives them, for a cap above the included volume', async () => {
    render(
      <UsageView
        portal={fakePortal({
          usage: () => Promise.resolve({ ...USAGE, cap: 50, capSet: true }),
        })}
      />
    )
    expect(await screen.findByText(/within the included volume/)).toBeTruthy()
    expect(screen.queryByText(/pack/)).toBeNull()
    expect(screen.queryByText(/overage/)).toBeNull()
    cleanup()
    render(
      <UsageView
        portal={fakePortal({
          usage: () => Promise.resolve({ ...USAGE, cap: 150, capSet: true }),
        })}
      />
    )
    expect(
      await screen.findByText(/above the included volume of the month/)
    ).toBeTruthy()
    expect(screen.queryByText(/pack/)).toBeNull()
    expect(screen.queryByText(/overage/)).toBeNull()
    cleanup()
    render(
      <UsageView
        portal={fakePortal({
          usage: () =>
            Promise.resolve({
              ...USAGE,
              cap: 150,
              capSet: true,
              packBalance: 80,
            }),
        })}
      />
    )
    expect(
      await screen.findByText(
        /the calls take their credits from the prepaid packs, up to this cap/
      )
    ).toBeTruthy()
    expect(screen.queryByText(/overage/)).toBeNull()
  })

  it('shows the credits that the packs hold when the service gives them', async () => {
    render(
      <UsageView
        portal={fakePortal({
          usage: () =>
            Promise.resolve({
              ...USAGE,
              cap: 280,
              used: 120,
              packBalance: 180,
            }),
        })}
      />
    )
    expect(
      await screen.findByText(/The packs of credits hold 180 credits\./)
    ).toBeTruthy()
    expect(
      screen.getByText(
        /the included volume of the month and the credits of the packs/
      )
    ).toBeTruthy()
    cleanup()
    render(
      <UsageView
        portal={fakePortal({
          usage: () => Promise.resolve({ ...USAGE, packBalance: 0 }),
        })}
      />
    )
    expect(
      await screen.findByText(/The organization holds no pack of credits\./)
    ).toBeTruthy()
  })

  it('shows the credits by person only when the service gives them', async () => {
    render(
      <UsageView
        portal={fakePortal({
          usage: () =>
            Promise.resolve({
              ...USAGE,
              byLogin: [
                { login: null, credits: 9 },
                { login: 'ann', credits: 2 },
                { login: 'bob', credits: 'many' },
                { login: '', credits: 4 },
                null,
                { login: 'cid', credits: 7 },
              ] as never,
            }),
        })}
      />
    )
    const table = await screen.findByRole('table', { name: 'By person' })
    const cells = [...table.querySelectorAll('tbody tr')].map(row =>
      [...row.querySelectorAll('td')].map(cell => cell.textContent)
    )
    expect(cells).toEqual([
      ['cid', '7'],
      ['ann', '2'],
      ['No GitHub account (CI tokens and portal pages)', '9'],
    ])
    cleanup()
    render(
      <UsageView portal={fakePortal({ usage: () => Promise.resolve(USAGE) })} />
    )
    await screen.findByText(/November 2026/)
    expect(screen.queryByRole('table', { name: 'By person' })).toBeNull()
  })

  it('says when the portal asks no service, and when the service fails', async () => {
    let attempts = 0
    render(<UsageView portal={fakePortal()} />)
    expect(
      await screen.findByText(/This portal does not ask the assist service/)
    ).toBeTruthy()
    cleanup()
    render(
      <UsageView
        portal={fakePortal({
          usage: () => {
            attempts += 1
            return Promise.reject(new Error('the service answered 503'))
          },
        })}
        delays={[0, 0]}
      />
    )
    expect(
      await screen.findByText(
        /The AI credits cannot be loaded: the service answered 503/
      )
    ).toBeTruthy()
    // The read is tried again twice before the page gives up.
    expect(attempts).toBe(3)
  })
})
