// The table that the lists of the console share: sorting, a search, a filter
// per column, pages, a selection of rows, and the width and visibility of the
// columns. TanStack Table computes the rows; this file draws them.
import { useId, useMemo, useState, type ReactNode } from 'react'
import {
  columnFilteringFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_equalsString,
  filterFn_includesString,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  tableFeatures,
  useTable,
  type RowData,
  type RowSelectionState,
} from '@tanstack/react-table'
import { Button } from './Button.tsx'
import './ui.css'

/** The value of a cell, as the table sorts, filters and searches it. */
export type CellValue = string | number | null | undefined

export interface DataColumn<Row> {
  id: string
  header: string
  value: (row: Row) => CellValue
  /** The content of the cell; its value by default. */
  cell?: (row: Row) => ReactNode
  /** True by default. */
  sortable?: boolean
  /** Offers a menu of the values of the column, to show one of them only. */
  filter?: boolean
  /** Whether the person can hide the column. True by default. */
  hideable?: boolean
  /** Hidden until the person shows it. */
  hidden?: boolean
  /** The width of the column, in pixels. */
  width?: number
  align?: 'start' | 'end'
}

export interface DataTableProps<Row> {
  /** The name of the table, for assistive technologies. */
  label: string
  /** The rows, kept stable between renders, as from state or a memo. */
  rows: readonly Row[]
  /** The columns, kept stable between renders, as from module scope or a memo. */
  columns: readonly DataColumn<Row>[]
  /** A stable identifier of each row, kept by the selection. */
  rowId: (row: Row) => string
  /** The label of the search field; no search without it. */
  search?: string
  /**
   * The text of the search, when the caller keeps it, such as a view that
   * finds it again when a person comes back. The table keeps it otherwise.
   */
  query?: string
  onQuery?: (query: string) => void
  /** Rows per page. Without it, the table shows every row. */
  pageSize?: number
  initialSort?: { id: string; desc?: boolean }
  /** The value that each filtered column shows first, by column. */
  initialFilters?: Readonly<Record<string, string>>
  /** Lets the person select rows; the actions receive their identifiers. */
  selectionActions?: (ids: string[], clear: () => void) => ReactNode
  /** The name of a row for its checkbox; its identifier by default. */
  rowLabel?: (row: Row) => string
  /** Which rows the person can select; every row by default. */
  canSelect?: (row: Row) => boolean
  /** The row whose detail the page shows, marked as current. */
  current?: string
  /**
   * On a narrow screen, shows each row as a block, its cells one under the
   * other, so that the table never scrolls sideways.
   */
  stack?: boolean
  /** What the table shows without any row. */
  empty?: ReactNode
  /** What the toolbar shows first, such as filters as chips. */
  before?: ReactNode
  /** A note under the table, which can give the number of rows shown. */
  foot?: ReactNode | ((shown: number) => ReactNode)
}

const features = tableFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  rowSortingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  columnVisibilityFeature,
  columnSizingFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  filterFns: {
    includesString: filterFn_includesString,
    equalsString: filterFn_equalsString,
  },
  sortFns: { alphanumeric: sortFn_alphanumeric },
})

// Every value is searched and sorted as text, numbers included.
function text(value: CellValue): string {
  return value === null || value === undefined ? '' : String(value)
}

function sortKey(value: CellValue): string | number {
  return typeof value === 'number' ? value : text(value)
}

/** Builds the table definition of the columns. */
function definitions<Row extends RowData>(columns: readonly DataColumn<Row>[]) {
  const helper = createColumnHelper<typeof features, Row>()
  return helper.columns(
    columns.map(column =>
      helper.accessor(row => sortKey(column.value(row)), {
        id: column.id,
        header: column.header,
        cell: info => column.cell?.(info.row.original) ?? text(info.getValue()),
        enableSorting: column.sortable ?? true,
        enableHiding: column.hideable ?? true,
        enableColumnFilter: column.filter ?? false,
        filterFn: 'equalsString',
        sortFn: 'alphanumeric',
        sortDescFirst: false,
        ...(column.width === undefined ? {} : { size: column.width }),
      })
    )
  )
}

