import { useEffect, useState } from 'react'
import { Download, Printer } from 'lucide-react'
import { billHeader, originalLogo, paperLayout } from './branding'
import { errorText, shopLogo } from './api'
import { formatCoverageDate, formatDate, money, paperSizes, rupees, type Invoice, type Paper } from './domain'
import { Button, ErrorLine, Field } from './ui'
import { useLanguage } from './locale'

const description = (item: Invoice['sales_invoice_items'][number], t: (text: string) => string) => {
  const s = item.snapshot
  return [
    [s.brand, s.model, s.ram, s.storage, s.colour].filter(Boolean).join(' · '),
    s.spare_category && t('Spare category') + ' ' + s.spare_category,
    s.compatible_models?.length && t('Compatible with') + ' ' + s.compatible_models.join(', '),
    s.details,
    s.variant && t('Variant') + ' ' + s.variant,
    s.hsn && t('HSN/SAC') + ' ' + s.hsn,
    s.imei1 && t('IMEI 1') + ' ' + s.imei1,
    s.imei2 && t('IMEI 2') + ' ' + s.imei2,
    s.serial && t('Serial') + ' ' + s.serial,
    s.repair_number && t('Repair') + ' ' + s.repair_number,
    s.issue && t('Issue') + ' ' + s.issue,
    s.work_notes,
    s.warranty_start && s.warranty_end ? t('Warranty') + ' ' + formatCoverageDate(s.warranty_start) + ' ' + t('to') + ' ' + formatCoverageDate(s.warranty_end)
      : s.warranty_days > 0 && t('Warranty') + ' ' + s.warranty_days + ' ' + t('days'),
  ].filter((value): value is string => typeof value === 'string' && value.length > 0)
}

function balanceRows(invoice: Invoice, t: (text: string) => string) {
  const returned = invoice.sales_returns?.reduce((sum, entry) => sum + entry.amount, 0) ?? 0
  const refunded = invoice.sales_returns?.reduce((sum, entry) => sum + entry.refunded, 0) ?? 0
  const half = Math.floor(invoice.tax / 2)
  const taxes: [string, number][] = invoice.mode === 'none' ? [] : invoice.interstate
    ? [['IGST', invoice.tax]] : [['CGST', half], ['SGST', invoice.tax - half]]
  const grand = invoice.total - returned
  const netPaid = invoice.paid - refunded
  return [
    [t('Taxable subtotal'), invoice.subtotal] as const,
    ...taxes,
    [t('Total'), invoice.total] as const,
    ...(returned ? [[t('Returns'), -returned] as const, [t('Net total'), grand] as const] : []),
    [t('Net paid'), netPaid] as const,
    [t('Balance'), invoice.status === 'cancelled' ? 0 : grand - netPaid] as const,
  ]
}

function shopDetails(invoice: Invoice, t: (text: string) => string) {
  const shop = invoice.shop_snapshot
  return [
    shop.name, shop.address, shop.phone,
    ...(invoice.mode !== 'none' && shop.gstin ? [t('GSTIN') + ' ' + shop.gstin] : []),
  ].filter(Boolean)
}

const gstinMask: Record<Paper, { left: number; top: number; width: number; height: number }> = {
  '58mm': { left: 0.34, top: 0.84, width: 0.32, height: 0.14 },
  '80mm': { left: 0.34, top: 0.84, width: 0.32, height: 0.14 },
  A5: { left: 0.34, top: 0.80, width: 0.32, height: 0.16 },
  A4: { left: 0.34, top: 0.80, width: 0.32, height: 0.16 },
}

