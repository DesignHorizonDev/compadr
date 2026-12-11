import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { AssistButton, AssistSpark, Button, Dialog } from './index.ts'

afterEach(cleanup)

// jsdom has no modal dialog: these two methods do what a browser does to
// the `open` attribute, and tell the page when the dialog closes.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    if (!this.hasAttribute('open')) return
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

function Submitting({
  busy,
  onSubmit,
}: {
  busy: boolean
  onSubmit: () => void
}) {
  return (
    <form
      onSubmit={event => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <AssistButton type="submit" busy={busy}>
        Send
      </AssistButton>
    </form>
  )
}

describe('AssistButton', () => {
  it('submits its form, and submits nothing while a request runs', () => {
    const onSubmit = vi.fn()
    const { rerender } = render(<Submitting busy={false} onSubmit={onSubmit} />)
    // A browser turns Enter on the button into this click.
    screen.getByRole('button', { name: 'Send' }).click()
    expect(onSubmit).toHaveBeenCalledOnce()
    rerender(<Submitting busy onSubmit={onSubmit} />)
    screen.getByRole('button', { name: 'Send' }).click()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('submits nothing when the caller marks it as not available', () => {
    const onSubmit = vi.fn()
    render(
      <form
        onSubmit={event => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <AssistButton type="submit" aria-disabled="true">
          Send
        </AssistButton>
      </form>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('is a button with an icon that a screen reader skips', () => {
    const onClick = vi.fn()
    render(<AssistButton onClick={onClick}>Suggest a record</AssistButton>)
    const button = screen.getByRole('button', { name: 'Suggest a record' })
    expect(button.getAttribute('type')).toBe('button')
    expect(button.className).toBe('ui-assist ui-assist-outline')
    expect(
      button.querySelector('svg.ui-assist-spark')?.getAttribute('aria-hidden')
    ).toBe('true')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('takes the solid emphasis, the small size and the classes of the caller', () => {
    render(
      <AssistButton emphasis="solid" size="small" className="extra">
        Confirm
      </AssistButton>
    )
    expect(screen.getByRole('button', { name: 'Confirm' }).className).toBe(
      'ui-assist ui-assist-solid ui-assist-small extra'
    )
  })

  it('stays reachable and takes no click while a request runs', () => {
    const onClick = vi.fn()
    render(
      <AssistButton busy onClick={onClick}>
        Asking the assist service…
      </AssistButton>
    )
    const button = screen.getByRole('button', {
      name: 'Asking the assist service…',
    })
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.querySelector('.ui-assist-spinner')).toBeTruthy()
    expect(button.querySelector('.ui-assist-spark')).toBeNull()
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('takes no click when the caller marks it as not available', () => {
    const onClick = vi.fn()
    render(
      <AssistButton aria-disabled="true" onClick={onClick}>
        Confirm
      </AssistButton>
    )
    const button = screen.getByRole('button', { name: 'Confirm' })
    expect(button.getAttribute('aria-busy')).toBeNull()
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })
})

function Confirming({ onConfirm }: { onConfirm?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        kicker={
          <>
            <AssistSpark />
            Assist service
          </>
        }
        title="Suggest a record"
        description="The change leaves the machine."
        actions={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <AssistButton
              emphasis="solid"
              onClick={() => {
                setOpen(false)
                onConfirm?.()
              }}
            >
              Confirm
            </AssistButton>
          </>
        }
      >
        <p>3 credits</p>
      </Dialog>
    </>
  )
}

describe('Dialog', () => {
  it('shows nothing until it opens', () => {
    render(<Confirming />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('3 credits')).toBeNull()
  })

  it('opens as a modal dialog named by its title, with the focus on the title', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    render(<Confirming />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(showModal).toHaveBeenCalledOnce()
    const dialog = screen.getByRole('dialog', { name: 'Suggest a record' })
    expect(
      document.getElementById(dialog.getAttribute('aria-describedby')!)
        ?.textContent
    ).toBe('The change leaves the machine.')
    expect(
      screen.getByText('Assist service').querySelector('svg.ui-assist-spark')
    ).toBeTruthy()
    expect(screen.getByText('3 credits')).toBeTruthy()
    const title = screen.getByRole('heading', {
      level: 2,
      name: 'Suggest a record',
    })
    expect(document.activeElement).toBe(title)
    showModal.mockRestore()
  })

  it('closes on a button of the caller, and gives the focus back', () => {
    render(<Confirming />)
    const opener = screen.getByRole('button', { name: 'Open' })
    opener.focus()
    fireEvent.click(opener)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('tells the caller when the browser closes it, as on Escape', () => {
    const onClose = vi.fn()
    render(
      <Dialog
        open
        onClose={onClose}
        title="Confirm"
        actions={<Button>No</Button>}
      />
    )
    fireEvent(screen.getByRole('dialog'), new Event('close'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('closes on a click outside it, not on a click inside it', () => {
    const onClose = vi.fn()
    render(
      <Dialog
        open
        onClose={onClose}
        title="Confirm"
        actions={<Button>No</Button>}
      >
        <p>Inside</p>
      </Dialog>
    )
    fireEvent.mouseDown(screen.getByText('Inside'))
    fireEvent.click(screen.getByText('Inside'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(screen.getByRole('dialog'))
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('stays open when a press starts inside it and ends outside it', () => {
    const onClose = vi.fn()
    render(
      <Dialog
        open
        onClose={onClose}
        title="Confirm"
        actions={<Button>No</Button>}
      >
        <p>Inside</p>
      </Dialog>
    )
    // The browser gives the click to the dialog, the common ancestor.
    fireEvent.mouseDown(screen.getByText('Inside'))
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    // A click with no press on the backdrop closes nothing either.
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('confirms once, and does not tell the caller that it closed', () => {
    const onConfirm = vi.fn()
    render(<Confirming onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('has no description to read when the caller gives none', () => {
    render(
      <Dialog
        open
        onClose={() => {}}
        title="Confirm"
        actions={<Button>No</Button>}
      />
    )
    expect(screen.getByRole('dialog').hasAttribute('aria-describedby')).toBe(
      false
    )
  })
})
