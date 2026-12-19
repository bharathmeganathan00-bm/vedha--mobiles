import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { sortRows, sortValue, tableExportData } from '../src/Table'

describe('table sorting', () => {
  it('sorts values naturally in either direction without mutating the source', () => {
    const rows = [{ name: 'Phone 10' },{ name: 'Phone 2' }]
    expect(sortRows(rows,row => row.name).map(row => row.name)).toEqual(['Phone 2','Phone 10'])
    expect(sortRows(rows,row => row.name,-1).map(row => row.name)).toEqual(['Phone 10','Phone 2'])
    expect(rows.map(row => row.name)).toEqual(['Phone 10','Phone 2'])
  })

  it('sorts numeric values numerically', () => {
    expect(sortRows([{ count: 10 },{ count: 2 }],row => row.count).map(row => row.count)).toEqual([2,10])
  })

  it('uses rendered text when a column has no custom sort value', () => {
    const column = { label: 'Customer', render: (row: { name: string }) => createElement('span',null,row.name) }
    expect(sortValue(column,{ name: 'Asha' })).toBe('Asha')
  })

  it('exports all supplied filtered rows and omits action columns', () => {
    const rows = [{ name: 'Phone 2', count: 2 }, { name: 'Phone 10', count: 10 }]
    const columns = [
      { label: 'Product', render: (row: typeof rows[number]) => createElement('strong',null,row.name) },
      { label: 'Count', render: (row: typeof rows[number]) => row.count },
      { label: 'Manage', render: () => 'Edit' },
    ]

    expect(tableExportData(rows, columns, value => value)).toEqual({
      columns: ['Product', 'Count'],
      rows: [['Phone 2', 2], ['Phone 10', 10]],
    })
  })
})
