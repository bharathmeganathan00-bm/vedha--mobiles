import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardList, Download, Pencil, Plus } from 'lucide-react'
import { allRows, db, errorText, result } from '../api'
import { formatDate } from '../domain'
import { exportRows } from '../export'
import { Button, ErrorLine, Field, Loading, Modal, PageHeading, Status } from '../ui'
import { DataTable } from '../Table'
import { Localized, NoTranslate, useLanguage } from '../locale'
import { useWorkspace } from '../workspace'

type RequestType = 'new_product' | 'out_of_stock' | 'other'
type RequestStatus = 'requested' | 'ordered' | 'received' | 'completed' | 'cancelled'
type CustomerRequest = {
  id: string
  customer_name: string
  customer_phone: string
  customer_address: string
  request_type: RequestType
  item_requested: string
  quantity: number
  notes: string
  status: RequestStatus
  created_at: string
}
type RequestForm = Omit<CustomerRequest, 'id' | 'created_at'> & { id?: string }

const requestTypes: { value: RequestType; label: string }[] = [
  { value: 'new_product', label: 'New product' },
  { value: 'out_of_stock', label: 'Out of stock' },
  { value: 'other', label: 'Other request' },
]
const statuses: { value: RequestStatus; label: string }[] = [
  { value: 'requested', label: 'Requested' },
  { value: 'ordered', label: 'Ordered' },
  { value: 'received', label: 'Received' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
]
const blankRequest = (): RequestForm => ({
  customer_name: '',
  customer_phone: '',
  customer_address: '',
  request_type: 'new_product',
  item_requested: '',
  quantity: 1,
  notes: '',
  status: 'requested',
})

export default function CustomerRequests() {
  const { shop } = useWorkspace()
  const { t } = useLanguage()
  const query = useQueryClient()
  const queryKey = ['customer-requests', shop.id] as const
  const [form, setForm] = useState<RequestForm | null>(null)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [exportError, setExportError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const requests = useQuery({
    queryKey,
    queryFn: () => allRows<CustomerRequest>('customer_requests', shop.id, '*', 'created_at'),
  })
  const term = search.trim().toLowerCase()
  const rows = [...(requests.data ?? [])].reverse().filter(row =>
    [row.customer_name, row.customer_phone, row.customer_address, row.item_requested, row.notes, row.status]
      .join(' ').toLowerCase().includes(term))

  function openForm(request?: CustomerRequest) {
    setError('')
    setNotice('')
    setForm(request ? { ...request } : blankRequest())
  }

  async function exportRequests(kind: 'csv' | 'xlsx') {
    setExportError('')
    try {
      await exportRows(kind, 'Customer Requests', [
        'Date','Customer','Phone','Address','Request type','Requested item','Quantity','Notes','Status',
      ].map(t), rows.map(row => [
        formatDate(row.created_at),row.customer_name,row.customer_phone,row.customer_address,
        t(requestTypes.find(type => type.value === row.request_type)?.label ?? 'Other request'),
        row.item_requested,row.quantity,row.notes,t(row.status),
      ]))
    } catch (issue) {
      setExportError(errorText(issue))
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form || busy) return
    setBusy(true)
    setError('')
    const values = new FormData(event.currentTarget)
    const read = (key: string) => String(values.get(key) ?? '').trim()
    const payload = {
      customer_name: read('customer_name'),
      customer_phone: read('customer_phone'),
      customer_address: read('customer_address'),
      request_type: read('request_type') as RequestType,
      item_requested: read('item_requested'),
      quantity: Number(read('quantity')),
      notes: read('notes'),
      status: read('status') as RequestStatus,
    }
    try {
      if (form.id) {
        result(await db().from('customer_requests').update(payload).eq('shop_id', shop.id).eq('id', form.id).select('id').single())
      } else {
        result(await db().from('customer_requests').insert({ ...payload, shop_id: shop.id }).select('id').single())
      }
      setForm(null)
      setNotice(form.id ? 'Customer request updated.' : 'Customer request saved.')
      await query.invalidateQueries({ queryKey })
    } catch (issue) {
      setError(errorText(issue))
    } finally {
      setBusy(false)
    }
  }

  return <Localized><>
    <PageHeading title="Customer Requests" description="Record products customers want to order or are waiting for." actions={
      <>
        <Button className="quiet" disabled={!rows.length} onClick={() => void exportRequests('csv')}><Download size={15} /> Export CSV</Button>
        <Button className="quiet" disabled={!rows.length} onClick={() => void exportRequests('xlsx')}><Download size={15} /> Export Excel</Button>
        <Button className="primary" onClick={() => openForm()}><Plus size={17} /> New request</Button>
      </>
    } />
    <ErrorLine text={requests.error?.message || exportError} />
    {notice && <p role="status" className="notice">{notice}</p>}
    <div className="panel filter-bar">
      <div className="input-icon"><ClipboardList size={16} /><input value={search} onChange={event => setSearch(event.target.value)}
        aria-label="Search customer requests" placeholder="Search customer, phone or requested item…" /></div>
    </div>
    {requests.isLoading ? <Loading /> : <DataTable rows={rows} exportable={false} empty={term ? 'No matching customer requests' : 'No customer requests yet'} columns={[
      { label: 'Customer', render: row => <><strong><NoTranslate>{row.customer_name}</NoTranslate></strong><small><NoTranslate>{row.customer_phone}</NoTranslate></small></>, sort: row => row.customer_name },
      { label: 'Requested item', render: row => <><strong><NoTranslate>{row.item_requested}</NoTranslate></strong>{row.notes && <small><NoTranslate>{row.notes}</NoTranslate></small>}</> },
      { label: 'Request type', render: row => t(requestTypes.find(type => type.value === row.request_type)?.label ?? 'Other request') },
      { label: 'Quantity', render: row => row.quantity, sort: row => row.quantity },
      { label: 'Status', render: row => <Status value={row.status} /> },
      { label: 'Date', render: row => formatDate(row.created_at), sort: row => row.created_at },
      { label: 'Manage', render: row => <Button className="quiet" onClick={() => openForm(row)}><Pencil size={15} /> Edit</Button> },
    ]} />}
    {form && <Modal title={form.id ? 'Edit customer request' : 'New customer request'} close={() => { if (!busy) setForm(null) }}>
      <ErrorLine text={error} />
      <form className="form-stack" onSubmit={event => void save(event)}>
        <div className="form-grid">
          <Field label="Customer name"><input name="customer_name" required maxLength={140} defaultValue={form.customer_name} /></Field>
          <Field label="Phone number"><input name="customer_phone" type="tel" required maxLength={32} defaultValue={form.customer_phone} /></Field>
        </div>
        <Field label="Address (optional)"><input name="customer_address" maxLength={300} defaultValue={form.customer_address} /></Field>
        <div className="form-grid">
          <Field label="Request type"><select name="request_type" defaultValue={form.request_type}>
            {requestTypes.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}
          </select></Field>
          <Field label="Quantity"><input name="quantity" type="number" min="1" max="9999" step="1" required defaultValue={form.quantity} /></Field>
        </div>
        <Field label="Product or item requested"><input name="item_requested" required maxLength={200} defaultValue={form.item_requested}
          placeholder="Product name, model, colour, storage, etc." /></Field>
        <Field label="Notes (optional)"><textarea name="notes" maxLength={1000} defaultValue={form.notes}
          placeholder="Any other details the customer provided" /></Field>
        <Field label="Status"><select name="status" defaultValue={form.status}>
          {statuses.map(status => <option key={status.value} value={status.value}>{status.label}</option>)}
        </select></Field>
        <div className="row">
          <Button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : form.id ? 'Save changes' : 'Save request'}</Button>
          <Button className="quiet" disabled={busy} onClick={() => setForm(null)}>Cancel</Button>
        </div>
      </form>
    </Modal>}
  </></Localized>
}
