import { isValidElement, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp, Download } from 'lucide-react'
import { exportRows } from './export'
import { Button, Empty, ErrorLine } from './ui'
import { useLanguage } from './locale'

export type Column<T> = {
  label: string
  render: (row: T) => ReactNode
  sort?: (row: T) => string | number
  export?: boolean
  exportValue?: (row: T) => string | number
}

function textValue(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textValue).join(' ')
  if (!isValidElement(node)) return ''
  const props = node.props as { children?: ReactNode; value?: unknown }
  if (typeof props.value === 'string' || typeof props.value === 'number') return String(props.value)
  return textValue(props.children)
}

function sortable<T>(column: Column<T>) {
  return !!column.sort || !['manage','open','actions','claims'].includes(column.label.toLowerCase())
}

function isExportable<T>(column: Column<T>) {
  return column.export ?? !['manage','open','actions','claims','barcode label'].includes(column.label.toLowerCase())
}

export function sortValue<T>(column: Column<T>, row: T) {
  if (column.sort) return column.sort(row)
  const rendered = column.render(row)
  return typeof rendered === 'number' ? rendered : textValue(rendered)
}

export function tableExportData<T>(rows: T[], columns: Column<T>[], t: (text: string) => string) {
  const selected = columns.filter(isExportable)
  return {
    columns: selected.map(column => t(column.label)),
    rows: rows.map(row => selected.map(column => {
      if (column.exportValue) return column.exportValue(row)
      const rendered = column.render(row)
      return typeof rendered === 'number' ? rendered : textValue(rendered)
    })),
  }
}

export function sortRows<T>(rows: T[], value: (row: T) => string | number, direction = 1) {
  return [...rows].sort((left, right) => {
    const a = value(left), b = value(right)
    return direction * (typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }))
  })
}

export function DataTable<T extends { id: string }>({ rows, columns, empty = 'No records found', pageSize = 15, exportable = true }: {
  rows: T[]; columns: Column<T>[]; empty?: string; pageSize?: number; exportable?: boolean
}) {
  const { t } = useLanguage()
  const [index, setIndex] = useState(0)
  const [order, setOrder] = useState({ column: -1, direction: 1 })
  const [exportError, setExportError] = useState('')
  if (!rows.length) return <div className="panel"><Empty title={empty} /></div>
  const activeColumn = columns[order.column]
  const sorted = activeColumn ? sortRows(rows, row => sortValue(activeColumn, row), order.direction) : rows
  const page = Math.min(index,Math.ceil(rows.length / pageSize) - 1)
  async function download(kind: 'csv' | 'xlsx') {
    setExportError('')
    try {
      const data = tableExportData(rows, columns, t)
      const name = 'Vedha ' + columns.filter(isExportable).slice(0, 2).map(column => column.label).join(' ')
      await exportRows(kind, name, data.columns, data.rows)
    } catch (issue) {
      setExportError(issue instanceof Error ? issue.message : String(issue))
    }
  }
  return <div className="panel table-panel">
    <div className="table-scroll"><table className="data-table"><thead><tr>{columns.map((column, i) => <th key={column.label}
      aria-sort={order.column === i ? (order.direction === 1 ? 'ascending' : 'descending') : undefined}>
      {sortable(column) ? <button type="button" onClick={() => { setOrder({ column: i, direction: order.column === i ? -order.direction : 1 }); setIndex(0) }}>
        {t(column.label)}{order.column === i ? order.direction === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : <ArrowDownUp size={12} />}
      </button> : t(column.label)}
    </th>)}</tr></thead>
      <tbody>{sorted.slice(page * pageSize,(page + 1) * pageSize).map(row => <tr key={row.id}>{columns.map(column => <td key={column.label}>{column.render(row)}</td>)}</tr>)}</tbody>
    </table></div>
    {exportError && <ErrorLine text={exportError} />}
    <div className="table-footer"><small>{page * pageSize + 1}–{Math.min((page + 1) * pageSize, rows.length)} of {rows.length}</small>
      {exportable && <>
        <small>{t('Exports include all rows matching the page’s current filters.')}</small>
        <div className="row table-export-actions">
          <Button className="quiet" onClick={() => void download('csv')}><Download size={14} /> Export CSV</Button>
          <Button className="quiet" onClick={() => void download('xlsx')}><Download size={14} /> Export Excel</Button>
        </div>
      </>}
      <div className="row">
      <small>{t('Page')} {page + 1}</small>
      <Button className="quiet" disabled={page === 0} onClick={() => setIndex(page - 1)}>Previous</Button>
      <Button className="quiet" disabled={(page + 1) * pageSize >= rows.length} onClick={() => setIndex(page + 1)}>Next</Button>
    </div></div>
  </div>
}

