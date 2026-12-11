import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  AssistRefusedError,
  type AssistEstimate,
  type DraftDecisionOutcome,
  type DraftDecisionSource,
  type EstimateAnswer,
  type KeptDraft,
} from '../assist.ts'
import type { ReportSource } from '../reports.ts'
import type { BranchChange } from '../reviews.ts'
import { installModalDialog } from '../testing/dialog.ts'
import { DraftDecisionCell } from './DraftDecisionCell.tsx'
import { ReviewsView } from './ReviewsView.tsx'

afterEach(cleanup)
beforeAll(installModalDialog)

const outcome: DraftDecisionOutcome = {
  model: 'compadr-assist-1',
  promptVersion: 'draft-3',
  createdAt: '2026-11-19T10:00:00Z',
  commit: 'c'.repeat(40),
  excluded: [],
  problems: [],
  result: { kind: 'not-needed', reason: 'it only applies a decision.' },
}

const known = (values: Partial<AssistEstimate> = {}): EstimateAnswer => ({
  state: 'known',
  estimate: {
    kind: 'draft',
    credits: 3,
    replay: false,
    remaining: 47,
    ...values,
  },
})

const none = (reportId: string): KeptDraft => ({ reportId, state: 'none' })

/** A source that counts the costs and the drafts that the page asks for. */
function counting(
  quote: (id: string) => Promise<EstimateAnswer> = () =>
    Promise.resolve(known()),
  draft: (id: string) => Promise<DraftDecisionOutcome> = () =>
    Promise.resolve(outcome)
) {
  const quoted: string[] = []
  const drafted: string[] = []
  const source: DraftDecisionSource = {
    available: () => Promise.resolve(true),
    cached: () => Promise.resolve(null),
    draft: id => {
      drafted.push(id)
      return draft(id)
    },
    quote: id => {
      quoted.push(id)
      return quote(id)
    },
  }
  return { source, quoted, drafted }
}

const rowButton = (branch: string) =>
  screen.getByRole('button', {
    name: `Suggest a record from the change of ${branch}`,
  })
const confirmButton = () =>
  screen.getByRole('button', { name: /^Suggest the record/ })

function cell(
  source: DraftDecisionSource,
  branch = 'feat',
  props: Partial<Parameters<typeof DraftDecisionCell>[0]> = {}
) {
  return (
    <DraftDecisionCell
      source={source}
      reportId={`app--${branch}`}
      branch={branch}
      kept={none(`app--${branch}`)}
      {...props}
    />
  )
}

describe('the Reviews page before a click', () => {
  const change = (branch: string): BranchChange => ({
    reportId: `app--${branch}`,
    baseReportId: 'app',
    branch,
    commit: 'c'.repeat(40),
    pullRequest: null,
  })
  const reports: ReportSource = {
    list: () => Promise.resolve([]),
    get: () => Promise.reject(new Error('unknown')),
  }

  it('asks for no cost, for the rows shown and for the folded group', async () => {
    const { source, quoted, drafted } = counting()
    const user = userEvent.setup()
    render(
      <ReviewsView
        reviews={{
          list: () =>
            Promise.resolve({
              reviews: [],
              changes: [
                change('feat-a'),
                change('feat-b'),
                change('dependabot/npm/left-pad'),
              ],
            }),
        }}
        reports={reports}
        baseReportId="app"
        drafting={source}
      />
    )
    const section = await screen.findByRole('region', {
      name: 'Branches without a proposed decision',
    })
    expect(
      await within(section).findAllByRole('button', {
        name: /^Suggest a record from the change of feat-/,
      })
    ).toHaveLength(2)
    // The rows show no cost and no credits left.
    expect(section.textContent).not.toMatch(/credit|loading the cost/)
    expect(quoted).toEqual([])
    // Unfolding the dependency updates asks nothing either.
    await user.click(within(section).getByText('Dependency updates (1)'))
    expect(
      within(section).getByRole('button', {
        name: 'Suggest a record from the change of dependabot/npm/left-pad',
      })
    ).toBeTruthy()
    expect(quoted).toEqual([])
    expect(drafted).toEqual([])
  })
})