export function DataTable<Row extends RowData>({
  label,
  rows,
  columns,
  rowId,
  search,
  query,
  onQuery,
  pageSize,
  initialSort,
  initialFilters,
  selectionActions,
  canSelect,
  rowLabel,
  current,
  stack = false,
  empty,
  before,
  foot,
}: DataTableProps<Row>) {
  const searchId = useId()
  // A stacked table shows its rows as blocks. Some screen readers then stop
  // announcing a row and its cells, so the stacked table names their roles.
  const role = (name: string) => (stack ? name : undefined)
  // A new list of columns rebuilds the table: callers keep it stable.
  const definition = useMemo(() => definitions(columns), [columns])
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const table = useTable({
    features,
    columns: definition,
    data: rows,
    getRowId: row => rowId(row),
    globalFilterFn: 'includesString',
    getColumnCanGlobalFilter: () => true,
    enableRowSelection:
      selectionActions === undefined
        ? false
        : canSelect === undefined
          ? true
          : row => canSelect(row.original),
    // A sorted column goes from ascending to descending and back.
    enableSortingRemoval: false,
    state: {
      rowSelection,
      ...(query === undefined ? {} : { globalFilter: query }),
      // Without a page size, one page holds every row, however many come.
      ...(pageSize === undefined
        ? { pagination: { pageIndex: 0, pageSize: Math.max(rows.length, 1) } }
        : {}),
    },
    onRowSelectionChange: setRowSelection,
    ...(onQuery === undefined
      ? {}
      : {
          onGlobalFilterChange: (updater: unknown) => {
            const next =
              typeof updater === 'function'
                ? (updater as (old: unknown) => unknown)(query)
                : updater
            onQuery(typeof next === 'string' ? next : '')
          },
        }),
    initialState: {
      sorting: initialSort
        ? [{ id: initialSort.id, desc: !!initialSort.desc }]
        : [],
      columnFilters: Object.entries(initialFilters ?? {}).map(
        ([id, value]) => ({ id, value })
      ),
      pagination: { pageIndex: 0, pageSize: pageSize ?? 1 },
      columnVisibility: Object.fromEntries(
        columns.filter(c => c.hidden).map(c => [c.id, false])
      ),
    },
  })
  const align = new Map(columns.map(c => [c.id, c.align ?? 'start']))
  // The selection counts the rows that the table shows: a row hidden by a
  // filter, gone from the rows or no longer selectable is not given to the
  // actions.
  const selected = table
    .getFilteredRowModel()
    .rows.filter(row => rowSelection[row.id] && row.getCanSelect())
    .map(row => row.id)
  const shown = table.getFilteredRowModel().rows.length
  const page = table.state.pagination
  const first = shown === 0 ? 0 : page.pageIndex * page.pageSize + 1
  const last = Math.min(shown, (page.pageIndex + 1) * page.pageSize)
  const filterable = table.getAllLeafColumns().filter(c => c.getCanFilter())
  const hideable = table.getAllLeafColumns().filter(c => c.getCanHide())
  const someHidden = hideable.some(c => !c.getIsVisible())

  return (
    <div className="ui-table">
      <div className="ui-table-toolbar">
        {before}
        {search !== undefined && (
          <>
            <label className="visually-hidden" htmlFor={searchId}>
              {search}
            </label>
            <input
              id={searchId}
              className="ui-table-search"
              type="search"
              placeholder={search}
              value={String(table.state.globalFilter ?? '')}
              onChange={event => table.setGlobalFilter(event.target.value)}
            />
          </>
        )}
        {filterable.map(column => (
          <ColumnFilter
            key={column.id}
            label={String(column.columnDef.header)}
            values={[
              ...new Set(
                rows.map(row => text(columnOf(columns, column.id).value(row)))
              ),
            ].sort()}
            value={filterText(column.getFilterValue())}
            onChange={value => column.setFilterValue(value || undefined)}
          />
        ))}
        {/* A table of one row needs no menu, unless a column is hidden:
            the menu is the only way to show it again. */}
        {hideable.length > 0 && (rows.length > 1 || someHidden) && (
          <details className="ui-table-columns">
            <summary>Columns</summary>
            <fieldset>
              <legend className="visually-hidden">Shown columns</legend>
              {hideable.map(column => (
                <label key={column.id}>
                  <input
                    type="checkbox"
                    aria-label={`Show the column ${String(column.columnDef.header)}`}
                    checked={column.getIsVisible()}
                    onChange={event =>
                      column.toggleVisibility(event.target.checked)
                    }
                  />
                  {String(column.columnDef.header)}
                </label>
              ))}
            </fieldset>
          </details>
        )}
        {selectionActions !== undefined && selected.length > 0 && (
          <div className="ui-table-selection" role="status">
            <span>{selected.length} selected</span>
            {selectionActions(selected, () => setRowSelection({}))}
          </div>
        )}
      </div>
      <div className="table-wrap">
        <table
          className={stack ? 'ui-table-grid ui-table-stack' : 'ui-table-grid'}
          aria-label={label}
          role={role('table')}
        >
          <thead role={role('rowgroup')}>
            {table.getHeaderGroups().map(group => (
              <tr key={group.id} role={role('row')}>
                {selectionActions !== undefined && (
                  <th
                    className="ui-table-check"
                    scope="col"
                    role={role('columnheader')}
                  >
                    <input
                      type="checkbox"
                      aria-label="Select every row"
                      checked={table.getIsAllRowsSelected()}
                      ref={input => {
                        if (input)
                          input.indeterminate = table.getIsSomeRowsSelected()
                      }}
                      onChange={table.getToggleAllRowsSelectedHandler()}
                    />
                  </th>
                )}
                {group.headers.map(header => {
                  const sorted = header.column.getIsSorted()
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      role={role('columnheader')}
                      style={{ width: header.column.getSize() }}
                      className={`ui-table-${align.get(header.column.id)}`}
                      aria-sort={
                        sorted === 'asc'
                          ? 'ascending'
                          : sorted === 'desc'
                            ? 'descending'
                            : undefined
                      }
                    >
                      {header.column.getCanSort() ? (
                        <button
                          type="button"
                          className="ui-table-sort"
                          onClick={header.column.getToggleSortingHandler()}
                        >
                          <table.FlexRender header={header} />
                          <span aria-hidden="true">
                            {sorted === 'asc'
                              ? '↑'
                              : sorted === 'desc'
                                ? '↓'
                                : ''}
                          </span>
                        </button>
                      ) : (
                        <table.FlexRender header={header} />
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody role={role('rowgroup')}>
            {table.getRowModel().rows.map(row => (
              <tr
                key={row.id}
                role={role('row')}
                aria-current={row.id === current ? 'true' : undefined}
                aria-selected={
                  selectionActions === undefined
                    ? undefined
                    : row.getIsSelected()
                }
              >
                {selectionActions !== undefined && (
                  <td className="ui-table-check" role={role('cell')}>
                    {row.getCanSelect() && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${rowLabel?.(row.original) ?? row.id}`}
                        checked={row.getIsSelected()}
                        onChange={row.getToggleSelectedHandler()}
                      />
                    )}
                  </td>
                )}
                {row.getVisibleCells().map((cell, index) => (
                  <td
                    key={cell.id}
                    className={`ui-table-${align.get(cell.column.id)}`}
                    role={role('cell')}
                    // A stacked row names each cell but the first, which
                    // reads as the title of the row.
                    data-label={
                      stack && index > 0
                        ? String(cell.column.columnDef.header)
                        : undefined
                    }
                  >
                    <table.FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {shown === 0 && (
          <div className="ui-table-empty">{empty ?? 'No row matches.'}</div>
        )}
      </div>
      {pageSize !== undefined && shown > pageSize && (
        <nav className="ui-table-pages" aria-label={`Pages of ${label}`}>
          <span>
            {first}–{last} of {shown}
          </span>
          <Button
            size="small"
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
          >
            Previous
          </Button>
          <Button
            size="small"
            disabled={!table.getCanNextPage()}
            onClick={() => table.nextPage()}
          >
            Next
          </Button>
        </nav>
      )}
      {foot !== undefined && (
        <div className="ui-table-foot">
          {typeof foot === 'function' ? foot(shown) : foot}
        </div>
      )}
    </div>
  )
}

function columnOf<Row>(
  columns: readonly DataColumn<Row>[],
  id: string
): DataColumn<Row> {
  return columns.find(column => column.id === id)!
}

function ColumnFilter({
  label,
  values,
  value,
  onChange,
}: {
  label: string
  values: string[]
  value: string
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <>
      <label className="visually-hidden" htmlFor={id}>
        Filter by {label.toLowerCase()}
      </label>
      <select
        id={id}
        className="select ui-table-filter"
        value={value}
        onChange={event => onChange(event.target.value)}
      >
        <option value="">Any {label.toLowerCase()}</option>
        {values.map(option => (
          <option key={option} value={option}>
            {option === '' ? 'None' : option}
          </option>
        ))}
      </select>
    </>
  )
}

function filterText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
