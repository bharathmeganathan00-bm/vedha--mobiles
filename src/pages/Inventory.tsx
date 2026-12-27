import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Barcode, Boxes, Camera as CameraIcon, Download, Plus, ScanLine, Search, Trash2 } from 'lucide-react'
import { allRows, db, errorText, result, rpc } from '../api'
import { browserId, formatDate, isPhoneCategory, money, paise, rupees, validImei, type Category, type ItemCode, type Mobile, type Product } from '../domain'
import Camera from '../Camera'
import { parseMobileBoxCode } from '../mobileBoxScanner'
import { customCatalogOption, marketProductCatalog } from '../productCatalog'
import { exportRows } from '../export'
import { useWorkspace } from '../workspace'
import { Button, ErrorLine, Field, Loading, Modal, PageHeading, Status } from '../ui'
import { DataTable } from '../Table'
import { Localized, NoTranslate } from '../locale'

type Unit = Mobile & { item_codes: ItemCode[] }
type Stock = { id: string; product_id: string; kind: string; previous: number; quantity: number; updated: number; reason: string; created_at: string }
type Action = 'product' | 'category' | 'mobile' | 'stock' | 'addStock'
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
  const [deletingProduct, setDeletingProduct] = useState<Product | null>(null)
  const [productCategoryId, setProductCategoryId] = useState('')
  const [brand, setBrand] = useState('')
  const [customBrand, setCustomBrand] = useState('')
  const [model, setModel] = useState('')
  const [customModel, setCustomModel] = useState('')
  const [deviceIdentifiers, setDeviceIdentifiers] = useState({ imei1: '', imei2: '', serial: '' })
  const [deviceScanner, setDeviceScanner] = useState(false)
  const [scanError, setScanError] = useState('')
  const [scanNotice, setScanNotice] = useState('')
  const [openingStock, setOpeningStock] = useState('0')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const products = useQuery({ queryKey: ['products',shop.id], queryFn: () => allRows<Product>('products',shop.id,'*','name') })
  const categories = useQuery({ queryKey: ['categories',shop.id], queryFn: () => allRows<Category>('categories',shop.id,'*','name') })
  const mobiles = useQuery({ queryKey: ['mobiles',shop.id], enabled: page === 'mobiles',
    queryFn: () => allRows<Unit>('mobile_units',shop.id,'*,item_codes(*)') })
  const movement = useQuery({ queryKey: ['stock',shop.id], enabled: page === 'stock',
    queryFn: () => allRows<Stock>('stock_movements',shop.id) })
  const items = products.data ?? []
  const brandOptions = [...new Set([...Object.keys(marketProductCatalog), ...items.map(item => item.brand.trim())].filter(Boolean))]
    .sort((left,right) => left.localeCompare(right))
  const selectedBrand = brand === customCatalogOption ? customBrand.trim() : brand
  const catalogBrand = Object.keys(marketProductCatalog).find(name => name.toLowerCase() === selectedBrand.toLowerCase())
  const catalogModels = selectedBrand
    ? marketProductCatalog[catalogBrand ?? ''] ?? []
    : Object.values(marketProductCatalog).flat()
  const modelOptions = [...new Set([...catalogModels, ...items
    .filter(item => !selectedBrand || item.brand.trim().toLowerCase() === selectedBrand.toLowerCase())
    .map(item => item.model.trim())].filter(Boolean))]
    .sort((left,right) => left.localeCompare(right))
  const phoneCategoryId = categories.data?.find(entry => isPhoneCategory(entry.name))?.id
  const isPhoneProductCategory = categories.data?.some(entry => entry.id === productCategoryId && isPhoneCategory(entry.name)) ?? false
  const deviceModels = items.filter(item => item.active && item.kind !== 'service' && item.category_id === phoneCategoryId)
  const product = record && 'sku' in record ? record : null
  const category = record && !('sku' in record) ? record : null
  const term = search.trim().toLowerCase()
  const findProduct = (id: string) => items.find(item => item.id === id)?.name ?? 'Product'
  const filtered = items.filter(item => [item.name,item.sku,item.brand,item.model].join(' ').toLowerCase().includes(term))
  const [title, description] = titles[page]
  const receiveLink = <Link className="button quiet" to="/stock/receive"><ScanLine size={17} /> Receive by barcode</Link>

  function open(next: Action, editing: typeof record = null) {
    setError('')
    setNotice('')
    setRecord(editing)
    setProductCategoryId(editing && 'sku' in editing ? editing.category_id ?? '' : '')
    setBrand(editing && 'sku' in editing ? editing.brand : '')
    setCustomBrand('')
    setModel(editing && 'sku' in editing ? editing.model : '')
    setCustomModel('')
    setDeviceIdentifiers({ imei1: '', imei2: '', serial: '' })
    setDeviceScanner(false)
    setOpeningStock('0')
    setAction(next)
  }

  function readDeviceBoxCode(raw: string) {
    try {
      const scanned = parseMobileBoxCode(raw)
      const next = { ...deviceIdentifiers }
      const filled: string[] = []
      let issue = ''
      const assignImei = (value: string, preferred?: 'imei1' | 'imei2') => {
        if (value === next.imei1 || value === next.imei2) return
        const field = preferred ?? (!next.imei1 ? 'imei1' : !next.imei2 ? 'imei2' : null)
        if (!field) { issue = 'Both IMEI fields are already filled.'; return }
        if (next[field]) { issue = field === 'imei1' ? 'IMEI 1 already has a different value.' : 'IMEI 2 already has a different value.'; return }
        next[field] = value
        filled.push(field === 'imei1' ? 'IMEI 1' : 'IMEI 2')
      }
      if (scanned.imei1) assignImei(scanned.imei1,'imei1')
      if (scanned.imei2) assignImei(scanned.imei2,'imei2')
      for (const imei of scanned.imeis) {
        if (imei !== scanned.imei1 && imei !== scanned.imei2) assignImei(imei)
      }
      if (scanned.serial) {
        if (scanned.serial !== next.serial) {
          if (next.serial) issue = 'Serial already has a different value.'
          else { next.serial = scanned.serial; filled.push('Serial') }
        }
      }
      setDeviceIdentifiers(next)
      setScanError(issue)
      setScanNotice(issue ? '' : filled.length ? 'Box barcode added. Scan another barcode or press Done.' : 'This barcode is already entered.')
    } catch (problem) {
      setScanError(errorText(problem))
      setScanNotice('')
    }
  }

  async function removeProduct() {
    if (!deletingProduct || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const outcome = await rpc<'deleted' | 'archived'>('delete_product',{ p_shop: shop.id, p_product: deletingProduct.id })
      if (outcome !== 'deleted' && outcome !== 'archived') throw new Error('The product deletion returned an unexpected result.')
      setDeletingProduct(null)
      setNotice(outcome === 'deleted' ? 'Product permanently deleted.' : 'Product archived to preserve linked history.')
      await query.invalidateQueries()
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  async function restoreProduct(item: Product) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await rpc('set_product_active',{ p_shop: shop.id, p_product: item.id, p_active: true })
      setNotice('Product restored.')
      await query.invalidateQueries()
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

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
        const brandValue = brand === customCatalogOption ? read('custom_brand') : brand
        const modelValue = model === customCatalogOption ? read('custom_model') : model
        if (brand === customCatalogOption && !brandValue) throw new Error('Enter a brand name.')
        if (model === customCatalogOption && !modelValue) throw new Error('Enter a model name.')
        const categoryName = categories.data?.find(entry => entry.id === read('category_id'))?.name ?? ''
        const kind = product?.kind ?? (isPhoneCategory(categoryName) ? 'serialized' : 'quantity')
        await rpc('save_product',{ p_shop: shop.id, p_id: product?.id ?? null, p_data: {
          name: read('name'), sku: product?.sku ?? 'VM-' + browserId().replace(/-/g,'').slice(0,16).toUpperCase(),
          category_id: read('category_id') || null,
          kind,
          brand: brandValue, model: modelValue, description: product?.description ?? '', rate: cents('rate'),
          opening: kind === 'quantity' ? Number(read('opening')) : 0,
          gst_bps: product?.gst_bps ?? 1800, hsn: product?.hsn ?? '', minimum_stock: product?.minimum_stock ?? 2,
          warranty_days: Number(read('warranty_days')), active: product?.active ?? true, barcode: '',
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
      } else if (action === 'addStock' && product) {
        const qty = Number(read('qty'))
        if (!Number.isSafeInteger(qty) || qty < 1 || qty > 2147483647) throw new Error('Enter a positive whole quantity.')
        await rpc('add_product_stock',{ p_shop: shop.id, p_product: product.id, p_qty: qty, p_cost: cents('unit_cost') })
        setNotice(qty + (qty === 1 ? ' unit added to stock.' : ' units added to stock.'))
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
    {!action && !deletingProduct && <><ErrorLine text={error || queryError?.message} />{notice && <p role="status" className="notice">{notice}</p>}</>}
    <div className="panel filter-bar"><div className="input-icon"><Search size={16} /><input aria-label={'Search ' + title} placeholder={'Search ' + title.toLowerCase() + '…'} value={search} onChange={event => setSearch(event.target.value)} /></div></div>
    {products.isLoading || categories.isLoading || mobiles.isLoading || movement.isLoading ? <Loading /> : <>
      {page === 'products' && <DataTable rows={filtered} exportable={false} columns={[
        { label: 'Product', render: item => <><strong>{item.name}</strong><small>{item.sku}</small></>, sort: item => item.name },
        { label: 'Category', render: item => categories.data?.find(entry => entry.id === item.category_id)?.name ?? '—' },
        { label: 'Type', render: item => <Status value={item.kind} /> },
        { label: 'Selling price', render: item => money(item.rate), sort: item => item.rate },
        { label: 'Stock', render: item => item.kind === 'service' ? '—' : item.stock, sort: item => item.stock },
        { label: 'Status', render: item => <Status value={item.active ? 'active' : 'archived'} /> },
        { label: 'Manage', render: item => <div className="row">
          <Button className="quiet" onClick={() => open('product',item)}>Edit</Button>
          {item.kind === 'quantity' && item.active && <Button className="quiet" onClick={() => open('addStock',item)}><Plus size={15} /> Add stock</Button>}
          {!item.active && <Button className="quiet" disabled={busy} onClick={() => void restoreProduct(item)}>Restore</Button>}
          <Button className="danger" aria-label={'Delete ' + item.name} disabled={busy} onClick={() => {
            setError('')
            setNotice('')
            setDeletingProduct(item)
          }}><Trash2 size={15} /> Delete</Button>
        </div> },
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
    {action && <Modal title={{ product: product ? 'Edit product' : 'Add product', category: category ? 'Rename category' : 'Add category', mobile: 'Register device', stock: 'Adjust stock', addStock: product ? 'Add stock - ' + product.name : 'Add stock' }[action]} close={() => { if (!busy) setAction(null) }} wide={action === 'product'}>
      <ErrorLine text={error || products.error?.message || categories.error?.message} /><form className="form-stack" onSubmit={event => void submit(event)}>
        {action === 'category' && <Field label="Name"><input name="name" required defaultValue={category?.name} /></Field>}
        {action === 'product' && <>
          <div className="form-grid">
            <Field label="Product name"><input name="name" required defaultValue={product?.name} /></Field>
            <Field label="Category"><select name="category_id" value={productCategoryId} onChange={event => {
              const nextCategory = event.target.value
              setProductCategoryId(nextCategory)
              if (isPhoneCategory(categories.data?.find(entry => entry.id === nextCategory)?.name ?? '')) setOpeningStock('0')
            }}><option value="">Uncategorized</option>{categories.data?.map(category => <option key={category.id} value={category.id}><NoTranslate>{category.name}</NoTranslate></option>)}</select></Field>
            <Field label="Brand"><select value={brand} onChange={event => {
              setBrand(event.target.value)
              setCustomBrand('')
              setModel('')
              setCustomModel('')
            }}><option value="">Select brand</option>{brandOptions.map(option => <option key={option} value={option}><NoTranslate>{option}</NoTranslate></option>)}
              <option value={customCatalogOption}>Add brand…</option>
            </select></Field>
            {brand === customCatalogOption && <Field label="New brand name"><input name="custom_brand" value={customBrand} onChange={event => {
              setCustomBrand(event.target.value)
              setModel('')
              setCustomModel('')
            }} required /></Field>}
            <Field label="Model"><select value={model} disabled={!selectedBrand} onChange={event => {
              setModel(event.target.value)
              setCustomModel('')
            }}><option value="">Select model</option>{modelOptions.map(option => <option key={option} value={option}><NoTranslate>{option}</NoTranslate></option>)}
              <option value={customCatalogOption}>Add model…</option>
            </select></Field>
            {model === customCatalogOption && <Field label="New model name"><input name="custom_model" value={customModel} onChange={event => setCustomModel(event.target.value)} required /></Field>}
            <Field label="Selling price (₹)"><input name="rate" inputMode="decimal" required defaultValue={product ? rupees(product.rate) : ''} /></Field>
            <Field label="Warranty days"><input name="warranty_days" type="number" min="0" max="3650" defaultValue={product?.warranty_days ?? 0} required /></Field>
            {!product && !isPhoneProductCategory && <Field label="In-hand stock"><input name="opening" type="number" min="0" value={openingStock} onChange={event => setOpeningStock(event.target.value)} /></Field>}
          </div>
          {!product && isPhoneProductCategory && <p className="muted">Register each phone in Mobile Inventory to add stock.</p>}
          {product && product.kind === 'quantity' && product.active &&
            <Button className="quiet" type="button" onClick={() => open('addStock',product)}><Plus size={15} /> Add stock</Button>}
        </>}
        {action === 'addStock' && product && <>
          <p className="muted">Current stock: <strong>{product.stock}</strong></p>
          <div className="form-grid">
            <Field label="Quantity to add"><input name="qty" type="number" min="1" max="2147483647" step="1" required /></Field>
            <Field label="Purchase cost per unit (₹)"><input name="unit_cost" inputMode="decimal" min="0" required /></Field>
          </div>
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
        {action === 'mobile' && <>
          <div className="row"><p className="muted">Enter an IMEI or a serial number.</p>
            <Button className="quiet" onClick={() => { setScanError(''); setScanNotice(''); setDeviceScanner(true) }}><CameraIcon size={16} /> Scan box barcodes</Button>
          </div>
          <div className="form-grid">
          <Field label="IMEI 1"><input name="imei1" inputMode="numeric" pattern="[0-9]{15}" maxLength={15} value={deviceIdentifiers.imei1}
            onChange={event => setDeviceIdentifiers(current => ({ ...current, imei1: event.target.value }))} /></Field>
          <Field label="IMEI 2"><input name="imei2" inputMode="numeric" pattern="[0-9]{15}" maxLength={15} value={deviceIdentifiers.imei2}
            onChange={event => setDeviceIdentifiers(current => ({ ...current, imei2: event.target.value }))} /></Field>
          <Field label="Serial"><input name="serial" value={deviceIdentifiers.serial}
            onChange={event => setDeviceIdentifiers(current => ({ ...current, serial: event.target.value }))} /></Field>
          {['ram','storage','colour'].map(key => <Field key={key} label={key === 'ram' ? 'RAM' : key[0].toUpperCase() + key.slice(1)}><input name={key} /></Field>)}
          <Field label="Selling price (₹)"><input name="rate" required inputMode="decimal" /></Field><Field label="Purchase cost (₹)"><input name="unit_cost" required inputMode="decimal" /></Field>
        </div></>}
        {action === 'stock' && <><Field label="Quantity change"><input name="qty" type="number" required /></Field><Field label="Reason"><textarea name="reason" required /></Field></>}
        <Button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
      </form>
    </Modal>}
    {action === 'mobile' && deviceScanner && <Modal title="Scan mobile box" close={() => setDeviceScanner(false)}>
      <p className="muted">Scan each IMEI or serial barcode from the box. Matching fields fill automatically.</p>
      <ErrorLine text={scanError} />
      {scanNotice && <p role="status" className="notice">{scanNotice}</p>}
      <Camera continuous onRead={readDeviceBoxCode} />
      <div className="row"><Button className="primary" onClick={() => setDeviceScanner(false)}>Done</Button></div>
    </Modal>}
    {deletingProduct && <Modal title="Delete product?" close={() => {
      if (!busy) { setDeletingProduct(null); setError('') }
    }}>
      <p>Delete <strong><NoTranslate>{deletingProduct.name}</NoTranslate></strong>? Products without stock or history are permanently deleted. Products with sales, device, purchase, repair, or stock history are archived instead.</p>
      <ErrorLine text={error} />
      <div className="row">
        <Button className="quiet" disabled={busy} onClick={() => { setDeletingProduct(null); setError('') }}>Cancel</Button>
        <Button className="danger" disabled={busy} onClick={() => void removeProduct()}><Trash2 size={16} />{busy ? 'Deleting…' : 'Delete product'}</Button>
      </div>
    </Modal>}
  </></Localized>
}