describe('the dialog that confirms a draft', () => {
  it('reads the cost of its row when it opens, with the focus on its title', async () => {
    let tell: (answer: EstimateAnswer) => void = () => {}
    const { source, quoted, drafted } = counting(
      () =>
        new Promise(resolve => {
          tell = resolve
        })
    )
    const user = userEvent.setup()
    render(
      <>
        {cell(source, 'feat')}
        {cell(source, 'fix')}
      </>
    )
    const opener = rowButton('feat')
    expect(opener.getAttribute('aria-haspopup')).toBe('dialog')
    await user.click(opener)
    const dialog = screen.getByRole('dialog', {
      name: 'Suggest a record from the change of feat',
    })
    expect(document.activeElement).toBe(
      within(dialog).getByRole('heading', { level: 2 })
    )
    expect(quoted).toEqual(['app--feat'])
    // Until the cost arrives, the confirmation takes no click and says why.
    expect(
      within(dialog).getByText('Reading the change of the branch…')
    ).toBeTruthy()
    const waiting = confirmButton()
    expect(waiting.getAttribute('aria-disabled')).toBe('true')
    expect(
      document.getElementById(waiting.getAttribute('aria-describedby')!)
        ?.textContent
    ).toBe('The cost is loading.')
    await user.click(waiting)
    expect(drafted).toEqual([])
    tell(known())
    expect(
      await within(dialog).findByRole('button', {
        name: 'Suggest the record · 3 credits',
      })
    ).toBeTruthy()
    const status = within(dialog).getByRole('status')
    expect(status.textContent).toBe(
      'Estimated cost3 creditsCredits left this month47 credits'
    )
    expect(quoted).toEqual(['app--feat'])
  })

  it('shows no credits left without a cap', async () => {
    const { source } = counting(() =>
      Promise.resolve(known({ remaining: null, credits: 1 }))
    )
    const user = userEvent.setup()
    render(cell(source))
    await user.click(rowButton('feat'))
    expect(
      await screen.findByRole('button', {
        name: 'Suggest the record · 1 credit',
      })
    ).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe(
      'Estimated cost1 credit'
    )
  })

  it('says that an answer already kept uses no credit', async () => {
    const { source } = counting(() =>
      Promise.resolve(known({ replay: true, sufficient: false }))
    )
    const user = userEvent.setup()
    render(cell(source))
    await user.click(rowButton('feat'))
    const confirm = await screen.findByRole('button', {
      name: 'Suggest the record · no credit',
    })
    // An answer already kept is never held back.
    expect(confirm.getAttribute('aria-disabled')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe(
      'Estimated costNo creditThe assist service keeps an answer for this change. This call uses no credit.'
    )
  })

  it('still offers the call, and a new try, when the cost cannot be read', async () => {
    const answers: EstimateAnswer[] = [{ state: 'unavailable' }, known()]
    const { source, quoted, drafted } = counting(() =>
      Promise.resolve(answers.shift()!)
    )
    const user = userEvent.setup()
    render(cell(source))
    await user.click(rowButton('feat'))
    expect(
      await screen.findByText(
        'The cost cannot be read now. The assist service refuses a call beyond the credits left.'
      )
    ).toBeTruthy()
    expect(confirmButton().getAttribute('aria-disabled')).toBeNull()
    expect(confirmButton().textContent).toBe('Suggest the record')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(
      await screen.findByRole('button', {
        name: 'Suggest the record · 3 credits',
      })
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(quoted).toEqual(['app--feat', 'app--feat'])
    expect(drafted).toEqual([])
  })

  it('reads a failed read of the cost as a cost that cannot be read', async () => {
    const { source } = counting(() => Promise.reject(new Error('offline')))
    const user = userEvent.setup()
    render(cell(source))
    await user.click(rowButton('feat'))
    expect(await screen.findByText(/The cost cannot be read now/)).toBeTruthy()
  })

  it('opens without a cost on a server that gives none', async () => {
    const told = counting(() => Promise.resolve({ state: 'none' }))
    const silent: DraftDecisionSource = {
      available: () => Promise.resolve(true),
      cached: () => Promise.resolve(null),
      draft: () => Promise.resolve(outcome),
    }
    const user = userEvent.setup()
    const setting =
      'This console asks the assist service that COMPADR_ASSIST_URL names. It gives no cost here.'
    for (const source of [told.source, silent]) {
      // The console on a workstation names its setting.
      const local = render(cell(source, 'feat', { local: true }))
      await user.click(rowButton('feat'))
      expect(await screen.findByText(setting)).toBeTruthy()
      expect(confirmButton().getAttribute('aria-disabled')).toBeNull()
      expect(confirmButton().textContent).toBe('Suggest the record')
      local.unmount()

      // Another server names no setting.
      for (const props of [{ local: false }, {}]) {
        const other = render(cell(source, 'feat', props))
        await user.click(rowButton('feat'))
        expect(
          await screen.findByText('This server gives no cost for this call.')
        ).toBeTruthy()
        expect(screen.queryByText(/COMPADR_ASSIST_URL/)).toBeNull()
        expect(confirmButton().getAttribute('aria-disabled')).toBeNull()
        expect(confirmButton().textContent).toBe('Suggest the record')
        other.unmount()
      }
    }
  })

  it('holds the call back when the server says the credits do not cover it', async () => {
    const { source, drafted } = counting(() =>
      Promise.resolve(known({ remaining: 1, sufficient: false }))
    )
    const manage = vi.fn()
    const user = userEvent.setup()
    const { unmount } = render(
      cell(source, 'feat', { credits: { href: '/usage?report=app', manage } })
    )
    await user.click(rowButton('feat'))
    const reason = await screen.findByText(
      /The credits left do not cover this call\./
    )
    const confirm = confirmButton()
    expect(confirm.textContent).toBe('Suggest the record')
    expect(confirm.getAttribute('aria-disabled')).toBe('true')
    expect(confirm.getAttribute('aria-describedby')).toBe(reason.id)
    expect(screen.getByRole('status').textContent).toContain(
      'Estimated cost3 creditsCredits left this month1 credit'
    )
    await user.click(confirm)
    expect(drafted).toEqual([])
    // An administrator goes to the page of the credits, by a link that the
    // browser can open in a new tab.
    const link = screen.getByRole('link', { name: 'Manage the AI credits' })
    expect(link.getAttribute('href')).toBe('/usage?report=app')
    // A click with a modifier key is left to the browser.
    const modified = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      metaKey: true,
    })
    link.addEventListener('click', event => event.preventDefault(), {
      once: true,
    })
    link.dispatchEvent(modified)
    expect(manage).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeNull()
    // A plain click shows the page in place.
    await user.click(link)
    expect(manage).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
    unmount()

    render(cell(source, 'feat', { credits: 'administrator' }))
    await user.click(rowButton('feat'))
    expect(
      await screen.findByText(
        'The credits left do not cover this call. An administrator of the portal manages the AI credits.'
      )
    ).toBeTruthy()
    expect(
      screen.queryByRole('link', { name: 'Manage the AI credits' })
    ).toBeNull()
  })

  it('holds nothing back when the server does not say whether the credits cover the call', async () => {
    // The console compares no credits: 3 against 1 stays the call of the
    // server.
    const { source, drafted } = counting(() =>
      Promise.resolve(known({ remaining: 1 }))
    )
    const user = userEvent.setup()
    render(cell(source))
    await user.click(rowButton('feat'))
    await user.click(
      await screen.findByRole('button', {
        name: 'Suggest the record · 3 credits',
      })
    )
    expect(drafted).toEqual(['app--feat'])
  })

  it('starts no call on Cancel or Escape, and gives the focus back to the row', async () => {
    let tell: (answer: EstimateAnswer) => void = () => {}
    const { source, quoted, drafted } = counting(
      () =>
        new Promise(resolve => {
          tell = resolve
        })
    )
    const user = userEvent.setup()
    render(cell(source))
    const opener = rowButton('feat')
    await user.click(opener)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
    // The answer of the dialog that closed is ignored: the next opening
    // waits for its own.
    tell(known({ credits: 9 }))
    await user.click(opener)
    expect(confirmButton().getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('dialog').textContent).not.toContain('9 credits')
    expect(quoted).toEqual(['app--feat', 'app--feat'])
    // The browser closes a modal dialog on Escape, and says so.
    screen.getByRole<HTMLDialogElement>('dialog').close()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(drafted).toEqual([])
  })

  it('shows why the call cannot be made, then lets the row ask again', async () => {
    const { source, drafted, quoted } = counting(id =>
      Promise.resolve(
        id === 'app--fix'
          ? { state: 'excluded', message: 'every file stays' }
          : { state: 'waiting', message: 'the draft of feat waits for review' }
      )
    )
    const user = userEvent.setup()
    render(
      <>
        {cell(source, 'feat')}
        {cell(source, 'fix')}
      </>
    )
    await user.click(rowButton('feat'))
    const dialog = screen.getByRole('dialog')
    expect(
      await within(dialog).findByText('The draft of feat waits for review.')
    ).toBeTruthy()
    expect(
      within(dialog).queryByRole('button', { name: /^Suggest the record/ })
    ).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    // The row says why, keeps its button, and the focus goes back to it.
    expect(screen.getByText('The draft of feat waits for review.')).toBeTruthy()
    expect(document.activeElement).toBe(rowButton('feat'))

    await user.click(rowButton('fix'))
    await screen.findByText('Every file stays.')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByText('Every file stays.')).toBeTruthy()
    expect(document.activeElement).toBe(rowButton('fix'))
    expect(drafted).toEqual([])

    // The reason may be gone: the next dialog reads the answer again.
    const before = quoted.length
    await user.click(rowButton('feat'))
    await within(screen.getByRole('dialog')).findByText(
      'The draft of feat waits for review.'
    )
    expect(quoted.length).toBe(before + 1)
  })
})

