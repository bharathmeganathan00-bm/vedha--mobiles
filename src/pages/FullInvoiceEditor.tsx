import { useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { db, errorText, result, rpc, allRows } from '../api'
import {
  browserId, can, invoiceIssueFields, invoiceIssueTime, isPhoneCategory, itemTotals, money, paise, paperSizes,
  paymentMethods, rupees, shopDate, taxChoices, type Customer, type Invoice, type ItemCode, type ItemSnapshot,
  type Mobile, type Product, type TaxMode,
} from '../domain'
import { Button, ErrorLine, Field, Loading, Modal } from '../ui'
import { Localized, NoTranslate } from '../locale'
import { useWorkspace } from '../workspace'

type SparePart = {
  id: string; name: string; part_number: string; compatible_models: string[]; details: string
  category_id: string | null; quantity: number; rate: number; gst_bps: number
}
type Device = Mobile & { item_codes: ItemCode[] }
type EditableLine = {
  key: string; productId?: string; sparePartId?: string; mobileId?: string; snapshot: ItemSnapshot
  qty: number; rate: number; discount: number; gst_bps: number; kind: Product['kind']
}

function currentLines(invoice: Invoice): EditableLine[] {
  return invoice.sales_invoice_items.filter(item => !item.superseded).map(item => ({
    key: item.id, productId: item.product_id ?? undefined, sparePartId: item.spare_part_id ?? undefined,
    mobileId: item.mobile_id ?? undefined, snapshot: item.snapshot, qty: item.qty, rate: item.rate,
    discount: item.discount, gst_bps: item.gst_bps, kind: item.mobile_id ? 'serialized' : 'quantity',
  }))
}

export default function FullInvoiceEditor({ invoice, close, saved }: { invoice: Invoice; close: () => void; saved: () => void }) {
  const { shop, staff } = useWorkspace()
  const issue = invoiceIssueFields(invoice.issued_at)
  const [lines, setLines] = useState(() => currentLines(invoice))
  const [mode, setMode] = useState<TaxMode>(invoice.mode)
  const [deviceProduct, setDeviceProduct] = useState<Product | null>(null)
  const [addChoice, setAddChoice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const requestId = useRef(browserId())
  const canEditDate = can(staff.role, 'settings')
  const catalog = useQuery({ queryKey: ['products', shop.id], queryFn: () => allRows<Product>('products', shop.id, '*', 'name') })
  const spares = useQuery({ queryKey: ['spares', shop.id], queryFn: () => allRows<SparePart>('spare_parts', shop.id, '*', 'name') })
  const categories = useQuery({ queryKey: ['categories', shop.id], queryFn: () => allRows<{ id: string; name: string }>('categories', shop.id, '*', 'name') })
  const devices = useQuery({
    queryKey: ['revision-devices', shop.id, deviceProduct?.id], enabled: !!deviceProduct,
    queryFn: async () => result<Device[]>(await db().from('mobile_units').select('*,item_codes(*)')
      .eq('shop_id', shop.id).eq('product_id', deviceProduct!.id).eq('status', 'available').order('created_at')),
  })
  const modeChoices = taxChoices.filter(choice => choice.mode !== 'none' || shop.allow_no_tax || invoice.mode === 'none')
  const returnTotal = (invoice.sales_returns ?? []).reduce((sum, entry) => sum + entry.amount, 0)
  const currentRefund = (invoice.sales_returns ?? []).reduce((sum, entry) => sum + entry.refunded, 0)
  const refundPayment = invoice.payments.find(payment => payment.amount < 0)
  const gstRate = (line: EditableLine) => line.productId
    ? catalog.data?.find(product => product.id === line.productId)?.gst_bps ?? line.gst_bps
    : line.sparePartId ? spares.data?.find(spare => spare.id === line.sparePartId)?.gst_bps ?? line.gst_bps : line.gst_bps
  const total = lines.reduce((sum, line) => sum + itemTotals({ ...line, gst_bps: gstRate(line) }, mode).total, 0)
  const paidByMethod = invoice.payments.filter(payment => payment.amount > 0).reduce<Record<string, number>>((sum, payment) => {
    sum[payment.method] = (sum[payment.method] ?? 0) + payment.amount
    return sum
  }, {})

  function isDevice(product: Product) {
    const categoryName = categories.data?.find(category => category.id === product.category_id)?.name ?? ''
    return product.kind === 'serialized' || isPhoneCategory(categoryName)
  }

  function appendProduct(product: Product, device?: Device) {
    const snapshot: ItemSnapshot = {
      name: product.name, sku: product.sku, brand: product.brand, model: product.model, hsn: product.hsn,
      warranty_days: product.warranty_days,
      ...(device && { ram: device.ram, storage: device.storage, colour: device.colour }),
      ...Object.fromEntries((device?.item_codes ?? []).filter(code => code.kind !== 'barcode').map(code => [code.kind, code.code])),
    }
    setLines(current => [...current, {
      key: browserId(), productId: product.id, mobileId: device?.id, snapshot,
      qty: 1, rate: device?.rate ?? product.rate, discount: 0, gst_bps: product.gst_bps, kind: product.kind,
    }])
    setDeviceProduct(null)
    setAddChoice('')
    setError('')
  }

  function appendSpare(spare: SparePart) {
    setLines(current => [...current, {
      key: browserId(), sparePartId: spare.id,
      snapshot: { name: spare.name, sku: spare.part_number, hsn: '', brand: '', model: '', warranty_days: 0,
        compatible_models: spare.compatible_models, details: spare.details },
      qty: 1, rate: spare.rate, discount: 0, gst_bps: spare.gst_bps, kind: 'quantity',
    }])
    setAddChoice('')
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const field = (name: string) => String(fields.get(name) ?? '')
    setError('')
    setBusy(true)
    try {
      const nextLines = lines.map(line => {
        const qty = Number(field('qty_' + line.key))
        const rate = paise(field('rate_' + line.key))
        const discount = paise(field('discount_' + line.key))
        if (!Number.isInteger(qty) || qty < 1 || (line.mobileId && qty !== 1)) throw new Error('Enter a valid quantity for every item.')
        if (discount > qty * rate) throw new Error('A line discount cannot exceed its line amount.')
        return { ...line, qty, rate, discount }
      })
      if (!nextLines.length) throw new Error('Add at least one item to the invoice.')
      const mode = field('mode') as TaxMode
      const revisedTotal = nextLines.reduce((sum, line) => sum + itemTotals({ ...line, gst_bps: gstRate(line) }, mode).total, 0)
      const payments = paymentMethods.flatMap(method => {
        const value = field('payment_' + method)
        const amount = value.trim() ? paise(value) : 0
        return amount > 0 ? [{ method, amount }] : []
      })
      const refundAmount = field('refund_amount').trim() ? paise(field('refund_amount')) : 0
      const refundMethod = field('refund_method')
      if (refundAmount > 0) payments.push({ method: refundMethod as typeof paymentMethods[number], amount: -refundAmount })
      const collectionTotal = payments.reduce((sum, payment) => sum + Math.max(0, payment.amount), 0)
      if (refundAmount > returnTotal) throw new Error('Refunds cannot exceed the total amount of prior returns.')
      const revisedCredit = returnTotal - refundAmount
      if (revisedTotal < revisedCredit) throw new Error('The revised total cannot be lower than the remaining credit from prior returns.')
      if (collectionTotal > revisedTotal - revisedCredit) throw new Error('Payments exceed the revised balance after prior returns.')
      const issuedAt = canEditDate
        ? invoiceIssueTime(invoice.issued_at, field('issue_date'), field('issue_time'))
        : invoice.issued_at
      const customer: Customer = {
        ...invoice.customer, name: field('name'), phone: field('phone'), address: field('address'), gstin: field('gstin'),
      }
      await rpc('revise_invoice', {
        p_shop: shop.id, p_invoice: invoice.id, p_request: requestId.current, p_issued: issuedAt, p_customer: customer,
        p_mode: mode, p_interstate: mode !== 'none' && fields.has('interstate'), p_paper: field('paper'),
        p_lines: nextLines.map(line => ({
          ...(line.productId && { productId: line.productId }), ...(line.sparePartId && { sparePartId: line.sparePartId }),
          ...(line.mobileId && { mobileId: line.mobileId }), qty: line.qty, rate: line.rate, discount: line.discount,
          ...(invoice.billing_type === 'warranty' && {
            warranty: {
              starts_on: field('warranty_start_' + line.key), expires_on: field('warranty_end_' + line.key), model: line.snapshot.model,
              variant: line.snapshot.variant, imei1: line.snapshot.imei1, imei2: line.snapshot.imei2, serial: line.snapshot.serial,
            },
          }),
        })),
        p_payments: payments, p_reason: field('reason'),
      })
      saved()
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  return <Localized><Modal title="Edit complete invoice" close={() => { if (!busy) close() }}>
    <ErrorLine text={error || catalog.error?.message || spares.error?.message || categories.error?.message} />
    {(catalog.isLoading || spares.isLoading || categories.isLoading) ? <Loading /> : <form onSubmit={event => void submit(event)} className="form-stack">
      {canEditDate && <div className="form-grid">
        <Field label="Invoice date"><input name="issue_date" type="date" required max={shopDate()} defaultValue={issue.date} /></Field>
        <Field label="Invoice time (IST)"><input name="issue_time" type="time" required defaultValue={issue.time} /></Field>
      </div>}
      <Field label="Revision reason"><input name="reason" maxLength={300} required placeholder="Reason for revising this invoice" /></Field>
      <Field label="Customer name"><input name="name" defaultValue={invoice.customer.name} /></Field>
      <Field label="Phone"><input name="phone" defaultValue={invoice.customer.phone} /></Field>
      <Field label="Address"><input name="address" defaultValue={invoice.customer.address} /></Field>
      <Field label="GSTIN"><input name="gstin" defaultValue={invoice.customer.gstin} /></Field>
      <div className="form-grid">
        <Field label="Tax mode"><select name="mode" value={mode} onChange={event => setMode(event.target.value as TaxMode)}>{modeChoices.map(choice => <option key={choice.mode} value={choice.mode}>{choice.description}</option>)}</select></Field>
        <Field label="Paper size"><select name="paper" defaultValue={invoice.paper}>{paperSizes.map(size => <option key={size}>{size}</option>)}</select></Field>
      </div>
      <label className="check"><input name="interstate" type="checkbox" defaultChecked={invoice.interstate} /> Interstate GST</label>

      <div className="form-stack">
        <strong>Invoice items</strong>
        {lines.map(line => <div className="panel form-stack" key={line.key}>
          <strong><NoTranslate>{line.snapshot.name}{line.snapshot.imei1 ? ' · ' + line.snapshot.imei1 : line.snapshot.serial ? ' · ' + line.snapshot.serial : ''}</NoTranslate></strong>
          <div className="form-grid">
            <Field label="Quantity"><input name={'qty_' + line.key} type="number" min="1" max="10000" defaultValue={line.qty} disabled={!!line.mobileId} required /></Field>
            <Field label="Unit price (₹)"><input name={'rate_' + line.key} inputMode="decimal" defaultValue={rupees(line.rate)} required /></Field>
            <Field label="Discount (₹)"><input name={'discount_' + line.key} inputMode="decimal" defaultValue={rupees(line.discount)} required /></Field>
          </div>
          {invoice.billing_type === 'warranty' && <div className="form-grid">
            <Field label="Warranty starts"><input type="date" name={'warranty_start_' + line.key} defaultValue={line.snapshot.warranty_start ?? ''} /></Field>
            <Field label="Warranty expires"><input type="date" name={'warranty_end_' + line.key} defaultValue={line.snapshot.warranty_end ?? ''} /></Field>
          </div>}
          <Button className="quiet" type="button" onClick={() => setLines(current => current.filter(item => item.key !== line.key))}>Remove item</Button>
        </div>)}
        <Field label="Add product or spare part"><select value={addChoice} onChange={event => {
          const value = event.target.value
          setAddChoice(value)
          const [kind, id] = value.split(':')
          if (kind === 'product') {
            const product = catalog.data?.find(item => item.id === id)
            if (product && isDevice(product)) setDeviceProduct(product)
            else if (product) appendProduct(product)
          } else if (kind === 'spare') {
            const spare = spares.data?.find(item => item.id === id)
            if (spare) appendSpare(spare)
          }
        }}>
          <option value="">Select an item</option>
          {catalog.data?.filter(product => product.active).map(product => <option key={product.id} value={'product:' + product.id}>{product.name} · {product.sku}</option>)}
          {spares.data?.map(spare => <option key={spare.id} value={'spare:' + spare.id}>{spare.name} · {spare.part_number}</option>)}
        </select></Field>
        {deviceProduct && <Field label={'Select available device for ' + deviceProduct.name}>
          {devices.isLoading ? <Loading /> : devices.error ? <ErrorLine text={devices.error.message} /> : <select value="" onChange={event => {
            const device = devices.data?.find(unit => unit.id === event.target.value)
            if (device) appendProduct(deviceProduct, device)
          }}>
            <option value="">Select device by IMEI or serial</option>
            {devices.data?.map(device => <option key={device.id} value={device.id}>
              {device.item_codes.find(code => code.kind === 'imei1' || code.kind === 'serial' || code.kind === 'imei2')?.code ?? device.id} · {device.colour || 'Standard'}
            </option>)}
          </select>}
        </Field>}
      </div>
      <div className="panel form-stack">
        <strong>Payments and refunds</strong>
        <div className="form-grid">{paymentMethods.map(method => <Field label={method + ' (₹)'} key={method}>
          <input name={'payment_' + method} inputMode="decimal" defaultValue={paidByMethod[method] ? rupees(paidByMethod[method]) : ''} />
        </Field>)}</div>
        {returnTotal > 0 && <div className="form-grid">
          <Field label="Refunded to customer (₹)"><input name="refund_amount" inputMode="decimal" defaultValue={rupees(currentRefund)} /></Field>
          <Field label="Refund method"><select name="refund_method" defaultValue={refundPayment?.method ?? 'Cash'}>{paymentMethods.map(method => <option key={method}>{method}</option>)}</select></Field>
        </div>}
        {returnTotal > 0 && <small>Prior returns remain attached to their original items. Changing the refund total adjusts the return credit.</small>}
      </div>
      <div className="bill-total"><span>Revised total</span><strong>{money(total)} <small>Tax mode affects the final amount.</small></strong></div>
      <small>Item, tax, date, and payment changes will be stored in revision history. Prior return credits remain unchanged.</small>
      <Button className="primary" type="submit" disabled={busy || !lines.length}>{busy ? 'Saving…' : 'Save complete revision'}</Button>
    </form>}
  </Modal></Localized>
}
