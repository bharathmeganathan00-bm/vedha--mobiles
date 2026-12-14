import { useState, type ReactNode } from 'react'
import { ArrowDownUp } from 'lucide-react'
import { Button, Empty } from './ui'

export type Column<T> = { label: string; render: (row: T) => ReactNode; sort?: (row: T) => string | number }

export function DataTable<T extends { id: string }>({ rows, columns, empty = 'No records found', pageSize = 15 }: {
  rows: T[]; columns: Column<T>[]; empty?: string; pageSize?: number
}) {
  const [index, setIndex] = useState(0)
  const [order, setOrder] = useState({ column: -1, direction: 1 })
  if (!rows.length) return <div className="panel"><Empty title={empty} /></div>
  const sort = columns[order.column]?.sort
  const sorted = sort ? [...rows].sort((left, right) => {
    const a = sort(left), b = sort(right)
    return order.direction * (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)))
  }) : rows
  const page = Math.min(index,Math.ceil(rows.length / pageSize) - 1)
  return <div className="panel table-panel">
    <div className="table-scroll"><table className="data-table"><thead><tr>{columns.map((column, i) => <th key={column.label}>
      {column.sort ? <button onClick={() => { setOrder({ column: i, direction: order.column === i ? -order.direction : 1 }); setIndex(0) }}>{column.label}<ArrowDownUp size={12} /></button> : column.label}
    </th>)}</tr></thead>
      <tbody>{sorted.slice(page * pageSize,(page + 1) * pageSize).map(row => <tr key={row.id}>{columns.map(column => <td key={column.label}>{column.render(row)}</td>)}</tr>)}</tbody>
    </table></div>
    <div className="table-footer"><small>{page * pageSize + 1}–{Math.min((page + 1) * pageSize, rows.length)} of {rows.length}</small><div className="row">
      <Button className="quiet" disabled={page === 0} onClick={() => setIndex(page - 1)}>Previous</Button>
      <Button className="quiet" disabled={(page + 1) * pageSize >= rows.length} onClick={() => setIndex(page + 1)}>Next</Button>
    </div></div>
  </div>
}