describe('a row after the confirmation', () => {
  it('keeps what a person got when the page renders again with new properties', async () => {
    const answers: (() => Promise<DraftDecisionOutcome>)[] = [
      () => Promise.resolve(outcome),
      () =>
        Promise.reject(
          new AssistRefusedError(
            'the AI credits of the month are used',
            'cap',
            null
          )
        ),
    ]
    const { source } = counting(undefined, () => answers.shift()!())
    const reviews = {
      list: () =>
        Promise.resolve({
          reviews: [],
          changes: ['feat-a', 'feat-b'].map(branch => ({
            reportId: `app--${branch}`,
            baseReportId: 'app',
            branch,
            commit: branch.padEnd(40, '0'),
            pullRequest: null,
          })),
        }),
    }
    const reports: ReportSource = {
      list: () => Promise.resolve([]),
      get: () => Promise.reject(new Error('unknown')),
    }
    // An administrator of a portal: the page gets a new object at each
    // render, as the console builds it.
    const page = () => (
      <ReviewsView
        reviews={reviews}
        reports={reports}
        baseReportId="app"
        drafting={source}
        credits={{ href: '/usage?report=app', manage: () => {} }}
      />
    )
    const user = userEvent.setup()
    const { rerender } = render(page())
    await user.click(
      await screen.findByRole('button', {
        name: 'Suggest a record from the change of feat-a',
      })
    )
    await user.click(
      await screen.findByRole('button', {
        name: 'Suggest the record · 3 credits',
      })
    )
    expect(await screen.findByText(/needs no new record/)).toBeTruthy()
    await user.click(rowButton('feat-b'))
    await user.click(
      await screen.findByRole('button', {
        name: 'Suggest the record · 3 credits',
      })
    )
    expect((await screen.findByRole('alert')).textContent).toBe(
      'No suggested record: the AI credits of the month are used'
    )
    // The counter of the credits changes after a call, and the page renders.
    rerender(page())
    expect(screen.getByText(/needs no new record/)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe(
      'No suggested record: the AI credits of the month are used'
    )
  })

  it('closes the dialog and says that the call runs, in its text and in its name', async () => {
    let answer: (value: DraftDecisionOutcome) => void = () => {}
    const { source, drafted } = counting(
      undefined,
      () =>
        new Promise(resolve => {
          answer = resolve
        })
    )
    const user = userEvent.setup()
    render(cell(source))
    await user.click(rowButton('feat'))
    await user.click(
      await screen.findByRole('button', {
        name: 'Suggest the record · 3 credits',
      })
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(drafted).toEqual(['app--feat'])
    // The name of the button no longer says "Suggest a record".
    const busy = screen.getByRole('button', {
      name: 'Asking the assist service…',
    })
    expect(busy.textContent).toBe('Asking the assist service…')
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(
      screen.queryByRole('button', { name: /Suggest a record/ })
    ).toBeNull()
    // A second click starts no second call.
    await user.click(busy)
    expect(drafted).toEqual(['app--feat'])
    answer(outcome)
    expect(await screen.findByText(/needs no new record/)).toBeTruthy()
  })

  it('leaves the other rows as they were, and reads the cost again at the next opening', async () => {
    let remaining = 47
    const { source, quoted } = counting(
      () => Promise.resolve(known({ remaining })),
      () => {
        remaining -= 3
        return Promise.resolve(outcome)
      }
    )
    const user = userEvent.setup()
    const { container } = render(
      <>
        <div data-testid="feat">{cell(source, 'feat')}</div>
        <div data-testid="fix">{cell(source, 'fix')}</div>
      </>
    )
    const other = screen.getByTestId('fix')
    const before = other.innerHTML
    await user.click(rowButton('feat'))
    await user.click(
      await screen.findByRole('button', {
        name: 'Suggest the record · 3 credits',
      })
    )
    await screen.findByText(/needs no new record/)
    // The other row shows no credits left that the call made stale, and no
    // cost that loads again.
    expect(other.innerHTML).toBe(before)
    expect(container.textContent).not.toMatch(/credits left|loading the cost/)
    expect(quoted).toEqual(['app--feat'])
    // Its dialog reads the credits left as they are now.
    await user.click(rowButton('fix'))
    expect(
      await within(screen.getByRole('dialog')).findByText('44 credits')
    ).toBeTruthy()
    expect(quoted).toEqual(['app--feat', 'app--fix'])
  })

  it.each([
    [
      'past the cap',
      new AssistRefusedError(
        'this request is estimated at 3 AI credits, and 1 remains',
        'cap',
        null
      ),
    ],
    [
      'for a minute',
      new AssistRefusedError(
        'the assist service takes no new request for 40 seconds',
        'rate',
        40
      ),
    ],
    ['by a failure', new Error('the service answered 503')],
  ])(
    'shows the message of a call refused %s, and offers the call again with a new cost',
    async (_, error) => {
      const answers = [known(), known({ remaining: 1, sufficient: false })]
      const { source, quoted, drafted } = counting(
        () => Promise.resolve(answers.shift()!),
        () => Promise.reject(error)
      )
      const user = userEvent.setup()
      render(cell(source))
      await user.click(rowButton('feat'))
      await user.click(
        await screen.findByRole('button', {
          name: 'Suggest the record · 3 credits',
        })
      )
      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toBe(`No suggested record: ${error.message}`)
      // The button is back, without the cost of the call that failed.
      const again = rowButton('feat')
      expect(again.textContent).not.toMatch(/credit/)
      await user.click(again)
      // The dialog shows what the server says now, not the cost read before.
      expect(
        await screen.findByText(/The credits left do not cover this call/)
      ).toBeTruthy()
      expect(
        screen.queryByRole('button', { name: 'Suggest the record · 3 credits' })
      ).toBeNull()
      expect(quoted).toEqual(['app--feat', 'app--feat'])
      expect(drafted).toEqual(['app--feat'])
    }
  )

  it('follows what the server keeps until a person asks, then keeps what the person got', async () => {
    const { source } = counting(undefined, () =>
      Promise.reject(new Error('the service answered 503'))
    )
    const user = userEvent.setup()
    const kept = (state: KeptDraft) => cell(source, 'feat', { kept: state })
    const { rerender } = render(kept(none('app--feat')))
    expect(rowButton('feat')).toBeTruthy()
    // The list of the page changes: the row follows it.
    rerender(kept({ reportId: 'app--feat', state: 'kept', outcome }))
    expect(screen.getByText(/needs no new record/)).toBeTruthy()
    rerender(kept({ reportId: 'app--feat', state: 'excluded' }))
    expect(screen.getByText(/Every file of the change stays/)).toBeTruthy()
    rerender(kept(none('app--feat')))
    // The person asks: the answer stays, whatever the list says next.
    await user.click(rowButton('feat'))
    await user.click(
      await screen.findByRole('button', {
        name: 'Suggest the record · 3 credits',
      })
    )
    expect((await screen.findByRole('alert')).textContent).toBe(
      'No suggested record: the service answered 503'
    )
    rerender(kept({ reportId: 'app--feat', state: 'excluded' }))
    expect(screen.getByRole('alert').textContent).toBe(
      'No suggested record: the service answered 503'
    )
  })
})
