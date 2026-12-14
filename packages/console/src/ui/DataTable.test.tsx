import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { Button } from './Button.tsx'
import { DataTable, menuOffset, type DataColumn } from './DataTable.tsx'

interface Decision {
  number: number
  title: string
  status: string
}

const ROWS: Decision[] = [
  { number: 2, title: 'Use Postgres', status: 'Accepted' },
  { number: 10, title: 'Cache the reports', status: 'Proposed' },
  { number: 1, title: 'Record decisions', status: 'Accepted' },
]

const COLUMNS: DataColumn<Decision>[] = [
  { id: 'number', header: 'Number', value: d => d.number, align: 'end' },
  { id: 'title', header: 'Title', value: d => d.title, hideable: false },
  { id: 'status', header: 'Status', value: d => d.status, filter: true },
]

function titles(): string[] {
  const table = screen.getByRole('table', { name: 'Decisions' })
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map(row => within(row).getAllByRole('cell').at(-2)?.textContent ?? '')
}

describe('DataTable', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('sorts by a column, numbers as numbers, and says the order', () => {
    render(
      <DataTable
        label="Decisions"
        rows={ROWS}
        columns={COLUMNS}
        rowId={d => String(d.number)}
        initialSort={{ id: 'number' }}
      />
    )
    expect(titles()).toEqual([
      'Record decisions',
      'Use Postgres',
      'Cache the reports',
    ])
    const header = screen.getByRole('columnheader', { name: /Number/ })
    expect(header.getAttribute('aria-sort')).toBe('ascending')
    fireEvent.click(within(header).getByRole('button'))
    expect(header.getAttribute('aria-sort')).toBe('descending')
    expect(titles()[0]).toBe('Cache the reports')
  })

  it('searches every column and filters one column by its values', () => {
    render(
      <DataTable
        label="Decisions"
        rows={ROWS}
        columns={COLUMNS}
        rowId={d => String(d.number)}
        search="Search the decisions"
      />
    )
    fireEvent.change(screen.getByLabelText('Search the decisions'), {
      target: { value: 'postgres' },
    })
    expect(titles()).toEqual(['Use Postgres'])
    fireEvent.change(screen.getByLabelText('Search the decisions'), {
      target: { value: '' },
    })
    fireEvent.change(screen.getByLabelText('Filter by status'), {
      target: { value: 'Proposed' },
    })
    expect(titles()).toEqual(['Cache the reports'])
  })

  it('shows its empty message when no row matches', () => {
    render(
      <DataTable
        label="Decisions"
        rows={ROWS}
        columns={COLUMNS}
        rowId={d => String(d.number)}
        search="Search"
        empty="No decision matches the search."
      />
    )
    fireEvent.change(screen.getByLabelText('Search'), {
      target: { value: 'nothing like it' },
    })
    expect(screen.getByText('No decision matches the search.')).toBeTruthy()
  })

  it('splits the rows into pages', () => {
    render(
      <DataTable
        label="Decisions"
        rows={ROWS}
        columns={COLUMNS}
        rowId={d => String(d.number)}
        pageSize={2}
        initialSort={{ id: 'number' }}
      />
    )
    const pages = screen.getByRole('navigation', { name: 'Pages of Decisions' })
    expect(pages.textContent).toContain('1–2 of 3')
    fireEvent.click(within(pages).getByRole('button', { name: 'Next' }))
    expect(titles()).toEqual(['Cache the reports'])
    expect(pages.textContent).toContain('3–3 of 3')
  })

  it('shows every row on one page without a page size, as rows arrive', () => {
    const table = (rows: Decision[]) => (
      <DataTable
        label="Decisions"
        rows={rows}
        columns={COLUMNS}
        rowId={d => String(d.number)}
        initialSort={{ id: 'number' }}
      />
    )
    const { rerender } = render(table([]))
    rerender(table(ROWS))
    expect(titles()).toEqual([
      'Record decisions',
      'Use Postgres',
      'Cache the reports',
    ])
  })

  it('gives its actions the selected rows that it shows, and no other', () => {
    const acted: string[][] = []
    const table = (rows: Decision[]) => (
      <DataTable
        label="Decisions"
        rows={rows}
        columns={COLUMNS}
        rowId={d => String(d.number)}
        selectionActions={ids => (
          <Button onClick={() => acted.push(ids)}>Mark as checked</Button>
        )}
      />
    )
    const { rerender } = render(table(ROWS))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select 2' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select 10' }))
    // A filter hides the proposed decision: it leaves the selection.
    fireEvent.change(screen.getByLabelText('Filter by status'), {
      target: { value: 'Accepted' },
    })
    expect(screen.getByRole('status').textContent).toContain('1 selected')
    fireEvent.click(screen.getByRole('button', { name: 'Mark as checked' }))
    expect(acted).toEqual([['2']])
    // A row gone from the rows leaves it too.
    rerender(table(ROWS.filter(d => d.number !== 2)))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('opens on its initial filters, and selects only the rows it allows', () => {
    render(
      <DataTable
        label="Decisions"
        rows={ROWS}
        columns={COLUMNS}
        rowId={d => String(d.number)}
        initialFilters={{ status: 'Accepted' }}
        rowLabel={d => d.title}
        canSelect={d => d.number !== 1}
        selectionActions={() => <Button>Mark as checked</Button>}
      />
    )
    expect(
      screen.getByRole<HTMLSelectElement>('combobox', {
        name: 'Filter by status',
      }).value
    ).toBe('Accepted')
    expect(titles()).toEqual(['Use Postgres', 'Record decisions'])
    // A row that cannot be selected has no checkbox; the others are named
    // after their label.
    expect(
      screen
        .getAllByRole('checkbox', { name: /^Select (?!every)/ })
        .map(box => box.getAttribute('aria-label'))
    ).toEqual(['Select Use Postgres'])
  })

  it('hides a column that the person unticks, but not a fixed one', () => {
    render(
      <DataTable
        label="Decisions"
        rows={ROWS}
        columns={COLUMNS}
        rowId={d => String(d.number)}
      />
    )
    expect(
      screen.queryByRole('checkbox', { name: 'Show the column Title' })
    ).toBeNull()
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Show the column Status' })
    )
    expect(screen.queryByRole('columnheader', { name: /Status/ })).toBeNull()
  })

  it('keeps the menu of the columns inside the toolbar', () => {
    // Under a button at the left of a wide toolbar, the menu has room.
    expect(menuOffset({ left: 40 }, 180, { left: 40, right: 1235 })).toBe(0)
    // Under a button at the right edge, it moves left by what would pass.
    expect(menuOffset({ left: 1160 }, 180, { left: 195, right: 1235 })).toBe(
      -105
    )
    // On a narrow screen, the button sits in the middle of a line.
    expect(menuOffset({ left: 197 }, 180, { left: 17, right: 358 })).toBe(-19)
    // A menu wider than the toolbar starts at the left edge of the toolbar.
    expect(menuOffset({ left: 197 }, 400, { left: 17, right: 358 })).toBe(-180)
  })

  it('places the menu of the columns when it opens, and when the window changes', () => {
    // jsdom lays nothing out: the test gives the place of the button, the
    // edges of the toolbar and the width of the menu.
    const edges = { toolbar: { left: 195, right: 1235 }, button: 1160 }
    const rect = (left: number, right: number) =>
      ({ left, right, top: 0, bottom: 0, width: right - left }) as DOMRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        return this.tagName === 'DETAILS'
          ? rect(edges.button, edges.button + 75)
          : rect(edges.toolbar.left, edges.toolbar.right)
      }
    )
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(180)
    render(
      <DataTable
        label="Decisions"
        rows={ROWS}
        columns={COLUMNS}
        rowId={d => String(d.number)}
      />
    )
    const button = screen.getByText('Columns')
    const menu = button.closest('details')!
    const list = menu.querySelector('fieldset')!
    expect(menu.open).toBe(false)
    fireEvent.click(button)
    expect(menu.open).toBe(true)
    expect(list.style.left).toBe('-105px')
    // The window narrows: the toolbar wraps, and the button moves.
    edges.toolbar = { left: 17, right: 358 }
    edges.button = 17
    fireEvent(window, new Event('resize'))
    expect(list.style.left).toBe('0px')
    fireEvent.click(button)
    expect(menu.open).toBe(false)
  })

  it('offers no menu of the columns for a table of one row', () => {
    render(
      <DataTable
        label="Decisions"
        rows={ROWS.slice(0, 1)}
        columns={COLUMNS}
        rowId={d => String(d.number)}
      />
    )
    expect(screen.queryByText('Columns')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('keeps the menu of a table of one row whose column starts hidden', () => {
    render(
      <DataTable
        label="Decisions"
        rows={ROWS.slice(0, 1)}
        columns={COLUMNS.map(column =>
          column.id === 'status' ? { ...column, hidden: true } : column
        )}
        rowId={d => String(d.number)}
      />
    )
    expect(screen.getByText('Columns')).toBeTruthy()
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Show the column Status' })
    )
    expect(screen.getByRole('columnheader', { name: /Status/ })).toBeTruthy()
  })

  it('keeps the menu once a person hides a column, when one row is left', () => {
    const table = (rows: Decision[]) => (
      <DataTable
        label="Decisions"
        rows={rows}
        columns={COLUMNS}
        rowId={d => String(d.number)}
      />
    )
    const { rerender } = render(table(ROWS))
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Show the column Status' })
    )
    rerender(table(ROWS.slice(0, 1)))
    expect(screen.getByText('Columns')).toBeTruthy()
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Show the column Status' })
    )
    expect(screen.getByRole('columnheader', { name: /Status/ })).toBeTruthy()
    // Every column shown again, the table of one row needs no menu.
    expect(screen.queryByText('Columns')).toBeNull()
  })

  it('gives the selected rows to its actions, then clears them', () => {
    const acted: string[][] = []
    render(
      <DataTable
        label="Decisions"
        rows={ROWS}
        columns={COLUMNS}
        rowId={d => String(d.number)}
        selectionActions={(ids, clear) => (
          <Button
            onClick={() => {
              acted.push(ids)
              clear()
            }}
          >
            Mark as checked
          </Button>
        )}
      />
    )
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select 2' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select 10' }))
    expect(screen.getByRole('status').textContent).toContain('2 selected')
    fireEvent.click(screen.getByRole('button', { name: 'Mark as checked' }))
    expect(acted).toEqual([['2', '10']])
    expect(screen.queryByRole('button', { name: 'Mark as checked' })).toBeNull()
  })

  it('names the roles and the cells of a stacked row, and marks the current row', () => {
    render(
      <DataTable
        label="Decisions"
        rows={ROWS}
        columns={COLUMNS}
        rowId={d => String(d.number)}
        current="10"
        stack
      />
    )
    const table = screen.getByRole('table', { name: 'Decisions' })
    expect(table.className).toBe('ui-table-grid ui-table-stack')
    // The roles stay explicit, since a stacked row is shown as a block.
    expect(table.getAttribute('role')).toBe('table')
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map(header => header.getAttribute('role'))
    ).toEqual(['columnheader', 'columnheader', 'columnheader'])
    const rows = within(table).getAllByRole('row').slice(1)
    expect(
      within(rows[1]!)
        .getAllByRole('cell')
        .map(cell => cell.getAttribute('data-label'))
    ).toEqual([null, 'Title', 'Status'])
    expect(rows.every(row => row.getAttribute('role') === 'row')).toBe(true)
    expect(rows.map(row => row.getAttribute('aria-current'))).toEqual([
      null,
      'true',
      null,
    ])
  })
})