export function InvoiceArtwork({ invoice, paper, logo }: { invoice: Invoice; paper: Paper; logo: string }) {
  const { t } = useLanguage()
  const layout = paperLayout[paper]
  const thermal = paper.endsWith('mm')
  const shop = invoice.shop_snapshot
  const showArtwork = shop.print_artwork
  const showDetails = thermal || !showArtwork
  const mask = gstinMask[paper]
  return <article className={'invoice-paper ' + (thermal ? 'invoice-thermal' : '')} style={{
    boxSizing: 'border-box', width: layout.width + 'mm', padding: layout.margin + 'mm', minHeight: thermal ? undefined : layout.height + 'mm',
  }}>
    {showArtwork
      ? <div className="bill-artwork-wrap">
        <img className="bill-artwork" src={billHeader(shop, paper)} alt={t('Original Vedha Mobile Service bill header')} />
        {invoice.mode === 'none' && <span aria-hidden="true" className="bill-artwork-gstin-mask" style={{
          left: mask.left * 100 + '%', top: mask.top * 100 + '%', width: mask.width * 100 + '%', height: mask.height * 100 + '%',
        }} />}
      </div>
      : <img className="document-logo" src={logo} alt="Vedha Mobiles" />}
    {showDetails && <div className="print-shop-details">{shopDetails(invoice, t).map((value, index) => <div key={index}>{value}</div>)}</div>}
    <h2>{invoice.status === 'cancelled' ? t('CANCELLED · ') : ''}{t(invoice.mode === 'none' ? 'SALE RECEIPT' : 'TAX INVOICE')}</h2>
    {invoice.billing_type === 'warranty' && <p className="invoice-coverage">{t('Warranty bill')}</p>}
    <div className="invoice-meta">
      <div><strong>{t('Invoice')}</strong> {invoice.number}</div><div>{formatDate(invoice.issued_at)}</div>
      <div><strong>{t('Customer')}</strong> {invoice.customer.name || t('Walk-in')}</div>
      {invoice.customer.phone && <div>{invoice.customer.phone}</div>}
      {invoice.customer.address && <div>{invoice.customer.address}</div>}
      {invoice.mode !== 'none' && invoice.customer.gstin && <div>{t('GSTIN')} {invoice.customer.gstin}</div>}
      <div>{invoice.interstate ? t('Interstate supply') : t('Place of supply') + ' ' + shop.state}</div>
    </div>
    <table className="invoice-table">
      <thead><tr><th>{t('Item')}</th><th>{t('Qty')}</th>{!thermal && <><th>{t('Rate')}</th>{invoice.mode !== 'none' && <><th>{t('Discount')}</th><th>{t('Tax')}</th></>}</>}<th>{t('Amount')}</th></tr></thead>
      <tbody>{invoice.sales_invoice_items.filter(item => !item.superseded).map(item => <tr key={item.id}>
        <td><strong>{item.snapshot.name}</strong>{description(item, t).map(value => <small key={value}>{value}</small>)}</td>
        <td>{item.qty}</td>{!thermal && <><td>{rupees(item.rate)}</td>{invoice.mode !== 'none' && <><td>{rupees(item.discount)}</td><td>{rupees(item.tax)}</td></>}</>}
        <td>{rupees(item.total)}</td>
      </tr>)}</tbody>
    </table>
    <dl className="invoice-totals">{balanceRows(invoice, t).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}</dl>
    {!!invoice.payments.length && <p className="payment-summary">{[...new Set(invoice.payments.map(payment => t(payment.method)))].join(' · ')}</p>}
    {shop.footer && <footer>{shop.footer}</footer>}
  </article>
}

async function getImage(src: string) {
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}

