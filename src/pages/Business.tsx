import { useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, Plus, Printer, Search } from 'lucide-react'
import { allRows, db, errorText, result, rpc } from '../api'
import { browserId, can, formatCoverageDate, formatDate, money, paise, paymentMethods, rupees, shopDate, warrantyStatus, type Customer, type ItemSnapshot, type Product, type Staff } from '../domain'
import { Button, Empty, ErrorLine, Field, Loading, Modal, PageHeading, Status } from '../ui'
import { DataTable } from '../Table'
import { useWorkspace } from '../workspace'
import { Localized, NoTranslate } from '../locale'

type Person = Required<Customer> & { email: string; notes: string }
type Purchase = { id: string; supplier_id: string; product_id: string; reference: string; purchased_on: string; qty: number; total: number; paid: number }
type Expense = { id: string; category: string; method: string; description: string; incurred_on: string; amount: number; cancelled: boolean }
type Repair = { id: string; customer_id: string; device: string; imei: string; issue: string; work_notes: string; status: string; technician_id: string; estimate: number; labour: number; warranty_days: number; invoice_id: string | null; created_at: string }
type Warranty = { id: string; starts_on: string; expires_on: string; active: boolean; sales_invoice_items: { snapshot: ItemSnapshot; invoice_id: string; sales_invoices: { number: string; customer: Customer } } }
type Claim = { id: string; warranty_id: string; issue: string; status: string; resolution: string }
type Register = { id: string; user_id: string; opening: number; actual: number | null; expected: number | null; opened_at: string; closed_at: string | null }
type Page = 'suppliers' | 'customers' | 'purchases' | 'expenses' | 'repairs' | 'warranties' | 'cash'
type RecordType = Person | Expense | Repair | Warranty | Claim | Register
type Action = 'record' | 'part' | 'job' | 'claim' | 'register' | 'repair-bill'
const metadata: Record<Page,[string,string,string]> = {
  suppliers: ['Suppliers','Manage supplier contact and tax information.','Add supplier'],
  customers: ['Customers','Keep customer contact and billing information together.','Add customer'],
  purchases: ['Purchases','Receive stock and record purchase costs and payments.','Receive stock'],
  expenses: ['Expenses','Record and review shop expenses.','Add expense'],
  repairs: ['Repair & Services','Track jobs, assign technicians and record parts used.','New repair'],
  warranties: ['Warranty Management','Find warranties by invoice, customer phone or device identifier.',''],
  cash: ['Cash Register','Open the cash drawer and reconcile cash sales and refunds.','Open register'],
}
const expenseCategories = ['Shop rent','Electricity','Staff salary','Transport','Internet','Maintenance','Office supplies','Marketing','Miscellaneous']
const repairStatuses = ['received','diagnosing','waiting_parts','in_progress','ready','delivered','cancelled']
const claimStatuses = ['open','submitted','approved','rejected','completed']
const label = (key: string) => key[0].toUpperCase() + key.slice(1).replaceAll('_',' ')

