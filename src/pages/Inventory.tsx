import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Barcode, Boxes, Download, Plus, ScanLine, Search } from 'lucide-react'
import { allRows, db, errorText, result, rpc } from '../api'
import { formatDate, isPhoneCategory, money, paise, rupees, validImei, type Category, type ItemCode, type Mobile, type Product } from '../domain'
import { exportRows } from '../export'
import { useWorkspace } from '../workspace'
import { Button, ErrorLine, Field, Loading, Modal, PageHeading, Status } from '../ui'
import { DataTable } from '../Table'
import { Localized, NoTranslate } from '../locale'

type Unit = Mobile & { item_codes: ItemCode[] }
type Stock = { id: string; product_id: string; kind: string; previous: number; quantity: number; updated: number; reason: string; created_at: string }
type Action = 'product' | 'category' | 'mobile' | 'stock'
const titles: Record<string, [string, string]> = {
  products: ['Products','Manage sellable items, services and mobile models.'],
  categories: ['Categories','Organize the catalog for quick billing.'],
  mobiles: ['Mobile Inventory','Track phones, laptops, and other devices by IMEI or serial number.'],
  stock: ['Stock Management','Review stock movements and make recorded adjustments.'],
}
export default function Inventory({ page }: { page: string }) {
  const { shop } = useWorkspace()
  const query = useQueryClient()
  const [search, setSearch] = useState('')
  const [action, setAction] = useState<Action | null>(null)
  const [record, setRecord] = useState<Product | Category | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const products = useQuery({ queryKey: ['products',shop.id], queryFn: () => allRows<Product>('products',shop.id,'*','name') })
  const categories = useQuery({ queryKey: ['categories',shop.id], queryFn: () => allRows<Category>('categories',shop.id,'*','name') })
  const mobiles = useQuery({ queryKey: ['mobiles',shop.id], enabled: page === 'mobiles',
    queryFn: () => allRows<Unit>('mobile_units',shop.id,'*,item_codes(*)') })
  const movement = useQuery({ queryKey: ['stock',shop.id], enabled: page === 'stock',
    queryFn: () => allRows<Stock>('stock_movements',shop.id) })
  const items = products.data ?? []
  const phoneCategoryId = categories.data?.find(entry => isPhoneCategory(entry.name))?.id
  const deviceModels = items.filter(item => item.active && item.kind !== 'service' && item.category_id === phoneCategoryId)
  const product = record && 'sku' in record ? record : null
  const category = record && !('sku' in record) ? record : null
  const term = search.trim().toLowerCase()
  const findProduct = (id: string) => items.find(item => item.id === id)?.name ?? 'Product'
  const filtered = items.filter(item => [item.name,item.sku,item.brand,item.model].join(' ').toLowerCase().includes(term))
  const [title, description] = titles[page]
  const receiveLink = <Link className="button quiet" to="/stock/receive"><ScanLine size={17} /> Receive by barcode</Link>

  function open(next: Action, editing: typeof record = null) { setError(''); setRecord(editing); setAction(next) }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const fields = new FormData(event.currentTarget)
    const read = (key: string) => String(fields.get(key) ?? '').trim()
    const cents = (key: string) => paise(read(key))
    try {
      if (action === 'mobile') {
        const imeis = [read('imei1'),read('imei2')].filter(Boolean)
        const identifiers = [...imeis,read('serial')].filter(Boolean).map(value => value.toUpperCase())
        if (!identifiers.length) throw new Error('Enter an IMEI or serial number.')
        if (imeis.some(imei => !validImei(imei))) {
          throw new Error('Each IMEI must contain exactly 15 digits. Enter a serial number if the device has no IMEI.')
        }
        if (new Set(identifiers).size !== identifiers.length) {
          throw new Error('IMEI 1, IMEI 2, and serial number must all be different.')
        }
        const duplicates = result<{ code: string }[]>(await db().from('item_codes').select('code')
          .eq('shop_id',shop.id).in('code',identifiers))
        if (duplicates.length) throw new Error('This IMEI or serial number is already registered.')
      }
      if (action === 'product') {
        await rpc('save_product',{ p_shop: shop.id, p_id: product?.id ?? null, p_data: {
          name: read('name'), sku: read('sku'), category_id: read('category_id') || null, kind: product?.kind ?? read('kind'),
          brand: read('brand'), model: read('model'), description: read('description'), rate: cents('rate'),
          unit_cost: read('unit_cost') ? cents('unit_cost') : null, opening: Number(read('opening')),
          gst_bps: cents('gst'), hsn: read('hsn'), minimum_stock: Number(read('minimum_stock')),
          warranty_days: Number(read('warranty_days')), active: !fields.has('archive'), barcode: read('barcode'),
        } })
      } else if (action === 'category') {
        const name = read('name')
        if (category) result(await db().from('categories').update({ name }).eq('id',category.id).eq('shop_id',shop.id))
        else result(await db().from('categories').insert({ shop_id: shop.id, name }))
      } else if (action === 'mobile') {
        await rpc('register_mobile',{ p_shop: shop.id, p_product: read('product'), p_data: {
          imei1: read('imei1'), imei2: read('imei2'), serial: read('serial'), ram: read('ram'), storage: read('storage'),
          colour: read('colour'), rate: cents('rate'), unit_cost: cents('unit_cost'),
        } })
      } else if (action === 'stock') {
        await rpc('adjust_stock',{ p_shop: shop.id, p_product: read('product'), p_qty: Number(read('qty')), p_reason: read('reason') })
      }
      setAction(null)
      await query.invalidateQueries()
    } catch (issue) {
      const message = errorText(issue)
      setError(message.includes('item_codes_pkey') ? 'This IMEI or serial number is already registered.' : message)
    }
    finally { setBusy(false) }
  }

  async function exportProducts(kind: 'csv' | 'xlsx') {
    try {
      await exportRows(kind,'Vedha Products',['SKU','Name','Type','Brand','Model','Price (INR)','GST (%)','Stock'],
        filtered.map(item => [item.sku,item.name,item.kind,item.brand,item.model,Number(rupees(item.rate)),item.gst_bps / 100,item.stock]))
    } catch (issue) { setError(errorText(issue)) }
  }

  const queryError = products.error || categories.error || mobiles.error || movement.error

  return <Localized><>
    <PageHeading title={title} description={description} actions={{
      products: <>{receiveLink}<Button className="quiet" disabled={!filtered.length} onClick={() => void exportProducts('csv')}><Download size={15} /> Export CSV</Button>
        <Button className="quiet" disabled={!filtered.length} onClick={() => void exportProducts('xlsx')}><Download size={15} /> Export Excel</Button>
        <Button className="primary" onClick={() => open('product')}><Plus size={17} /> Add product</Button></>,
      categories: <Button className="primary" onClick={() => open('category')}><Plus size={17} /> Add category</Button>,
      mobiles: <Button className="primary" onClick={() => open('mobile')}><ScanLine size={17} /> Register device</Button>,
      stock: <>{receiveLink}<Button className="primary" onClick={() => open('stock')}><Boxes size={17} /> Adjust stock</Button></>,
    }[page]} />
    {!action && <ErrorLine text={error || queryError?.message} />}
    <div className="panel filter-bar"><div className="input-icon"><Search size={16} /><input aria-label={'Search ' + title} placeholder={'Search ' + title.toLowerCase() + '…'} value={search} onChange={event => setSearch(event.target.value)} /></div></div>
    {products.isLoading || categories.isLoading || mobiles.isLoading || movement.isLoading ? <Loading /> : <>
      {page === 'products' && <DataTable rows={filtered} exportable={false} columns={[
        { label: 'Product', render: item => <><strong>{item.name}</strong><small>{item.sku}</small></>, sort: item => item.name },
        { label: 'Category', render: item => categories.data?.find(entry => entry.id === item.category_id)?.name ?? '—' },
        { label: 'Type', render: item => <Status value={item.kind} /> },
        { label: 'Selling price', render: item => money(item.rate), sort: item => item.rate },
        { label: 'Stock', render: item => item.kind === 'service' ? '—' : item.stock, sort: item => item.stock },
        { label: 'Status', render: item => <Status value={item.active ? 'active' : 'archived'} /> },
        { label: 'Manage', render: item => <Button className="quiet" onClick={() => open('product',item)}>Edit</Button> },
      ]} />}
      {page === 'categories' && <DataTable rows={(categories.data ?? []).filter(row => row.name.toLowerCase().includes(term))} columns={[
        { label: 'Category', render: row => row.name, sort: row => row.name },
        { label: 'Products', render: row => items.filter(item => item.category_id === row.id).length },
        { label: 'Manage', render: row => <Button className="quiet" onClick={() => open('category',row)}>Rename</Button> },
      ]} />}
      {page === 'mobiles' && <DataTable rows={[...(mobiles.data ?? [])].reverse().filter(row => [findProduct(row.product_id),row.colour,...row.item_codes.map(code => code.code)].join(' ').toLowerCase().includes(term))} columns={[
        { label: 'Device', render: unit => <><strong>{findProduct(unit.product_id)}</strong><small>{[unit.ram,unit.storage,unit.colour].filter(Boolean).join(' · ')}</small></> },
        { label: 'Identifiers', render: unit => unit.item_codes.map(code => <small key={code.code}>{code.kind.toUpperCase()} {code.code}</small>) },
        { label: 'Barcode label', render: unit => {
          const code = unit.item_codes.find(entry => entry.kind === 'barcode')
          return code && <Link className="button quiet" to={'/barcodes/device/' + unit.id}><Barcode size={15} /> Print label</Link>
        } },
        { label: 'Selling price', render: unit => money(unit.rate), sort: unit => unit.rate },
        { label: 'Status', render: unit => <Status value={unit.status} /> },
        { label: 'Registered', render: unit => formatDate(unit.created_at), sort: unit => unit.created_at },
      ]} />}
      {page === 'stock' && <DataTable rows={[...(movement.data ?? [])].reverse().filter(row => [findProduct(row.product_id),row.kind,row.reason].join(' ').toLowerCase().includes(term))} columns={[
        { label: 'Product', render: row => findProduct(row.product_id) },
        { label: 'Movement', render: row => <Status value={row.kind} /> },
        { label: 'Before', render: row => row.previous },{ label: 'Change', render: row => row.quantity > 0 ? '+' + row.quantity : row.quantity },
        { label: 'After', render: row => row.updated },{ label: 'Reason', render: row => row.reason || '—' },
        { label: 'Recorded', render: row => formatDate(row.created_at), sort: row => row.created_at },
      ]} />}
    </>}
    {action && <Modal title={{ product: product ? 'Edit product' : 'Add product', category: category ? 'Rename category' : 'Add category', mobile: 'Register device', stock: 'Adjust stock' }[action]} close={() => { if (!busy) setAction(null) }} wide={action === 'product'}>
      <ErrorLine text={error || products.error?.message || categories.error?.message} /><form className="form-stack" onSubmit={event => void submit(event)}>
        {action === 'category' && <Field label="Name"><input name="name" required defaultValue={category?.name} /></Field>}
        {action === 'product' && <>
          <div className="form-grid">
            <Field label="Product name"><input name="name" required defaultValue={product?.name} /></Field><Field label="SKU"><input name="sku" required defaultValue={product?.sku} /></Field>
            <Field label="Type"><select name="kind" defaultValue={product?.kind ?? 'quantity'} disabled={!!product}><option value="quantity">Quantity product</option><option value="serialized">Serialized device</option><option value="service">Service</option></select></Field>
            <Field label="Category"><select name="category_id" defaultValue={product?.category_id ?? ''}><option value="">Uncategorized</option>{categories.data?.map(category => <option key={category.id} value={category.id}><NoTranslate>{category.name}</NoTranslate></option>)}</select></Field>
            <Field label="Brand"><input name="brand" defaultValue={product?.brand} /></Field><Field label="Model"><input name="model" defaultValue={product?.model} /></Field>
            <Field label="Selling price (₹)"><input name="rate" inputMode="decimal" required defaultValue={product ? rupees(product.rate) : ''} /></Field>
            <Field label="GST (%)"><input name="gst" inputMode="decimal" required defaultValue={product ? rupees(product.gst_bps) : '18'} /></Field>
            <Field label="HSN/SAC"><input name="hsn" defaultValue={product?.hsn} /></Field>
            <Field label="Low-stock threshold"><input name="minimum_stock" type="number" min="0" defaultValue={product?.minimum_stock ?? 2} required /></Field>
            <Field label="Warranty days"><input name="warranty_days" type="number" min="0" max="3650" defaultValue={product?.warranty_days ?? 0} required /></Field>
            {!product && <Field label="Opening stock (quantity items)"><input name="opening" type="number" min="0" defaultValue="0" /></Field>}
            {!product?.stock && <Field label="Unit cost (₹)"><input name="unit_cost" inputMode="decimal" /></Field>}
            <Field label="Additional barcode"><input name="barcode" maxLength={120} pattern="[ -~]+" /></Field>
          </div>
          <Field label="Description"><textarea name="description" defaultValue={product?.description} /></Field>
          {product && <label className="check"><input type="checkbox" name="archive" defaultChecked={!product.active} /> Archive product</label>}
        </>}
        {(action === 'mobile' || action === 'stock') && <Field label={action === 'mobile' ? 'Device model' : 'Product'}><select name="product" required>
          <option value="">Select {action === 'mobile' ? 'device model' : 'product'}</option>
          {action === 'mobile'
            ? products.isLoading || categories.isLoading
              ? <option disabled>Loading device models…</option>
              : deviceModels.length
                ? deviceModels.map(item => <option key={item.id} value={item.id}><NoTranslate>{item.name}</NoTranslate></option>)
                : <option value="__none" disabled>No active products in Mobile Phones category</option>
            : items.filter(item => item.active && item.kind === 'quantity').map(item => <option key={item.id} value={item.id}><NoTranslate>{item.name}</NoTranslate></option>)}
        </select></Field>}
        {action === 'mobile' && !products.isLoading && !categories.isLoading && !products.error && !categories.error && deviceModels.length === 0 &&
          <p className="notice">No active products were found in the Mobile Phones category. Add or activate a product in Products and assign it to Mobile Phones.</p>}
        {action === 'mobile' && <><p className="muted">Enter an IMEI or a serial number.</p><div className="form-grid">
          <Field label="IMEI 1"><input name="imei1" inputMode="numeric" pattern="[0-9]{15}" maxLength={15} /></Field>
          <Field label="IMEI 2"><input name="imei2" inputMode="numeric" pattern="[0-9]{15}" maxLength={15} /></Field>
          {['serial','ram','storage','colour'].map(key => <Field key={key} label={key === 'ram' ? 'RAM' : key[0].toUpperCase() + key.slice(1)}><input name={key} /></Field>)}
          <Field label="Selling price (₹)"><input name="rate" required inputMode="decimal" /></Field><Field label="Purchase cost (₹)"><input name="unit_cost" required inputMode="decimal" /></Field>
        </div></>}
        {action === 'stock' && <><Field label="Quantity change"><input name="qty" type="number" required /></Field><Field label="Reason"><textarea name="reason" required /></Field></>}
        <Button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
      </form>
    </Modal>}
  </></Localized>
}

