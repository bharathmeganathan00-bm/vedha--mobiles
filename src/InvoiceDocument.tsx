import { useEffect, useState } from 'react'
import { Download, Printer } from 'lucide-react'
import { billHeader, originalLogo, paperLayout } from './branding'
import { errorText, shopLogo } from './api'
import { formatCoverageDate, formatDate, money, paperSizes, rupees, type Invoice, type Paper } from './domain'
import { Button, ErrorLine, Field } from './ui'

const description = (item: Invoice['sales_invoice_items'][number]) => {
  const s = item.snapshot
  return [
    [s.brand, s.model, s.ram, s.storage, s.colour].filter(Boolean).join(' · '),
    s.variant && 'Variant ' + s.variant,
    s.hsn && 'HSN/SAC ' + s.hsn,
    s.imei1 && 'IMEI 1 ' + s.imei1,
    s.imei2 && 'IMEI 2 ' + s.imei2,
    s.serial && 'Serial ' + s.serial,
    s.repair_number && 'Repair ' + s.repair_number,
    s.issue && 'Issue ' + s.issue,
    s.work_notes,
    s.warranty_start && s.warranty_end ? 'Warranty ' + formatCoverageDate(s.warranty_start) + ' to ' + formatCoverageDate(s.warranty_end)
      : s.warranty_days > 0 && 'Warranty ' + s.warranty_days + ' days',
  ].filter((value): value is string => typeof value === 'string' && value.length > 0)
}

function balanceRows(invoice: Invoice) {
  const returned = invoice.sales_returns?.reduce((sum, entry) => sum + entry.amount, 0) ?? 0
  const refunded = invoice.sales_returns?.reduce((sum, entry) => sum + entry.refunded, 0) ?? 0
  const half = Math.floor(invoice.tax / 2)
  const taxes: [string, number][] = invoice.mode === 'none' ? [] : invoice.interstate
    ? [['IGST', invoice.tax]] : [['CGST', half], ['SGST', invoice.tax - half]]
  const grand = invoice.total - returned
  const netPaid = invoice.paid - refunded
  return [
    ['Taxable subtotal', invoice.subtotal] as const,
    ...taxes,
    ['Total', invoice.total] as const,
    ...(returned ? [['Returns', -returned] as const, ['Net total', grand] as const] : []),
    ['Net paid', netPaid] as const,
    ['Balance', invoice.status === 'cancelled' ? 0 : grand - netPaid] as const,
  ]
}

function shopDetails(invoice: Invoice) {
  const shop = invoice.shop_snapshot
  return [shop.name, shop.address, shop.phone, shop.gstin && 'GSTIN ' + shop.gstin].filter(Boolean)
}

export function InvoiceArtwork({ invoice, paper, logo }: { invoice: Invoice; paper: Paper; logo: string }) {
  const layout = paperLayout[paper]
  const thermal = paper.endsWith('mm')
  const shop = invoice.shop_snapshot
  const showDetails = thermal || !shop.print_artwork
  return <article className={'invoice-paper ' + (thermal ? 'invoice-thermal' : '')} style={{
    width: layout.width + 'mm', padding: layout.margin + 'mm', minHeight: thermal ? undefined : layout.height + 'mm',
  }}>
    {shop.print_artwork
      ? <img className="bill-artwork" src={billHeader(shop, paper)} alt="Original Vedha Mobile Service bill header" />
      : <img className="document-logo" src={logo} alt="Vedha Mobiles" />}
    {showDetails && <div className="print-shop-details">{shopDetails(invoice).map((value, index) => <div key={index}>{value}</div>)}</div>}
    <h2>{invoice.status === 'cancelled' ? 'CANCELLED · ' : ''}{invoice.mode === 'none' ? 'SALE RECEIPT' : 'TAX INVOICE'}</h2>
    {invoice.billing_type === 'warranty' && <p className="invoice-coverage">Warranty bill</p>}
    <div className="invoice-meta">
      <div><strong>Invoice</strong> {invoice.number}</div><div>{formatDate(invoice.issued_at)}</div>
      <div><strong>Customer</strong> {invoice.customer.name || 'Walk-in'}</div>
      {invoice.customer.phone && <div>{invoice.customer.phone}</div>}
      {invoice.customer.address && <div>{invoice.customer.address}</div>}
      {invoice.customer.gstin && <div>GSTIN {invoice.customer.gstin}</div>}
      <div>{invoice.interstate ? 'Interstate supply' : 'Place of supply ' + shop.state}</div>
    </div>
    <table className="invoice-table">
      <thead><tr><th>Item</th><th>Qty</th>{!thermal && <><th>Rate</th><th>Discount</th><th>Tax</th></>}<th>Amount</th></tr></thead>
      <tbody>{invoice.sales_invoice_items.map(item => <tr key={item.id}>
        <td><strong>{item.snapshot.name}</strong>{description(item).map(value => <small key={value}>{value}</small>)}</td>
        <td>{item.qty}</td>{!thermal && <><td>{rupees(item.rate)}</td><td>{rupees(item.discount)}</td><td>{rupees(item.tax)}</td></>}
        <td>{rupees(item.total)}</td>
      </tr>)}</tbody>
    </table>
    <dl className="invoice-totals">{balanceRows(invoice).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}</dl>
    {!!invoice.payments.length && <p className="payment-summary">{[...new Set(invoice.payments.map(payment => payment.method))].join(' · ')}</p>}
    {shop.footer && <footer>{shop.footer}</footer>}
  </article>
}

