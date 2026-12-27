import { useRef, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CreditCard, History, RotateCcw, SquarePen } from 'lucide-react'
import { db, errorText, invoiceFields, result, rpc } from '../api'
import { browserId, can, formatDate, invoiceIssueFields, invoiceIssueTime, paise, paymentMethods, rupees, shopDate, type Invoice } from '../domain'
import { Button, Empty, ErrorLine, Field, Loading, Modal, PageHeading } from '../ui'
import InvoiceDocument from '../InvoiceDocument'
import { useWorkspace } from '../workspace'
import { Localized, NoTranslate, useLanguage } from '../locale'

export default function InvoicePage() {
  const { t } = useLanguage()
  const { id } = useParams()
  const { shop, staff } = useWorkspace()
  const query = useQueryClient()
  const [operation, setOperation] = useState<'return' | 'collect' | 'edit' | 'history' | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef('')
  const manageSales = can(staff.role,'sales')
  const data = useQuery({ queryKey: ['invoice',shop.id,id,staff.user_id,manageSales], queryFn: async () => {
    const invoice = db().from('sales_invoices').select(invoiceFields).eq('shop_id',shop.id).eq('id',id!)
    return result<Invoice | null>(await (manageSales ? invoice : invoice.eq('created_by',staff.user_id)).maybeSingle())
  } })
  const revisions = useQuery({
    queryKey: ['revisions',shop.id,id], enabled: manageSales && operation === 'history',
    queryFn: async () => result<{ id: string; reason: string; created_at: string; previous: Invoice; current: Invoice }[]>(
      await db().from('invoice_revisions').select('id,reason,created_at,previous,current').eq('shop_id',shop.id).eq('invoice_id',id!).order('created_at',{ ascending: false })),
  })
  if (data.isLoading) return <Loading />
  const back = <Link to={manageSales ? '/sales' : '/'} className="back-link print-hide"><ArrowLeft size={16} />{manageSales ? 'Sales & Invoices' : 'Billing Counter'}</Link>
  if (!data.data) return <Localized>{<>{back}<ErrorLine text={data.error?.message || 'Invoice unavailable.'} /></>}</Localized>
  const invoice = data.data
  const outstanding = invoice.total - invoice.paid - (invoice.sales_returns ?? []).reduce((sum, line) => sum + line.amount - line.refunded,0)
  const available = invoice.sales_invoice_items.filter(item => item.returned_qty < item.qty)
  const change = can(staff.role,'revise') && invoice.status === 'confirmed'
  const changeIssueTime = can(staff.role,'settings')
  const issue = invoiceIssueFields(invoice.issued_at)
  function open(next: typeof operation) { request.current = browserId(); setError(''); setOperation(next) }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const field = (key: string) => String(fields.get(key) ?? '')
    const context = { p_shop: shop.id, p_invoice: invoice.id }
    setError('')
    setBusy(true)
    try {
      if (operation === 'collect') {
        await rpc('collect_payment', { ...context, p_method: field('method'), p_amount: paise(field('amount')), p_request: request.current })
      } else if (operation === 'return') {
        await rpc('return_sale_item', {
          ...context, p_line: field('line'), p_qty: Number(field('qty')), p_reason: field('reason'), p_restock: fields.has('restock'),
          p_method: field('method'), p_request: request.current,
        })
      } else if (operation === 'edit') {
        const issuedAt = changeIssueTime ? invoiceIssueTime(invoice.issued_at, field('issue_date'), field('issue_time')) : invoice.issued_at
        await rpc('revise_invoice_details', {
          ...context, p_issued: issuedAt,
          p_customer: { ...invoice.customer, name: field('name'), phone: field('phone'), address: field('address'), gstin: field('gstin') },
          p_reason: field('reason'),
        })
      }
      setOperation(null)
      await query.invalidateQueries()
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  return <Localized><>
    {back}
    <PageHeading title={invoice.number} description={'Issued ' + formatDate(invoice.issued_at)} actions={<>
      {manageSales && outstanding > 0 && invoice.status === 'confirmed' && <Button className="quiet" onClick={() => open('collect')}><CreditCard size={16} /> Collect payment</Button>}
      {change && available.length > 0 && <Button className="quiet" onClick={() => open('return')}><RotateCcw size={16} /> Return item</Button>}
      {change && invoice.mode === 'none' && <Button className="quiet" onClick={() => open('edit')}><SquarePen size={16} /> Edit details</Button>}
      {manageSales && <Button className="quiet" onClick={() => open('history')}><History size={16} /> Revisions</Button>}
    </>} />
    <InvoiceDocument invoice={invoice} />
    {operation && <Modal title={{ return: 'Return an item', collect: 'Collect payment', edit: 'Edit invoice details', history: 'Invoice revisions' }[operation]} close={() => { if (!busy) setOperation(null) }}>
      <ErrorLine text={error || revisions.error?.message} />
      {operation === 'history' ? revisions.isLoading ? <Loading /> : revisions.data?.length ? revisions.data.map(row => <div className="list-row" key={row.id}>
        <div>
          <strong>{row.reason}</strong><small>{formatDate(row.created_at)}</small>
          {row.previous.issued_at !== row.current.issued_at && <p>{formatDate(row.previous.issued_at)} → {formatDate(row.current.issued_at)}</p>}
          {row.previous.customer.name !== row.current.customer.name && <p><NoTranslate>{row.previous.customer.name || t('Walk-in')} → {row.current.customer.name || t('Walk-in')}</NoTranslate></p>}
        </div>
      </div>) : <Empty title="No recorded revisions" /> : <form onSubmit={event => void submit(event)} className="form-stack">
        {operation === 'return' && <>
          <Field label="Item"><select name="line" required>{available.map(item => <option key={item.id} value={item.id}><NoTranslate>{item.snapshot.name}</NoTranslate> · {item.qty - item.returned_qty} remaining</option>)}</select></Field>
          <Field label="Return quantity"><input type="number" name="qty" min="1" defaultValue="1" required /></Field>
          <Field label="Reason"><input name="reason" required /></Field>
          <label className="check"><input type="checkbox" name="restock" defaultChecked /> Return to sellable stock</label>
        </>}
        {operation === 'collect' && <Field label="Amount collected (₹)"><input name="amount" inputMode="decimal" defaultValue={rupees(outstanding)} required /></Field>}
        {operation !== 'edit' && <Field label={operation === 'return' ? 'Refund method' : 'Payment method'}><select name="method">{paymentMethods.map(method => <option key={method}>{method}</option>)}</select></Field>}
        {operation === 'edit' && <>
          {changeIssueTime && <div className="form-grid">
            <Field label="Invoice date"><input name="issue_date" type="date" required max={shopDate()} defaultValue={issue.date} /></Field>
            <Field label="Invoice time (IST)"><input name="issue_time" type="time" required defaultValue={issue.time} /></Field>
          </div>}
          {changeIssueTime && <Field label="Revision reason (required when changing date or time)">
            <input name="reason" maxLength={300} placeholder="Reason for changing the invoice date" />
          </Field>}
          <Field label="Customer name"><input name="name" defaultValue={invoice.customer.name} /></Field><Field label="Phone"><input name="phone" defaultValue={invoice.customer.phone} /></Field>
          <Field label="Address"><input name="address" defaultValue={invoice.customer.address} /></Field><Field label="GSTIN"><input name="gstin" defaultValue={invoice.customer.gstin} /></Field>
        </>}
        <Button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : operation === 'edit' ? 'Save changes' : 'Confirm'}</Button>
      </form>}
    </Modal>}
  </></Localized>
}

