import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight, Barcode, Camera as CameraIcon, ChevronRight, Clock3, Minus,
  Package, Pause, Plus, ReceiptText, Search, ShieldCheck, ShoppingCart, Smartphone, Trash2, UserRound,
} from 'lucide-react'
import { allRows, db, errorText, result } from '../api'
import { readCategoryLabel, resolveLabelCategory } from '../categoryLabels'
import {
  browserId, can, cartItem, formatCoverageDate, isPhoneCategory, itemTotals, lineWarranty, money, paise, paperSizes, paymentMethods, rupees, taxChoices, totals, walkIn,
  type BillingType, type CartItem, type Category, type Customer, type ItemCode, type Mobile, type Paper, type Payment, type PaymentMethod, type Product, type TaxMode, type WarrantyDetails,
} from '../domain'
import { Button, Empty, ErrorLine, Field, Loading, Modal, PageHeading } from '../ui'
import Camera from '../Camera'
import { useWorkspace } from '../workspace'
import { CounterWarrantyClaims, WarrantyItemForm } from './CounterWarranty'
import { Localized, NoTranslate } from '../locale'

type SalePayload = {
  customer: Customer; mode: TaxMode; interstate: boolean; paper: Paper; payments: Payment[]
  billing_type?: BillingType
  lines: ({ productId: string; mobileId?: string; qty: number; rate?: number; discount: number; warranty?: WarrantyDetails }
    | { sparePartId: string; qty: number; rate?: number; discount: number })[]
}
type Draft = { lines: CartItem[]; customer: Customer; paper: Paper; interstate: boolean; billingType?: BillingType; pending?: { id: string; payload: SalePayload } }
type Held = { id: string; saved: string; draft: Draft }
type SparePart = { id: string; name: string; part_number: string; compatible_models: string[]; details: string; category_id: string | null; quantity: number; rate: number; gst_bps: number }
type SpareCategory = { id: string; name: string }
const blank = (paper: Paper): Draft => ({ lines: [], customer: walkIn, paper, interstate: false })
const lineKey = (line: CartItem) => line.lineId ?? line.mobileId ?? line.sparePartId ?? line.productId ?? ''
const hasIdentifier = (details?: WarrantyDetails | null) => !!(details?.imei1 || details?.imei2 || details?.serial)

function restore<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback }
  catch { return fallback }
}