async function downloadInvoice(invoice: Invoice, paper: Paper, logo: string, t: (text: string) => string) {
  const [{ jsPDF, GState }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const { width, height, margin } = paperLayout[paper]
  const thermal = paper.endsWith('mm')
  const invoiceShop = invoice.shop_snapshot
  const showArtwork = invoiceShop.print_artwork
  const pdf = new jsPDF({ unit: 'mm', format: [width, height] })
  const fontSize = thermal ? 7 : 10
  pdf.setFontSize(fontSize)
  const watermark = await getImage(originalLogo)
  const watermarkSize = thermal ? 28 : Math.min(width, height) * 0.58
  pdf.saveGraphicsState()
  pdf.setGState(new GState({ opacity: 0.08 }))
  pdf.addImage(
    watermark,
    'PNG',
    (width - watermarkSize) / 2,
    (height - watermarkSize) / 2,
    watermarkSize,
    watermarkSize,
  )
  pdf.restoreGraphicsState()
  const source = await getImage(showArtwork ? billHeader(invoiceShop, paper) : logo)
  const headerWidth = showArtwork ? width - margin * 2 : 16
  const headerHeight = source.naturalHeight * headerWidth / source.naturalWidth
  pdf.addImage(source, showArtwork ? margin : (width - headerWidth) / 2, margin, headerWidth, headerHeight)
  if (showArtwork && invoice.mode === 'none') {
    const mask = gstinMask[paper]
    pdf.setFillColor(255, 255, 255)
    pdf.rect(
      margin + headerWidth * mask.left, margin + headerHeight * mask.top,
      headerWidth * mask.width, headerHeight * mask.height, 'F',
    )
  }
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
  if (thermal || !showArtwork) shopDetails(invoice, t).forEach(write)
  write((invoice.status === 'cancelled' ? t('CANCELLED - ') : '') + t(invoice.mode === 'none' ? 'SALE RECEIPT' : 'TAX INVOICE'))
  if (invoice.billing_type === 'warranty') write(t('Warranty bill'))
  write(invoice.number + ' | ' + formatDate(invoice.issued_at))
  write(t('Customer') + ' ' + (invoice.customer.name || t('Walk-in')))
  for (const detail of [
    invoice.customer.phone, invoice.customer.address,
    ...(invoice.mode !== 'none' && invoice.customer.gstin ? [t('GSTIN') + ' ' + invoice.customer.gstin] : []),
  ]) {
    if (detail) write(detail)
  }
  write(invoice.interstate ? t('Interstate supply') : t('Place of supply') + ' ' + invoiceShop.state)
  autoTable(pdf, {
    startY: y, margin, styles: { fontSize, cellPadding: thermal ? 0.7 : 1.5, overflow: 'linebreak' },
    headStyles: { fillColor: [30, 41, 59] },
    head: [thermal
      ? [t('Item'), t('Qty'), t('Amount')]
      : invoice.mode === 'none'
        ? [t('Item'), t('Qty'), t('Rate'), t('Amount')]
        : [t('Item'), t('Qty'), t('Rate'), t('Discount'), t('Tax'), t('Amount')]],
    body: invoice.sales_invoice_items.filter(item => !item.superseded).map(item => [
      [item.snapshot.name, ...description(item, t)].join('\n'), item.qty,
      ...(thermal ? [] : [rupees(item.rate), ...(invoice.mode === 'none' ? [] : [rupees(item.discount), rupees(item.tax)])]), rupees(item.total),
    ]),
  })
  y = (pdf as typeof pdf & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5
  balanceRows(invoice, t).forEach(([label, value]) => write(label + '  INR ' + rupees(value)))
  if (invoice.payments.length) write([...new Set(invoice.payments.map(payment => t(payment.method)))].join(' / '))
  if (invoiceShop.footer) write(invoiceShop.footer)
  pdf.save('Vedha-' + invoice.number + '.pdf')
}

export default function InvoiceDocument({ invoice }: { invoice: Invoice }) {
  const { language, t } = useLanguage()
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
  const printStyles = [
    '@page { size: ' + layout.width + 'mm ' + layout.height + 'mm; margin: 0; }',
    '.invoice-paper { box-sizing: border-box !important; width: ' + layout.width + 'mm !important; max-width: none !important; min-height: ' +
      layout.height + 'mm !important; padding: ' + layout.margin + 'mm !important; }',
  ].join(' ')

  async function action(pdf: boolean) {
    setBusy(true)
    setError('')
    try {
      if (pdf && language === 'hi') {
        await getImage(invoice.shop_snapshot.print_artwork ? billHeader(invoice.shop_snapshot, paper) : logo)
        window.print()
      } else if (pdf) await downloadInvoice(invoice, paper, logo, t)
      else {
        await getImage(invoice.shop_snapshot.print_artwork ? billHeader(invoice.shop_snapshot, paper) : logo)
        window.print()
      }
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  return <>
    <style media="print">{printStyles}</style>
    <div className="print-controls row">
      <Field label="Paper size"><select value={paper} onChange={event => setPaper(event.target.value as Paper)}>
        {paperSizes.map(size => <option key={size}>{size}</option>)}
      </select></Field>
      <Button className="quiet" disabled={busy} onClick={() => void action(true)}><Download size={16} /> {language === 'hi' ? 'Save Hindi PDF' : 'Download PDF'}</Button>
      <Button className="primary" disabled={busy} onClick={() => void action(false)}><Printer size={16} /> Print bill</Button>
    </div>
    <ErrorLine text={error} />
    <div className={'print-workspace ' + (thermal ? 'thermal-workspace' : '')}><InvoiceArtwork invoice={invoice} paper={paper} logo={logo} /></div>
  </>
}

