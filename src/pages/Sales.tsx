import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Search, ShoppingCart } from 'lucide-react'
import { allRows, invoiceFields } from '../api'
import { formatDate, money, taxChoices, type Invoice } from '../domain'
import { Button, ErrorLine, Field, Loading, PageHeading, Status } from '../ui'
import { useWorkspace } from '../workspace'
import { DataTable } from '../Table'
import { Localized, useLanguage } from '../locale'

export default function Sales() {
  const { t } = useLanguage()
  const { shop } = useWorkspace()
  const [search, setSearch] = useState('')
  const [mode, setMode] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [method, setMethod] = useState('')
  const list = useQuery({ queryKey: ['invoices',shop.id], queryFn: () => allRows<Invoice>('sales_invoices',shop.id,invoiceFields,'issued_at') })
  const rows = [...(list.data ?? [])].reverse().filter(invoice => {
    const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(invoice.issued_at))
    return (!start || key >= start) && (!end || key <= end) && (!mode || mode === invoice.mode)
      && (!method || invoice.payments.some(entry => entry.method === method))
      && [invoice.number,invoice.customer.name, invoice.customer.phone,
        ...invoice.sales_invoice_items.filter(item => !item.superseded)
          .flatMap(item => [item.snapshot.name,item.snapshot.model,item.snapshot.variant,item.snapshot.imei1,item.snapshot.imei2,item.snapshot.serial]),
      ].join(' ').toLowerCase().includes(search.toLowerCase().trim())
  })

  return <Localized><>
    <PageHeading title="Sales & Invoices" description="Find past bills, collect balances and print invoices again." actions={<Link to="/" className="button primary"><ShoppingCart size={17} /> Billing counter</Link>} />
    <div className="panel row filter-bar">
      <Field label="Search invoices"><div className="input-icon"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Invoice, customer, product or IMEI" /></div></Field>
      <Field label="From"><input type="date" value={start} onChange={event => setStart(event.target.value)} /></Field>
      <Field label="To"><input type="date" value={end} onChange={event => setEnd(event.target.value)} /></Field>
      <Field label="Tax mode"><select value={mode} onChange={event => setMode(event.target.value)}><option value="">All tax modes</option>{taxChoices.map(choice => <option value={choice.mode} key={choice.mode}>{choice.description}</option>)}</select></Field>
      <Field label="Payment"><select value={method} onChange={event => setMethod(event.target.value)}><option value="">All methods</option>{['Cash','UPI','Card','Bank transfer'].map(option => <option key={option}>{option}</option>)}</select></Field>
      <Button className="quiet" onClick={() => { setSearch(''); setStart(''); setEnd(''); setMode(''); setMethod('') }}>Clear</Button>
    </div>
    <ErrorLine text={list.error?.message} />
    {list.isLoading ? <Loading /> : <DataTable rows={rows} empty="No invoices match these filters" columns={[
      { label: 'Invoice', render: invoice => <><Link to={'/sales/' + invoice.id} className="text-link">{invoice.number}</Link>
        {invoice.billing_type === 'warranty' && <small>Warranty bill</small>}</>, sort: invoice => invoice.number },
      { label: 'Date', render: invoice => formatDate(invoice.issued_at), sort: invoice => invoice.issued_at },
      { label: 'Customer', render: invoice => invoice.customer.name || t('Walk-in'), sort: invoice => invoice.customer.name || '' },
      { label: 'Total', render: invoice => money(invoice.total), sort: invoice => invoice.total },
      { label: 'Balance', render: invoice => money(invoice.total - invoice.paid - (invoice.sales_returns ?? []).reduce((sum, line) => sum + line.amount - line.refunded,0)) },
      { label: 'Status', render: invoice => <Status value={invoice.status} /> },
      { label: 'Open', render: invoice => <Link className="button quiet icon-button" aria-label={'Open ' + invoice.number} to={'/sales/' + invoice.id}><ArrowUpRight size={16} /></Link> },
    ]} />}
  </></Localized>
}