async function getImage(src: string) {
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}

async function downloadInvoice(invoice: Invoice, paper: Paper, logo: string) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const { width, height, margin } = paperLayout[paper]
  const thermal = paper.endsWith('mm')
  const invoiceShop = invoice.shop_snapshot
  const pdf = new jsPDF({ unit: 'mm', format: [width, height] })
  const fontSize = thermal ? 7 : 10
  pdf.setFontSize(fontSize)
  const source = await getImage(invoiceShop.print_artwork ? billHeader(invoiceShop, paper) : logo)
  const headerWidth = invoiceShop.print_artwork ? width - margin * 2 : 16
  const headerHeight = source.naturalHeight * headerWidth / source.naturalWidth
  pdf.addImage(source, invoiceShop.print_artwork ? margin : (width - headerWidth) / 2, margin, headerWidth, headerHeight)
  let y = margin + headerHeight + 5
  const write = (value: string) => {
    const lines = pdf.splitTextToSize(value, width - margin * 2) as string[]
    const advance = thermal ? 3.5 : 4.8
    for (const line of lines) {
      if (y > height - margin) { pdf.addPage(); y = margin + 4 }
      pdf.text(line, margin, y)
      y += advance
    }
  }
  if (thermal || !invoiceShop.print_artwork) shopDetails(invoice).forEach(write)
  write((invoice.status === 'cancelled' ? 'CANCELLED - ' : '') + (invoice.mode === 'none' ? 'SALE RECEIPT' : 'TAX INVOICE'))
  if (invoice.billing_type === 'warranty') write('Warranty bill')
  write(invoice.number + ' | ' + formatDate(invoice.issued_at))
  write('Customer ' + (invoice.customer.name || 'Walk-in'))
  for (const detail of [invoice.customer.phone, invoice.customer.address, invoice.customer.gstin && 'GSTIN ' + invoice.customer.gstin]) {
    if (detail) write(detail)
  }
  write(invoice.interstate ? 'Interstate supply' : 'Place of supply ' + invoiceShop.state)
  autoTable(pdf, {
    startY: y, margin, styles: { fontSize, cellPadding: thermal ? 0.7 : 1.5, overflow: 'linebreak' },
    headStyles: { fillColor: [30, 41, 59] },
    head: [thermal ? ['Item', 'Qty', 'Amount'] : ['Item', 'Qty', 'Rate', 'Discount', 'Tax', 'Amount']],
    body: invoice.sales_invoice_items.map(item => [
      [item.snapshot.name, ...description(item)].join('\n'), item.qty,
      ...(thermal ? [] : [rupees(item.rate), rupees(item.discount), rupees(item.tax)]), rupees(item.total),
    ]),
  })
  y = (pdf as typeof pdf & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5
  balanceRows(invoice).forEach(([label, value]) => write(label + '  INR ' + rupees(value)))
  if (invoice.payments.length) write([...new Set(invoice.payments.map(payment => payment.method))].join(' / '))
  if (invoiceShop.footer) write(invoiceShop.footer)
  pdf.save('Vedha-' + invoice.number + '.pdf')
}

export default function InvoiceDocument({ invoice }: { invoice: Invoice }) {
  const [paper, setPaper] = useState(invoice.paper)
  const [logo, setLogo] = useState(originalLogo)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    shopLogo(invoice.shop_snapshot).then(src => { if (src && current) setLogo(src) }).catch(() => {})
    return () => { current = false }
  }, [invoice.shop_snapshot])
  const layout = paperLayout[paper]
  const thermal = paper.endsWith('mm')

  async function action(pdf: boolean) {
    setBusy(true)
    setError('')
    try {
      if (pdf) await downloadInvoice(invoice, paper, logo)
      else {
        await getImage(invoice.shop_snapshot.print_artwork ? billHeader(invoice.shop_snapshot, paper) : logo)
        window.print()
      }
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  return <>
    <style media="print">{'@page { size: ' + layout.width + 'mm ' + layout.height + 'mm; margin: ' + layout.margin + 'mm; }'}</style>
    <div className="print-controls row">
      <Field label="Paper size"><select value={paper} onChange={event => setPaper(event.target.value as Paper)}>
        {paperSizes.map(size => <option key={size}>{size}</option>)}
      </select></Field>
      <Button className="quiet" disabled={busy} onClick={() => void action(true)}><Download size={16} /> Download PDF</Button>
      <Button className="primary" disabled={busy} onClick={() => void action(false)}><Printer size={16} /> Print bill</Button>
    </div>
    <ErrorLine text={error} />
    <div className={'print-workspace ' + (thermal ? 'thermal-workspace' : '')}><InvoiceArtwork invoice={invoice} paper={paper} logo={logo} /></div>
  </>
}

