import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import {
  ActionBanner,
  Button,
  Card,
  DecisionStatus,
  EmptyState,
  LocalCommand,
  LocalCommandsContext,
  PageHeader,
  StatusPill,
  Tallies,
} from './index.ts'

describe('Button', () => {
  it('is a button that does not submit a form, with its cost after the label', () => {
    const onClick = vi.fn()
    render(
      <Button variant="primary" cost="≤ 3 credits" onClick={onClick}>
        Ask
      </Button>
    )
    const button = screen.getByRole('button', { name: 'Ask ≤ 3 credits' })
    expect(button.getAttribute('type')).toBe('button')
    expect(button.className).toBe('ui-button ui-button-primary')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('takes the small size and the classes of the caller', () => {
    render(
      <Button size="small" className="extra">
        Close
      </Button>
    )
    expect(screen.getByRole('button', { name: 'Close' }).className).toBe(
      'ui-button ui-button-secondary ui-button-small extra'
    )
  })
})

describe('StatusPill and DecisionStatus', () => {
  it('color a state by its tone, and a status by its name', () => {
    render(
      <>
        <StatusPill tone="broken">Broken</StatusPill>
        <DecisionStatus status="Proposed" />
        <DecisionStatus status="Draft" />
      </>
    )
    expect(screen.getByText('Broken').className).toBe('ui-pill ui-pill-broken')
    expect(screen.getByText('Proposed').className).toBe(
      'ui-status ui-status-proposed'
    )
    expect(screen.getByText('Draft').className).toBe(
      'ui-status ui-status-other'
    )
  })
})

describe('PageHeader', () => {
  it('gives the page its title, its facts and its actions', () => {
    render(
      <PageHeader
        title="Decisions"
        meta={<span>12 records</span>}
        actions={<Button>Export</Button>}
      />
    )
    expect(
      screen.getByRole('heading', { level: 1, name: 'Decisions' })
    ).toBeTruthy()
    expect(screen.getByText('12 records')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy()
  })
})

describe('Card', () => {
  it('names its region after its title', () => {
    render(
      <Card title="Code links" description="3 links" flush>
        <p>Rows</p>
      </Card>
    )
    const region = screen.getByRole('region', { name: 'Code links' })
    expect(region.textContent).toContain('3 links')
    expect(screen.getByText('Rows').parentElement?.className).toBe(
      'ui-card-body ui-card-flush'
    )
  })
})

describe('ActionBanner', () => {
  it('shows the next action with its tone, its note and its buttons', () => {
    render(
      <ActionBanner
        tone="broken"
        kicker="Next step"
        title="Repair 2 links"
        fine="Each repair adds a commit to the draft."
        actions={<Button variant="primary">Repair</Button>}
      >
        <p>Two links point to symbols that no longer exist.</p>
      </ActionBanner>
    )
    const banner = screen.getByRole('region', { name: 'Repair 2 links' })
    expect(banner.className).toBe('ui-banner ui-banner-broken')
    expect(banner.textContent).toContain('Next step')
    expect(banner.textContent).toContain('Each repair adds a commit')
    expect(screen.getByRole('button', { name: 'Repair' })).toBeTruthy()
  })
})

describe('EmptyState', () => {
  it('says why the page is empty and gives the next step', () => {
    render(
      <EmptyState title="No decision" action={<Button>Create one</Button>}>
        <p>The folder holds no record.</p>
      </EmptyState>
    )
    expect(screen.getByText('No decision')).toBeTruthy()
    expect(screen.getByText('The folder holds no record.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create one' })).toBeTruthy()
  })
})

describe('LocalCommand', () => {
  it('shows its command and what introduces it, by default', () => {
    const { container } = render(
      <LocalCommand kind="anchor" command="compadr anchor a.ts">
        <p>Run</p>
      </LocalCommand>
    )
    expect(screen.getByText('Run')).toBeTruthy()
    expect(container.querySelector('pre.code-block')?.textContent).toBe(
      'compadr anchor a.ts'
    )
  })

  it('shows nothing when the server leaves out its kind', () => {
    const { container } = render(
      <LocalCommandsContext.Provider value={new Set(['anchor'])}>
        <LocalCommand kind="draft" command="compadr draft discard r d">
          <p>Run</p>
        </LocalCommand>
      </LocalCommandsContext.Provider>
    )
    expect(container.innerHTML).toBe('')
  })
})

describe('Tallies', () => {
  it('press the card whose rows the list shows, and report a new one', () => {
    const chosen: string[] = []
    render(
      <Tallies
        label="Show"
        tallies={[
          { id: 'all', label: 'All', value: 3, detail: 'In 2 features' },
          { id: 'open', label: 'Open', value: 1 },
        ]}
        value="all"
        onChange={id => chosen.push(id)}
      />
    )
    const group = within(screen.getByRole('group', { name: 'Show' }))
    const all = group.getByRole('button', { name: 'All 3 In 2 features' })
    expect(all.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(group.getByRole('button', { name: 'Open 1' }))
    expect(chosen).toEqual(['open'])
  })
})
