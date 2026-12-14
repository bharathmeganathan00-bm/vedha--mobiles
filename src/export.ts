function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const element = document.createElement('a')
  element.href = url
  element.download = filename
  element.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const cellText = (value: unknown) => String(value ?? '')
const safeText = (value: unknown) => typeof value === 'number' ? value : /^[\s]*[=+\-@]/.test(cellText(value)) ? "'" + cellText(value) : cellText(value)

export async function exportRows(kind: 'csv' | 'xlsx' | 'pdf', name: string, columns: string[], rows: unknown[][]) {
  if (kind === 'csv') {
    const csv = [columns, ...rows].map(row => row.map(cell => '"' + String(safeText(cell)).replaceAll('"', '""') + '"').join(',')).join('\r\n')
    download(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }), name + '.csv')
  } else if (kind === 'xlsx') {
    const { default: Excel } = await import('exceljs')
    const workbook = new Excel.Workbook()
    const sheet = workbook.addWorksheet(name.slice(0,31))
    sheet.addRows([columns, ...rows.map(row => row.map(safeText))])
    sheet.getRow(1).font = { bold: true }
    download(new Blob([await workbook.xlsx.writeBuffer() as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name + '.xlsx')
  } else {
    const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
    const pdf = new jsPDF()
    pdf.setFontSize(14)
    pdf.text(name, 14, 15)
    autoTable(pdf, { startY: 22, head: [columns], body: rows.map(row => row.map(cellText)) })
    pdf.save(name + '.pdf')
  }
}