export default function Billing() {
  const { shop, staff } = useWorkspace()
  const query = useQueryClient()
  const navigate = useNavigate()
  const draftKey = 'vedha:draft:' + shop.id + ':' + staff.user_id
  const heldKey = draftKey + ':held'
  const [draft, setDraft] = useState(() => restore(draftKey, blank(shop.paper)))
  const [held, setHeld] = useState(() => restore<Held[]>(heldKey, []))
  const [category, setCategory] = useState('')
  const [term, setTerm] = useState('')
  const [scan, setScan] = useState('')
  const [deviceModel, setDeviceModel] = useState<Product | null>(null)
  const [labelChoice, setLabelChoice] = useState<{ category: Category; rate: number; products: Product[] } | null>(null)
  const [dialog, setDialog] = useState<'hold' | 'customer' | 'camera' | 'clear' | null>(null)
  const [payment, setPayment] = useState<TaxMode | null>(null)
  const [method, setMethod] = useState<PaymentMethod | 'Credit' | 'Split'>('Cash')
  const [amount, setAmount] = useState('')
  const [tender, setTender] = useState('')
  const [split, setSplit] = useState<Record<string, string>>({})
  const [editLine, setEditLine] = useState<CartItem | null>(null)
  const [editWarranty, setEditWarranty] = useState<CartItem | null>(null)
  const [claimOpen, setClaimOpen] = useState(false)
  const [customerTerm, setCustomerTerm] = useState('')
  const [customerCreate, setCustomerCreate] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const submitLock = useRef(false)
  const scanLock = useRef(false)
  const scanner = useRef<HTMLInputElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const editable = can(staff.role, 'discount')
  const frozen = Boolean(draft.pending)
  const billingType = draft.billingType ?? 'normal'
  const warrantyBill = billingType === 'warranty'
  const pricing = totals(draft.lines, payment ?? 'inclusive')
  const catalog = useQuery({ queryKey: ['products', shop.id], queryFn: () => allRows<Product>('products', shop.id, '*', 'name') })
  const spareCatalog = useQuery({ queryKey: ['spares', shop.id], queryFn: () => allRows<SparePart>('spare_parts', shop.id, '*', 'name') })
  const spareCategories = useQuery({ queryKey: ['spare-categories', shop.id], queryFn: () => allRows<SpareCategory>('spare_part_categories', shop.id, '*', 'name') })
  const categories = useQuery({ queryKey: ['categories', shop.id], queryFn: () => allRows<Category>('categories', shop.id, '*', 'name') })
  const customers = useQuery({
    queryKey: ['customers',shop.id,customerTerm],
    enabled: dialog === 'customer' && !customerCreate,
    queryFn: async () => {
      const value = customerTerm.trim().replace(/[%_,()"]/g, '')
      let request = db().from('customers').select('id,name,phone,address,gstin').eq('shop_id',shop.id).order('name').limit(30)
      if (value) request = request.or('name.ilike.%' + value + '%,phone.ilike.%' + value + '%')
      return result<Customer[]>(await request)
    },
  })
  const mobiles = useQuery({
    queryKey: ['available-phones', shop.id, deviceModel?.id], enabled: !!deviceModel,
    queryFn: async () => result<(Mobile & { item_codes: ItemCode[] })[]>(await db().from('mobile_units')
      .select('*,item_codes(code,kind,product_id,mobile_id)').eq('shop_id',shop.id).eq('product_id',deviceModel!.id)
      .eq('status','available').order('created_at').limit(100)),
  })
  const products = (catalog.data ?? []).filter(product => product.active && (!category || product.category_id === category)
    && [product.name, product.brand, product.model, product.sku].join(' ').toLowerCase().includes(term.toLowerCase().trim()))
  const spareParts = (spareCatalog.data ?? []).filter(spare =>
    [spare.name, spare.part_number, spare.details, spareCategories.data?.find(category => category.id === spare.category_id)?.name ?? '',
      ...spare.compatible_models].join(' ').toLowerCase().includes(term.toLowerCase().trim()))
  const phoneCategoryId = categories.data?.find(entry => isPhoneCategory(entry.name))?.id
  const isPhoneProduct = (product: Product) => product.kind !== 'service' && product.category_id === phoneCategoryId

  useEffect(() => { localStorage.setItem(draftKey, JSON.stringify(draft)) }, [draft, draftKey])
  useEffect(() => { localStorage.setItem(heldKey, JSON.stringify(held)) }, [held, heldKey])
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (dialog || payment || deviceModel || labelChoice || editLine || editWarranty || claimOpen) return
      if (event.key === 'F2') { event.preventDefault(); search.current?.focus() }
      if (event.key === 'F3') { event.preventDefault(); scanner.current?.focus() }
      if (event.key === 'F4' && !frozen) { event.preventDefault(); setDialog('customer') }
      if (event.key === 'F7' && !frozen) { event.preventDefault(); setDialog('hold') }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [claimOpen, deviceModel, dialog, editLine, editWarranty, frozen, labelChoice, payment])

  const cartQuantity = (productId: string) => draft.lines.reduce((sum, line) => sum + (line.productId === productId ? line.qty : 0),0)
  const spareCartQuantity = (sparePartId: string) => draft.lines.reduce((sum, line) => sum + (line.sparePartId === sparePartId ? line.qty : 0),0)

  function cartName(line: CartItem) {
    if (line.categoryName) return line.categoryName
    if (!line.fromCategoryLabel) return line.snapshot.name
    const categoryId = catalog.data?.find(product => product.id === line.productId)?.category_id
    return categories.data?.find(entry => entry.id === categoryId)?.name ?? 'Category item'
  }

  function add(product: Product, { mobile, codes, categoryName, fromCategoryLabel = false }: {
    mobile?: Mobile; codes?: ItemCode[]; categoryName?: string; fromCategoryLabel?: boolean
  } = {}) {
    if (frozen) return
    setError('')
    if (product.kind === 'quantity' && product.category_id && (categories.isLoading || categories.error)) {
      setError(categories.error?.message ?? 'Loading product categories. Try again in a moment.')
      return
    }
    if ((product.kind === 'serialized' || isPhoneProduct(product)) && !mobile) { setDeviceModel(product); return }
    if (product.kind !== 'service' && product.stock <= 0) { setError('This product is out of stock.'); return }
    const next = cartItem(product, mobile, codes)
    const existing = draft.lines.find(line => lineKey(line) === lineKey(next))
    if (existing?.mobileId) { setError('This serialized device is already in the cart.'); return }
    if (fromCategoryLabel && existing && existing.rate !== next.rate) {
      setError('The cart already has this item at a different price. Update or remove that line before scanning this label.')
      return
    }
    if (product.kind === 'quantity' && cartQuantity(product.id) >= product.stock) { setError('Available stock is already in the cart.'); return }
    if (fromCategoryLabel) next.fromCategoryLabel = true
    if (categoryName) next.categoryName = categoryName
    setDraft(current => ({
      ...current, lines: existing ? current.lines.map(line => lineKey(line) === lineKey(next)
        ? { ...line, qty: line.qty + 1, ...(categoryName && { categoryName }), ...(fromCategoryLabel && { fromCategoryLabel, stock: next.stock }) } : line)
        : [...current.lines, next],
    }))
    setDeviceModel(null)
    const name = categoryName ?? cartName(existing ?? next)
    setMessage(name + ' added.')
    scanner.current?.focus()
  }

  function addSpare(spare: SparePart) {
    if (frozen) return
    setError('')
    if (spareCartQuantity(spare.id) >= spare.quantity) { setError('Available spare stock is already in the cart.'); return }
    const next: CartItem = {
      sparePartId: spare.id,
      snapshot: {
        name: spare.name, sku: spare.part_number, brand: '', model: '', hsn: '', warranty_days: 0,
        spare_category: spareCategories.data?.find(category => category.id === spare.category_id)?.name,
      },
      stock: spare.quantity, kind: 'quantity', qty: 1, rate: spare.rate, gst_bps: spare.gst_bps, discount: 0,
    }
    const existing = draft.lines.find(line => line.sparePartId === spare.id)
    setDraft(current => ({ ...current, lines: existing
      ? current.lines.map(line => line.sparePartId === spare.id ? { ...line, qty: line.qty + 1 } : line)
      : [...current.lines, next] }))
    setMessage(spare.name + ' added.')
    scanner.current?.focus()
  }

  async function scanCategoryLabel(key: string, rate: number) {
    let matchedCategory = resolveLabelCategory(categories.data ?? [], key)
    if (!matchedCategory) {
      const refreshed = await categories.refetch()
      if (refreshed.error) throw refreshed.error
      matchedCategory = resolveLabelCategory(refreshed.data ?? [], key)
    }
    if (!matchedCategory) throw new Error('This label does not match a category in this shop.')
    if (isPhoneCategory(matchedCategory.name)) {
      throw new Error('Register each phone in Mobile Inventory, then scan its IMEI or serial number.')
    }
    const candidates = await allRows<Product>('products', shop.id, '*', 'sku', {
      category_id: matchedCategory.id, rate, active: true, kind: 'quantity',
    })
    const available = candidates.filter(product => product.stock > 0)
    if (!available.length) throw new Error('No in-stock items in ' + matchedCategory.name + ' are priced at ' + money(rate) + '.')
    if (available.length === 1) add(available[0], { categoryName: matchedCategory.name, fromCategoryLabel: true })
    else setLabelChoice({ category: matchedCategory, rate, products: available })
  }

  async function lookup(value: string) {
    const code = value.trim().toUpperCase()
    if (!code || scanLock.current || frozen || labelChoice) return
    scanLock.current = true
    setError('')
    setMessage('')
    try {
      const match = result<ItemCode | null>(await db().from('item_codes').select('*').eq('shop_id', shop.id).eq('code', code).maybeSingle())
      if (match?.mobile_id) {
        const unit = result<Mobile & { item_codes: ItemCode[]; products: Product }>(await db().from('mobile_units')
          .select('*,products!inner(*),item_codes(*)').eq('shop_id',shop.id).eq('id',match.mobile_id).single())
        if (unit.status !== 'available' || !unit.products.active) throw new Error('This device is unavailable.')
        add(unit.products, { mobile: unit, codes: unit.item_codes })
      } else {
        let filter = db().from('products').select('*').eq('shop_id', shop.id).eq('active', true)
        filter = match?.product_id ? filter.eq('id',match.product_id) : filter.eq('sku',code)
        const product = result<Product | null>(await filter.maybeSingle())
        if (product) {
          let categoryName
          if (product.kind === 'quantity' && product.category_id) {
            const linked = categories.data?.find(entry => entry.id === product.category_id)
              ?? (await categories.refetch()).data?.find(entry => entry.id === product.category_id)
            categoryName = linked?.name ?? 'Category item'
          }
          add(product, { categoryName })
        } else {
          const label = match ? null : readCategoryLabel(code)
          if (!label) throw new Error('Barcode, IMEI or serial number not found. Search the catalog or register the device in Mobile Inventory.')
          await scanCategoryLabel(label.key, label.rate)
        }
      }
      setScan('')
    } catch (issue) { setError(errorText(issue)) }
    finally { scanLock.current = false; scanner.current?.focus() }
  }

  function changeQty(line: CartItem, by: number) {
    const qty = line.qty + by
    if (qty < 1 || (by > 0 && !canIncrease(line)) || line.discount > line.rate * qty || frozen) return
    setDraft(current => ({ ...current, lines: current.lines.map(item => lineKey(item) === lineKey(line) ? { ...item, qty } : item) }))
  }

  function canIncrease(line: CartItem) {
    const quantity = line.sparePartId ? spareCartQuantity(line.sparePartId) : line.productId ? cartQuantity(line.productId) : 0
    return !line.mobileId && !hasIdentifier(line.warranty) && (line.kind === 'service' || quantity < line.stock)
  }

  function saveWarranty(details: WarrantyDetails | null) {
    if (!editWarranty) return
    const key = lineKey(editWarranty)
    const unitId = hasIdentifier(details) && (editWarranty.qty > 1 || !editWarranty.lineId) ? browserId() : editWarranty.lineId
    setDraft(current => ({ ...current, lines: current.lines.flatMap(line => {
      if (lineKey(line) !== key) return [line]
      if (!hasIdentifier(details) || line.qty === 1) return [{ ...line, lineId: unitId, warranty: details }]
      const unitDiscount = Math.floor(line.discount / line.qty)
      return [{ ...line, qty: line.qty - 1, discount: line.discount - unitDiscount },
        { ...line, lineId: unitId, qty: 1, discount: unitDiscount, warranty: details }]
    }) }))
    setEditWarranty(null)
    setError('')
  }

  function hold() {
    setHeld(current => [...current, { id: browserId(), saved: new Date().toISOString(), draft }])
    setDraft(blank(shop.paper))
    setMessage('Bill held.')
  }

  function openPayment(mode: TaxMode) {
    setError('')
    if (warrantyBill && !draft.lines.some(lineWarranty)) {
      setError('Add coverage dates to at least one item before completing a warranty bill.')
      return
    }
    setMethod('Cash')
    setAmount(rupees(totals(draft.lines, mode).total))
    setTender('')
    setSplit({})
    setPayment(mode)
  }

  async function submit(existing = draft.pending) {
    if (submitLock.current) return
    submitLock.current = true
    setBusy(true)
    setError('')
    try {
      if (!navigator.onLine) throw new Error('Reconnect to confirm this bill.')
      let attempt = existing
      if (!attempt) {
        if (!payment) throw new Error('Choose a charge mode.')
        const payments: Payment[] = method === 'Credit' ? [] : method === 'Split'
          ? paymentMethods.flatMap(option => split[option] && paise(split[option]) > 0 ? [{ method: option, amount: paise(split[option]) }] : [])
          : paise(amount) > 0 ? [{ method, amount: paise(amount) }] : []
        const paid = payments.reduce((sum, entry) => sum + entry.amount, 0)
        if (paid > pricing.total) throw new Error('Payment exceeds the total.')
        if (paid < pricing.total && !draft.customer.id) throw new Error('Select a saved customer for credit or a partial payment.')
        if (method === 'Cash' && tender && paise(tender) < paid) throw new Error('Tendered cash is below the amount collected.')
        attempt = {
          id: browserId(), payload: {
            customer: draft.customer, paper: draft.paper, mode: payment, interstate: payment !== 'none' && draft.interstate, payments, billing_type: billingType,
            lines: draft.lines.map(line => {
              const { productId, sparePartId, mobileId, qty, rate, discount, fromCategoryLabel } = line
              const warranty = warrantyBill ? lineWarranty(line) : null
              const details = { mobileId, qty, discount, ...((editable || fromCategoryLabel) && { rate }), ...(warranty && { warranty }) }
              if (sparePartId) return { ...details, sparePartId }
              if (productId) return { ...details, productId }
              throw new Error('A bill item is missing its inventory reference.')
            }),
          },
        }
      }
      const nextDraft = { ...draft, pending: attempt }
      localStorage.setItem(draftKey, JSON.stringify(nextDraft))
      setDraft(nextDraft)
      const response = await db().rpc(attempt.payload.billing_type === 'warranty' ? 'create_warranty_sale' : 'create_sale',
        { p_shop: shop.id, p_request: attempt.id, p_data: attempt.payload })
      if (response.error) {
        const retry = !response.error.code || response.status === 0 || response.status >= 500
        if (!retry) setDraft({ ...draft, pending: undefined })
        throw new Error(response.error.message)
      }
      setDraft(blank(shop.paper))
      localStorage.removeItem(draftKey)
      setPayment(null)
      await query.invalidateQueries({ queryKey: ['products', shop.id] })
      await query.invalidateQueries({ queryKey: ['spares', shop.id] })
      void query.invalidateQueries({ queryKey: ['available-phones', shop.id] })
      void query.invalidateQueries({ queryKey: ['invoices', shop.id] })
      void query.invalidateQueries({ queryKey: ['warranties', shop.id] })
      navigate('/sales/' + response.data)
    } catch (issue) { setError(errorText(issue)) }
    finally { submitLock.current = false; setBusy(false) }
  }

  async function saveCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const data = Object.fromEntries(fields)
    try {
      const customer = result<Customer>(await db().from('customers').insert({ ...data, shop_id: shop.id }).select('id,name,phone,address,gstin').single())
      setDraft(current => ({ ...current, customer }))
      setDialog(null)
      setCustomerCreate(false)
    } catch (issue) { setError(errorText(issue)) }
  }

  let change = 0
  try { if (method === 'Cash' && tender) change = Math.max(0, paise(tender) - paise(amount)) } catch { /* While editing a money field. */ }

  return <Localized><>
    <PageHeading title="Billing Counter" description="Scan items, build a cart and issue a bill."
      actions={<>
        {can(staff.role, 'sales') && <Link className="button quiet" to="/sales"><Clock3 size={16} /> Recent invoices</Link>}
        <Button className="quiet" disabled={frozen} onClick={() => setDialog('hold')}><Pause size={16} /> Held bills {!!held.length && <span className="counter-badge">{held.length}</span>}</Button>
      </>} />
    <div className="billing-modes row" role="group" aria-label="Billing type">
      {(['normal','warranty'] as const).map(mode => <Button key={mode} aria-pressed={billingType === mode} disabled={frozen}
        className={billingType === mode ? 'primary' : 'quiet'} onClick={() => {
          setDraft(current => ({ ...current, billingType: mode }))
          setError('')
        }}>{mode === 'normal' ? 'Normal billing' : 'Warranty billing'}</Button>)}
      {warrantyBill && <Button className="quiet" onClick={() => setClaimOpen(true)}><ShieldCheck size={16} /> Warranty claims</Button>}
    </div>
    {!dialog && !payment && !editLine && !editWarranty && <ErrorLine text={error || categories.error?.message} />}
    {frozen && <div className="notice row"><span>A bill submission is pending confirmation.</span><Button className="primary" disabled={busy} onClick={() => void submit()}>Retry confirmation</Button></div>}
    <div className="billing-layout">
      <section className="catalog">
        <div className="panel scanner-panel">
          <div className="panel-title"><span className="feature-icon"><Barcode size={19} /></span><div><h2>Scan item</h2><p>Product or category barcode, IMEI, serial number or SKU</p></div></div>
          <form className="row" onSubmit={event => { event.preventDefault(); void lookup(scan) }}>
            <div className="input-icon grow"><Barcode size={17} /><input ref={scanner} aria-label="Scan barcode or IMEI" value={scan} disabled={frozen} onChange={event => setScan(event.target.value)} placeholder="Scan or enter a code"
              onKeyDown={event => { if (event.key === 'Tab' && scan.trim()) { event.preventDefault(); void lookup(scan) } }} /><kbd>F3</kbd></div>
            <Button className="primary" type="submit" disabled={frozen}>Add <ArrowRight size={15} /></Button>
            <Button className="quiet icon-button" aria-label="Open camera scanner" disabled={frozen} onClick={() => setDialog('camera')}><CameraIcon size={18} /></Button>
          </form>
          {message && <small className="scan-status" role="status">{message}</small>}
        </div>
        <div className="catalog-heading">
          <div><h2>Product catalog</h2><p>{products.length} {products.length === 1 ? 'product' : 'products'}</p></div>
          <div className="catalog-filters">
            <select aria-label="Filter products by category" value={category} onChange={event => setCategory(event.target.value)}>
              <option value="">All categories</option>
              {categories.data?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
            <div className="input-icon"><Search size={16} /><input ref={search} aria-label="Search products and spare parts" placeholder="Search products and spare parts…" value={term} onChange={event => setTerm(event.target.value)} /><kbd>F2</kbd></div>
          </div>
        </div>
        {catalog.isLoading ? <Loading /> : catalog.error ? <ErrorLine text={catalog.error.message} /> : products.length ? <div className="product-grid">
          {products.map(product => <button type="button" className="product-card" key={product.id} disabled={frozen || (product.kind !== 'service' && product.stock === 0)} onClick={() => add(product)}>
            <span className="product-card-top">
              <span className="feature-icon">{product.kind === 'serialized' || isPhoneProduct(product) ? <Smartphone size={20} /> : <Package size={20} />}</span>
              <small>{product.kind === 'service' ? 'Service' : product.stock + ' in stock'}</small>
            </span>
            <span className="product-card-detail"><strong><NoTranslate>{product.name}</NoTranslate></strong><small className="product-sku"><NoTranslate>{product.sku}</NoTranslate></small></span>
            <span className="product-card-bottom"><strong>{money(product.rate)}</strong><Plus size={17} /></span>
          </button>)}
        </div> : <div className="panel"><Empty title={term || category ? 'No matching products' : 'Your catalog is empty'} message={term || category ? 'Try another search or category.' : 'Add products in Inventory to start billing.'} /></div>}
        <div className="catalog-heading">
          <div><h2>Spare parts</h2><p>{spareParts.length} {spareParts.length === 1 ? 'spare' : 'spares'}</p></div>
        </div>
        {spareCatalog.isLoading ? <Loading /> : spareCatalog.error ? <ErrorLine text={spareCatalog.error.message} /> : spareParts.length ? <div className="product-grid">
          {spareParts.map(spare => <button type="button" className="product-card" key={spare.id} disabled={frozen || spare.quantity === 0 || spare.rate <= 0} onClick={() => addSpare(spare)}>
            <span className="product-card-top"><span className="feature-icon"><Package size={20} /></span><small>{spare.rate <= 0 ? 'Set price in inventory' : spare.quantity + ' in stock'}</small></span>
            <span className="product-card-detail"><strong><NoTranslate>{spare.name}</NoTranslate></strong><small className="product-sku">
              <NoTranslate>{[spareCategories.data?.find(category => category.id === spare.category_id)?.name, spare.part_number, spare.compatible_models.join(', ')].filter(Boolean).join(' · ')}</NoTranslate>
            </small></span>
            <span className="product-card-bottom"><strong>{money(spare.rate)}</strong><Plus size={17} /></span>
          </button>)}
        </div> : <div className="panel"><Empty title="No spare parts found" message="Add spare parts in Spare Parts inventory to bill them here." /></div>}
      </section>
      <section className="panel bill-panel">
        <div className="panel-title bill-heading"><span className="feature-icon"><ShoppingCart size={20} /></span><div><h2>Current bill</h2><p>{draft.lines.reduce((sum, line) => sum + line.qty, 0)} items</p></div>
          <Button className="icon-button" aria-label="Clear cart" disabled={frozen || !draft.lines.length} onClick={() => setDialog('clear')}><Trash2 size={17} /></Button></div>
        <button className="customer-tile" disabled={frozen} onClick={() => { setCustomerCreate(false); setDialog('customer') }}><UserRound size={17} /><span><small>Customer</small><strong>{draft.customer.name ? <NoTranslate>{draft.customer.name}</NoTranslate> : 'Walk-in customer'}</strong></span><ChevronRight size={17} /></button>
        <div className="cart-lines">
          {draft.lines.length ? draft.lines.map(line => {
            const coverage = warrantyBill ? lineWarranty(line) : null
            return <div className="cart-row" key={lineKey(line)}>
            <div><button className="cart-name" disabled={!editable || frozen} onClick={() => setEditLine(line)}><NoTranslate>{cartName(line)}</NoTranslate></button>
              <small>{line.snapshot.imei1 || line.snapshot.serial || money(line.rate) + ' each'}
                {line.snapshot.spare_category && ' · ' + line.snapshot.spare_category}{line.discount > 0 && ' · −' + money(line.discount)}</small>
              {warrantyBill && <div className="cart-warranty">
                {coverage && <small>{formatCoverageDate(coverage.starts_on)} to {formatCoverageDate(coverage.expires_on)}</small>}
                <Button className="text-button" disabled={frozen} onClick={() => setEditWarranty(line)}>{coverage ? 'Edit warranty' : 'Add warranty'}</Button>
              </div>}
            </div>
            <div className="qty"><Button className="icon-button" aria-label="Reduce quantity" disabled={frozen || line.qty === 1} onClick={() => changeQty(line, -1)}><Minus size={13} /></Button><span>{line.qty}</span><Button className="icon-button" aria-label="Increase quantity" disabled={frozen || !canIncrease(line)} onClick={() => changeQty(line, 1)}><Plus size={13} /></Button></div>
            <strong>{money(itemTotals(line, payment ?? 'inclusive').total)}</strong>
            <Button aria-label={'Remove ' + cartName(line)} className="icon-button" disabled={frozen} onClick={() => setDraft(current => ({ ...current, lines: current.lines.filter(item => lineKey(item) !== lineKey(line)) }))}><Trash2 size={14} /></Button>
          </div> }) : <Empty title="Your cart is empty" message="Scan a barcode or select a product." />}
        </div>
        <div className="bill-total"><div><span>Estimated total</span><small>Inclusive GST</small></div><strong>{money(totals(draft.lines,'inclusive').total)}</strong></div>
        <div className="bill-options"><Field label="Paper size"><select value={draft.paper} disabled={frozen} onChange={event => setDraft({ ...draft, paper: event.target.value as Paper })}>{paperSizes.map(size => <option key={size}>{size}</option>)}</select></Field>
          <label className="check"><input type="checkbox" checked={draft.interstate} disabled={frozen} onChange={event => setDraft({ ...draft, interstate: event.target.checked })} /> Interstate GST</label></div>
        <div className="charge-group">{taxChoices.map(choice => <Button className={choice.mode === 'inclusive' ? 'primary' : 'quiet'} key={choice.mode}
          disabled={!draft.lines.length || frozen || (choice.mode === 'none' && !shop.allow_no_tax)} onClick={() => openPayment(choice.mode)}><strong>{choice.label}</strong><small>{choice.description}</small></Button>)}</div>
        <div className="bill-footer"><Link className="back-link" to="/bill-preview"><ReceiptText size={15} /> Preview bill header</Link><Button className="text-button" disabled={!draft.lines.length || frozen} onClick={hold}><Pause size={15} /> Hold bill</Button></div>
      </section>
    </div>
    {labelChoice && <Modal title={'Select an item from ' + labelChoice.category.name} close={() => setLabelChoice(null)}>
      <p className="muted">This label is priced at {money(labelChoice.rate)}.</p>
      {labelChoice.products.map(product => <Button className="quiet record-option" key={product.id} onClick={() => {
        setLabelChoice(null)
        add(product, { categoryName: labelChoice.category.name, fromCategoryLabel: true })
      }}><NoTranslate>{product.name} · {product.sku}</NoTranslate></Button>)}
    </Modal>}
    {deviceModel && <Modal title={'Select ' + deviceModel.name} close={() => setDeviceModel(null)}>
      {mobiles.isLoading ? <Loading /> : mobiles.error ? <ErrorLine text={mobiles.error.message} /> : mobiles.data?.length ? mobiles.data.map(unit =>
        <Button className="quiet record-option" key={unit.id} onClick={() => add(deviceModel, { mobile: unit, codes: unit.item_codes })}>
          {unit.item_codes.find(code => code.kind === 'imei1' || code.kind === 'serial' || code.kind === 'imei2')?.code} · {unit.colour || 'Standard'} · {money(unit.rate)}
        </Button>)
        : <Empty title="No available devices" />}
    </Modal>}
    {dialog === 'camera' && <Modal title="Camera scanner" close={() => setDialog(null)}><Camera onRead={value => { setDialog(null); void lookup(value) }} /></Modal>}
    {editWarranty && <WarrantyItemForm line={editWarranty} close={() => setEditWarranty(null)} save={saveWarranty} />}
    {claimOpen && <CounterWarrantyClaims close={() => setClaimOpen(false)} />}
    {dialog === 'clear' && <Modal title="Clear current bill?" close={() => setDialog(null)}><p>The cart and customer selection will be cleared.</p><Button className="danger" onClick={() => { setDraft(blank(shop.paper)); setDialog(null) }}>Clear bill</Button></Modal>}
    {dialog === 'hold' && <Modal title="Held bills" close={() => setDialog(null)}>
      {held.length ? held.map(entry => <div className="list-row" key={entry.id}><div><strong>{entry.draft.customer.name ? <NoTranslate>{entry.draft.customer.name}</NoTranslate> : 'Walk-in'}</strong><small>{entry.draft.lines.length} lines · {money(totals(entry.draft.lines,'inclusive').total)}</small></div>
        <Button className="quiet" disabled={!!draft.lines.length || frozen} onClick={() => { setDraft(entry.draft); setHeld(current => current.filter(item => item.id !== entry.id)); setDialog(null) }}>Resume</Button></div>)
        : <Empty title="No held bills" />}
      {!!draft.lines.length && <p className="muted">Hold the current bill before resuming another.</p>}
    </Modal>}
    {dialog === 'customer' && <Modal title={customerCreate ? 'Add a customer' : 'Select customer'} close={() => { setDialog(null); setCustomerCreate(false) }}>
      <ErrorLine text={error} />
      {customerCreate ? <form onSubmit={event => void saveCustomer(event)} className="form-stack">
        <Field label="Name"><input name="name" required maxLength={140} /></Field><Field label="Phone"><input name="phone" type="tel" /></Field>
        <Field label="Address"><input name="address" /></Field><Field label="GSTIN"><input name="gstin" maxLength={15} /></Field>
        <Button className="primary" type="submit">Save customer</Button>
      </form> : <>
        <div className="row"><input className="grow" placeholder="Search name or phone" aria-label="Search customers" value={customerTerm} onChange={event => setCustomerTerm(event.target.value)} /><Button className="primary" onClick={() => setCustomerCreate(true)}><Plus size={16} /> New customer</Button></div>
        <Button className="quiet record-option" onClick={() => { setDraft({ ...draft, customer: walkIn }); setDialog(null) }}>Walk-in customer</Button>
        {customers.isLoading && <Loading />}
        <ErrorLine text={customers.error?.message} />
        {customers.data?.map(person => <Button className="quiet record-option" key={person.id} onClick={() => { setDraft({ ...draft, customer: person }); setDialog(null) }}><NoTranslate>{person.name} {person.phone && '· ' + person.phone}</NoTranslate></Button>)}
      </>}
    </Modal>}
    {editLine && <Modal title={'Edit ' + cartName(editLine)} close={() => setEditLine(null)}>
      <ErrorLine text={error} /><form className="form-stack" onSubmit={event => {
        event.preventDefault()
        try {
          const fields = new FormData(event.currentTarget)
          const rate = paise(String(fields.get('rate')))
          const discount = paise(String(fields.get('discount')))
          if (discount > rate * editLine.qty) throw new Error('Discount exceeds the line amount.')
          setDraft(current => ({ ...current, lines: current.lines.map(line => lineKey(line) === lineKey(editLine) ? { ...line, rate, discount } : line) }))
          setEditLine(null); setError('')
        } catch (issue) { setError(errorText(issue)) }
      }}><Field label="Unit price (₹)"><input name="rate" defaultValue={rupees(editLine.rate)} required /></Field>
        <Field label="Line discount (₹)"><input name="discount" defaultValue={rupees(editLine.discount)} required /></Field><Button className="primary" type="submit">Apply</Button></form>
    </Modal>}
    {payment && <Modal title="Confirm payment" close={() => { if (!busy) setPayment(null) }}>
      <p className="dialog-total">{money(pricing.total)}</p><ErrorLine text={error} />
      <form className="form-stack" onSubmit={event => { event.preventDefault(); void submit() }}>
        <Field label="Payment method"><select value={method} disabled={frozen} onChange={event => setMethod(event.target.value as typeof method)}>{[...paymentMethods,'Credit','Split'].map(option => <option key={option}>{option}</option>)}</select></Field>
        {method === 'Split' ? <div className="form-grid">{paymentMethods.map(option => <Field key={option} label={option + ' (₹)'}><input disabled={frozen} inputMode="decimal" value={split[option] ?? ''} onChange={event => setSplit({ ...split, [option]: event.target.value })} /></Field>)}</div>
          : method !== 'Credit' && <Field label="Amount collected (₹)"><input required disabled={frozen} inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></Field>}
        {method === 'Cash' && <><Field label="Cash tendered (₹)"><input disabled={frozen} inputMode="decimal" value={tender} onChange={event => setTender(event.target.value)} /></Field>{change > 0 && <p>Change due {money(change)}</p>}</>}
        <Button type="submit" className="primary" disabled={busy}>{busy ? 'Confirming…' : frozen ? 'Retry confirmation' : 'Complete bill'}<ArrowRight size={16} /></Button>
      </form>
    </Modal>}
  </></Localized>
}