export default function Business({ page }: { page: Page }) {
  const { shop, staff, logo } = useWorkspace()
  const query = useQueryClient()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [action,setAction] = useState<Action | null>(null)
  const [record, setRecord] = useState<RecordType | null>(null)
  const [warranty, setWarranty] = useState<Warranty | null>(null)
  const [error, setError] = useState('')
  const [busy,setBusy] = useState(false)
  const request = useRef('')
  const title = metadata[page]
  const isContact = page === 'suppliers' || page === 'customers'
  const contact = record && 'email' in record ? record : null
  const expense = record && 'incurred_on' in record ? record : null
  const repair = record && 'device' in record ? record : null
  const claim = record && 'warranty_id' in record ? record : null

  const contacts = useQuery({ queryKey: ['contacts',shop.id,page], enabled: isContact, queryFn: () => allRows<Person>(page,shop.id,'*','name') })
  const people = useQuery({ queryKey: ['people',shop.id,page], enabled: page === 'repairs' || page === 'purchases',
    queryFn: () => allRows<Person>(page === 'repairs' ? 'customers' : 'suppliers',shop.id,'*','name') })
  const products = useQuery({ queryKey: ['products',shop.id], enabled: page === 'purchases' || action === 'part', queryFn: () => allRows<Product>('products',shop.id,'*','name') })
  const purchases = useQuery({ queryKey: ['purchases',shop.id], enabled: page === 'purchases', queryFn: () => allRows<Purchase>('purchases',shop.id) })
  const expenses = useQuery({ queryKey: ['expenses',shop.id], enabled: page === 'expenses', queryFn: () => allRows<Expense>('expenses',shop.id) })
  const repairs = useQuery({ queryKey: ['repairs',shop.id], enabled: page === 'repairs', queryFn: () => allRows<Repair>('repair_jobs',shop.id) })
  const team = useQuery({ queryKey: ['staff',shop.id], enabled: page === 'repairs',
    queryFn: async () => result<Staff[]>(await db().from('staff_members').select('*').eq('shop_id',shop.id).order('name')) })
  const assignees = (team.data ?? []).filter(member => member.active || member.user_id === repair?.technician_id)
  const warranties = useQuery({ queryKey: ['warranties',shop.id], enabled: page === 'warranties',
    queryFn: () => allRows<Warranty>('warranties',shop.id,'*,sales_invoice_items(snapshot,invoice_id,sales_invoices(number,customer))','starts_on') })
  const claims = useQuery({ queryKey: ['claims',shop.id], enabled: page === 'warranties' && can(staff.role,'repair'),
    queryFn: () => allRows<Claim>('warranty_claims',shop.id) })
  const registers = useQuery({ queryKey: ['registers',shop.id], enabled: page === 'cash',
    queryFn: () => allRows<Register>('cash_registers',shop.id,'*','opened_at') })
  const active = registers.data?.find(row => row.user_id === staff.user_id && !row.closed_at)
  const any = [contacts,people,products,purchases,expenses,repairs,team,warranties,claims,registers]
  const issue = any.find(item => item.error)?.error
  const matches = (...values: (string | undefined)[]) => values.join(' ').toLowerCase().includes(search.trim().toLowerCase())
  const personName = (id: string) => people.data?.find(person => person.id === id)?.name ?? '—'
  const productName = (id: string) => products.data?.find(product => product.id === id)?.name ?? '—'
  const productSelect = <Field label="Product"><select name="product_id" required><option value="">Select product</option>{products.data?.filter(product => product.active && product.kind === 'quantity').map(product => <option key={product.id} value={product.id}><NoTranslate>{product.name}</NoTranslate></option>)}</select></Field>

  function open(next: Action, item: RecordType | null = null) { setError(''); setRecord(item); setAction(next); request.current = browserId() }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const fields = new FormData(event.currentTarget)
    const field = (key: string) => String(fields.get(key) ?? '').trim()
    const cents = (key: string) => paise(field(key))
    const base = { p_shop: shop.id }
    try {
      if (action === 'part' && repair) {
        await rpc('consume_repair_part',{ ...base,p_job: repair.id,p_product: field('product_id'),p_qty: Number(field('qty')) })
      } else if (action === 'repair-bill' && repair) {
        const id = await rpc<string>('bill_repair',{ ...base,p_job: repair.id,p_request: request.current,p_method: field('method'),p_paid: cents('paid') })
        await query.invalidateQueries()
        navigate('/sales/' + id)
      } else if (action === 'claim' && warranty) {
        await rpc('save_claim',{ ...base,p_warranty: warranty.id,p_claim: claim?.id ?? null,p_issue: field('issue'),p_status: field('status'),p_resolution: field('resolution') })
      } else if (page === 'cash') {
        if (active) await rpc('close_register',{ ...base,p_id: active.id,p_actual: cents('amount') })
        else await rpc('open_register',{ ...base,p_amount: cents('amount') })
      } else if (isContact) {
        const data = Object.fromEntries(['name','phone','email','address','gstin','notes'].map(key => [key,field(key)]))
        if (contact) result(await db().from(page).update(data).eq('shop_id',shop.id).eq('id',contact.id))
        else result(await db().from(page).insert({ ...data,shop_id: shop.id }))
      } else if (page === 'expenses') {
        const data = { category: field('category'), method: field('method'), amount: cents('amount'), description: field('description'), incurred_on: field('date'), cancelled: fields.has('cancelled') }
        if (expense) result(await db().from('expenses').update(data).eq('shop_id',shop.id).eq('id',expense.id))
        else result(await db().from('expenses').insert({ ...data, shop_id: shop.id }))
      } else if (page === 'purchases') {
        await rpc('receive_purchase',{ ...base,p_supplier: field('person'),p_product: field('product_id'),p_reference: field('reference'),p_qty: Number(field('qty')),p_cost: cents('unit_cost'),p_paid: cents('paid'),p_date: field('date') })
      } else if (page === 'repairs') {
        await rpc('record_repair',{ ...base,p_id: repair?.id ?? null,p_data: {
          customer_id: field('person'),device: field('device'),imei: field('imei'),issue: field('issue'),work_notes: field('work_notes'),
          status: field('status') || 'received',technician_id: field('technician_id') || null,estimate: cents('estimate'),
          labour: cents('labour'),warranty_days: Number(field('warranty_days')),
        } })
      }
      setAction(null)
      await query.invalidateQueries()
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  function warrantyClaim(entry: Warranty, existing: Claim | null = null) {
    setWarranty(entry); open('claim',existing)
  }

  const paymentField = <Field label="Payment method"><select name="method">{paymentMethods.map(method => <option key={method}>{method}</option>)}</select></Field>
  const personField = <Field label={page === 'purchases' ? 'Supplier' : 'Customer'}><select name="person" defaultValue={repair?.customer_id ?? ''} required>
    <option value="">Select</option>{people.data?.map(person => <option key={person.id} value={person.id}><NoTranslate>{person.name} {person.phone && '· ' + person.phone}</NoTranslate></option>)}</select></Field>

  return <Localized><>
    <PageHeading title={title[0]} description={title[1]} actions={title[2] && <Button className="primary" onClick={() => open(page === 'cash' ? 'register' : 'record')}><Plus size={16} />{active ? 'Close register' : title[2]}</Button>} />
    {!action && <ErrorLine text={error || issue?.message} />}
    <div className="panel filter-bar"><div className="input-icon"><Search size={16} /><input value={search} placeholder={'Search ' + title[0].toLowerCase() + '…'} aria-label={'Search ' + title[0]} onChange={event => setSearch(event.target.value)} /></div></div>
    {any.some(item => item.isLoading) ? <Loading /> : <>
      {isContact && <DataTable rows={(contacts.data ?? []).filter(row => matches(row.name,row.phone,row.email,row.gstin))} columns={[
        { label: 'Name', render: row => row.name, sort: row => row.name },
        { label: 'Phone', render: row => row.phone || '—' },
        { label: 'Email', render: row => row.email || '—' },
        { label: 'GSTIN', render: row => row.gstin || '—' },
        { label: 'Address', render: row => row.address || '—' },
        { label: 'Manage', render: row => <Button className="quiet" onClick={() => open('record',row)}>Edit</Button> },
      ]} />}
      {page === 'purchases' && <DataTable rows={[...(purchases.data ?? [])].reverse().filter(row => matches(row.reference,personName(row.supplier_id),productName(row.product_id)))} columns={[
        { label: 'Reference', render: row => row.reference, sort: row => row.reference }, { label: 'Supplier', render: row => personName(row.supplier_id) },
        { label: 'Product', render: row => productName(row.product_id) }, { label: 'Qty', render: row => row.qty },
        { label: 'Date', render: row => row.purchased_on, sort: row => row.purchased_on },
        { label: 'Total', render: row => money(row.total), sort: row => row.total },{ label: 'Outstanding', render: row => money(row.total - row.paid) },
      ]} />}
      {page === 'expenses' && <DataTable rows={[...(expenses.data ?? [])].reverse().filter(row => matches(row.category,row.method,row.description,row.incurred_on))} columns={[
        { label: 'Category', render: row => row.category, sort: row => row.category },{ label: 'Description', render: row => row.description || '—' },
        { label: 'Date', render: row => row.incurred_on, sort: row => row.incurred_on },{ label: 'Payment', render: row => row.method },
        { label: 'Amount', render: row => money(row.amount), sort: row => row.amount },{ label: 'Status', render: row => <Status value={row.cancelled ? 'cancelled' : 'active'} /> },
        { label: 'Manage', render: row => <Button className="quiet" onClick={() => open('record',row)}>Edit</Button> },
      ]} />}
      {page === 'repairs' && <DataTable rows={[...(repairs.data ?? [])].reverse().filter(row => matches(row.device,row.imei,row.issue,row.status,personName(row.customer_id)))} columns={[
        { label: 'Device', render: row => <><strong>{row.device}</strong><small>{row.imei}</small></>, sort: row => row.device },
        { label: 'Customer', render: row => personName(row.customer_id) },{ label: 'Issue', render: row => row.issue },
        { label: 'Status', render: row => <Status value={row.status} /> },{ label: 'Estimate', render: row => money(row.estimate) },
        { label: 'Manage', render: row => <div className="row">
          <Button className="quiet" onClick={() => open('job',row)}><FileText size={15} /> Job card</Button>
          {!['delivered','cancelled'].includes(row.status) && <><Button className="quiet" onClick={() => open('record',row)}>Edit</Button><Button className="quiet" onClick={() => open('part',row)}>Add part</Button></>}
          {row.invoice_id && can(staff.role,'sales') ? <Link className="button quiet" to={'/sales/' + row.invoice_id}>Invoice</Link> : row.status === 'ready' && can(staff.role,'bill') && <Button className="primary" onClick={() => open('repair-bill',row)}>Issue invoice</Button>}
        </div> },
      ]} />}
      {page === 'warranties' && <DataTable rows={(warranties.data ?? []).filter(row => {
        const item = row.sales_invoice_items
        return item && matches(item.snapshot.name,item.snapshot.model,item.snapshot.variant,item.snapshot.imei1,item.snapshot.imei2,item.snapshot.serial,item.sales_invoices?.number,item.sales_invoices?.customer.phone)
      })} columns={[
        { label: 'Product', render: ({ sales_invoice_items: { snapshot } }) => <>{snapshot.name}
          <small>{[snapshot.model,snapshot.variant,snapshot.imei1,snapshot.imei2,snapshot.serial].filter(Boolean).join(' · ')}</small></> },
        { label: 'Invoice', render: row => <Link className="text-link" to={'/sales/' + row.sales_invoice_items.invoice_id}>{row.sales_invoice_items.sales_invoices?.number}</Link> },
        { label: 'Starts', render: row => formatCoverageDate(row.starts_on) },{ label: 'Expires', render: row => formatCoverageDate(row.expires_on), sort: row => row.expires_on },
        { label: 'Status', render: row => <Status value={warrantyStatus(row)} /> },
        { label: 'Claims', render: row => <div className="row">{claims.data?.filter(entry => entry.warranty_id === row.id).map(entry =>
          <Button className="quiet" key={entry.id} onClick={() => warrantyClaim(row,entry)}>{label(entry.status)}</Button>)}
          {can(staff.role,'repair') && warrantyStatus(row) === 'active' && <Button className="quiet" onClick={() => warrantyClaim(row)}>New claim</Button>}</div> },
      ]} />}
      {page === 'cash' && <DataTable rows={[...(registers.data ?? [])].reverse().filter(row => matches(row.closed_at ? 'closed' : 'open',formatDate(row.opened_at)))} columns={[
        { label: 'Opened', render: row => formatDate(row.opened_at), sort: row => row.opened_at },
        { label: 'Opening', render: row => money(row.opening) }, { label: 'Expected', render: row => row.expected === null ? '—' : money(row.expected) },
        { label: 'Actual', render: row => row.actual === null ? '—' : money(row.actual) },
        { label: 'Difference', render: row => row.expected === null || row.actual === null ? '—' : money(row.actual - row.expected) },
        { label: 'Status', render: row => <Status value={row.closed_at ? 'closed' : 'open'} /> },
      ]} />}
    </>}
    {action === 'job' && repair && <Modal title="Repair job card" close={() => setAction(null)}>
      <article className="job-slip panel form-panel"><img className="document-logo" src={logo} alt="" /><h2><NoTranslate>{shop.name}</NoTranslate></h2>
        <p>Job {repair.id.slice(0,8).toUpperCase()} · {formatDate(repair.created_at)}</p>
        <p><strong><NoTranslate>{personName(repair.customer_id)}</NoTranslate></strong></p><p><NoTranslate>{repair.device} {repair.imei}</NoTranslate></p><p><NoTranslate>{repair.issue}</NoTranslate></p><p><NoTranslate>{repair.work_notes}</NoTranslate></p>
        <p>Estimate {money(repair.estimate)}</p><p>Repair status {label(repair.status)}</p>
      </article><Button className="primary" onClick={() => window.print()}><Printer size={16} /> Print job card</Button>
    </Modal>}
    {action && action !== 'job' && <Modal title={action === 'repair-bill' ? 'Issue repair invoice' : action === 'part' ? 'Consume a spare part' : action === 'claim' ? claim ? 'Update warranty claim' : 'Open warranty claim' : active ? 'Close cash register' : record ? 'Edit ' + title[0].toLowerCase() : title[2]} close={() => { if (!busy) setAction(null) }} wide={page === 'repairs'}>
      <ErrorLine text={error} />
      <form className="form-stack" onSubmit={event => void submit(event)}>
        {action === 'repair-bill' && <><p className="muted">The invoice includes labour and recorded parts with inclusive GST.</p>{paymentField}<Field label="Amount collected (₹)"><input name="paid" defaultValue="0" inputMode="decimal" required /></Field></>}
        {action === 'part' && <>{productSelect}<Field label="Quantity used"><input name="qty" type="number" min="1" defaultValue="1" required /></Field></>}
        {action === 'claim' && (claim ? <>
          <p><NoTranslate>{claim.issue}</NoTranslate></p><Field label="Claim status"><select name="status" defaultValue={claim.status}>{claimStatuses.map(status => <option value={status} key={status}>{label(status)}</option>)}</select></Field>
          <Field label="Resolution"><textarea name="resolution" defaultValue={claim.resolution} /></Field>
        </> : <Field label="Reported issue"><textarea name="issue" required /></Field>)}
        {action === 'register' && <Field label={active ? 'Actual cash counted (₹)' : 'Opening cash (₹)'}><input name="amount" inputMode="decimal" defaultValue="0" required /></Field>}
        {action === 'record' && isContact && <>
          <div className="form-grid">{(['name','phone','email','gstin'] as const).map(key => <Field key={key} label={key === 'gstin' ? 'GSTIN' : label(key)}>
            <input name={key} defaultValue={contact?.[key]} required={key === 'name'} type={key === 'email' ? 'email' : 'text'} /></Field>)}</div>
          <Field label="Address"><textarea name="address" defaultValue={contact?.address} /></Field><Field label="Notes"><textarea name="notes" defaultValue={contact?.notes} /></Field>
        </>}
        {action === 'record' && page === 'purchases' && <>
          {personField}{productSelect}<Field label="Supplier invoice number"><input name="reference" required /></Field>
          <div className="form-grid"><Field label="Quantity"><input name="qty" required type="number" min="1" defaultValue="1" /></Field><Field label="Unit cost (₹)"><input name="unit_cost" inputMode="decimal" required /></Field>
            <Field label="Already paid (₹)"><input name="paid" inputMode="decimal" defaultValue="0" required /></Field><Field label="Purchase date"><input name="date" type="date" defaultValue={shopDate()} required /></Field></div>
        </>}
        {action === 'record' && page === 'expenses' && <>
          <Field label="Expense category"><select name="category" defaultValue={expense?.category}>{expenseCategories.map(category => <option key={category}>{category}</option>)}</select></Field>
          <div className="form-grid"><Field label="Method"><select name="method" defaultValue={expense?.method}>{paymentMethods.map(method => <option key={method}>{method}</option>)}</select></Field>
            <Field label="Amount (₹)"><input name="amount" inputMode="decimal" defaultValue={expense ? rupees(expense.amount) : ''} required /></Field>
            <Field label="Expense date"><input type="date" name="date" defaultValue={expense?.incurred_on ?? shopDate()} required /></Field></div>
          <Field label="Description"><textarea name="description" defaultValue={expense?.description} /></Field>
          {expense && <label className="check"><input type="checkbox" name="cancelled" defaultChecked={expense.cancelled} /> Cancel expense</label>}
        </>}
        {action === 'record' && page === 'repairs' && <>
          {personField}<div className="form-grid">
            <Field label="Device"><input name="device" defaultValue={repair?.device} required /></Field><Field label="IMEI or serial"><input name="imei" defaultValue={repair?.imei} /></Field>
            <Field label="Assigned staff"><select name="technician_id" defaultValue={repair?.technician_id ?? ''}>
              <option value="">Unassigned</option>
              {repair?.technician_id && !assignees.some(member => member.user_id === repair.technician_id) &&
                <option value={repair.technician_id}>Current assignee</option>}
              {assignees.map(member => <option value={member.user_id} key={member.user_id}><NoTranslate>{member.name}</NoTranslate>{member.deleted_at ? ' (deleted)' : !member.active && ' (inactive)'}</option>)}
            </select></Field>
            {repair && <Field label="Status"><select name="status" defaultValue={repair.status}>{repairStatuses.map(status => <option value={status} key={status}>{label(status)}</option>)}</select></Field>}
            <Field label="Estimate (₹)"><input name="estimate" defaultValue={rupees(repair?.estimate ?? 0)} inputMode="decimal" required /></Field>
            <Field label="Labour (₹)"><input name="labour" defaultValue={rupees(repair?.labour ?? 0)} inputMode="decimal" required /></Field>
            <Field label="Service warranty (days)"><input name="warranty_days" type="number" min="0" max="3650" defaultValue={repair?.warranty_days ?? 0} required /></Field>
          </div><Field label="Reported issue"><textarea name="issue" defaultValue={repair?.issue} required /></Field><Field label="Work notes"><textarea name="work_notes" defaultValue={repair?.work_notes} /></Field>
          {people.data?.length === 0 && <Empty title="Add a customer first" message="Use Customers to create a record for this repair." />}
        </>}
        <Button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Confirm'}</Button>
      </form>
    </Modal>}
  </></Localized>
}

