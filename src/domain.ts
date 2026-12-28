export type Paper = '58mm' | '80mm' | 'A5' | 'A4'
export type TaxMode = 'none' | 'inclusive' | 'exclusive'
export type BillingType = 'normal' | 'warranty'
export const staffRoles = ['admin','manager','staff'] as const
export type Role = 'owner' | typeof staffRoles[number]
type LegacyRole = 'cashier' | 'technician' | 'inventory' | 'accountant'
export type PaymentMethod = 'Cash' | 'UPI' | 'Card' | 'Bank transfer'
export type Payment = { method: PaymentMethod; amount: number }
export const paymentMethods: PaymentMethod[] = ['Cash', 'UPI', 'Card', 'Bank transfer']
export const paperSizes: Paper[] = ['58mm', '80mm', 'A5', 'A4']
export const taxChoices: { mode: TaxMode; label: string; description: string }[] = [
  { mode: 'none', label: 'Charge 1', description: 'No Tax' },
  { mode: 'inclusive', label: 'Charge 2', description: 'Inclusive GST' },
  { mode: 'exclusive', label: 'Charge 3', description: 'Exclusive GST' },
]

export type Shop = {
  id: string; name: string; phone: string; address: string; gstin: string; email: string; state: string
  paper: Paper; allow_no_tax: boolean; invoice_prefix: string; footer: string
  print_artwork: boolean; use_paper_artwork: boolean; logo_path: string | null
}
export type Staff = { shop_id: string; user_id: string; name: string; role: Role | LegacyRole; active: boolean; deleted_at?: string | null }
export type Category = { id: string; name: string }
export const isPhoneCategory = (name: string) => ['phones','mobile phones'].includes(name.trim().toLowerCase())
export type Customer = { id?: string; name: string; phone: string; address: string; gstin: string }
export const walkIn: Customer = { name: '', phone: '', address: '', gstin: '' }
export type Product = {
  id: string; sku: string; name: string; category_id: string | null; kind: 'quantity' | 'serialized' | 'service'
  brand: string; model: string; description: string; rate: number; gst_bps: number; hsn: string
  stock: number; minimum_stock: number; warranty_days: number; active: boolean
}
export type Mobile = {
  id: string; product_id: string; ram: string; storage: string; colour: string
  rate: number; status: string; created_at: string
}
export type ItemCode = { code: string; kind: string; product_id: string | null; mobile_id: string | null }
export type ItemSnapshot = {
  name: string; sku: string; hsn: string; brand: string; model: string
  compatible_models?: string[]; details?: string; spare_category?: string
  ram?: string; storage?: string; colour?: string; warranty_days: number
  imei1?: string; imei2?: string; serial?: string; repair_number?: string; issue?: string; work_notes?: string
  variant?: string; warranty_start?: string; warranty_end?: string
}
export type WarrantyPeriod = { starts_on: string; expires_on: string }
export type WarrantyDetails = WarrantyPeriod & { model?: string; variant?: string; imei1?: string; imei2?: string; serial?: string }
type CartItemDetails = {
  fromCategoryLabel?: boolean
  categoryName?: string
  mobileId?: string; snapshot: ItemSnapshot; stock: number; kind: Product['kind']
  qty: number; rate: number; gst_bps: number; discount: number
  lineId?: string; warranty?: WarrantyDetails | null
}
export type CartItem = CartItemDetails & (
  { productId: string; sparePartId?: never } | { productId?: never; sparePartId: string }
)
export type InvoiceItem = {
  id: string; product_id: string | null; spare_part_id?: string | null; mobile_id?: string | null; snapshot: ItemSnapshot
  qty: number; rate: number; gst_bps: number; discount: number; taxable: number; tax: number; total: number; returned_qty: number
  superseded?: boolean
}
export type Invoice = {
  id: string; number: string; issued_at: string; customer: Customer; shop_snapshot: Shop
  mode: TaxMode; interstate: boolean; paper: Paper; status: 'confirmed' | 'cancelled'
  billing_type?: BillingType
  subtotal: number; discount: number; tax: number; total: number; paid: number
  sales_invoice_items: InvoiceItem[]; payments: Payment[]; sales_returns?: { amount: number; refunded: number }[]
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
export const money = (paise: number) => inr.format(paise / 100)
export const rupees = (paise: number) => (paise / 100).toFixed(2)
export const paise = (input: string) => {
  if (!/^\d{1,8}(\.\d{0,2})?$/.test(input.trim())) throw new Error('Enter a valid amount with up to two decimal places.')
  return Math.round(Number(input) * 100)
}
export const formatDate = (date: string) => new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
}).format(new Date(date))

const issueTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function invoiceIssueFields(issuedAt: string) {
  const { year, month, day, hour, minute } = Object.fromEntries(
    issueTimeFormatter.formatToParts(new Date(issuedAt)).map(({ type, value }) => [type, value]),
  )
  return { date: year.padStart(4, '0') + '-' + month + '-' + day, time: hour + ':' + minute }
}

export function invoiceIssueTime(original: string, date: string, time: string) {
  const previous = invoiceIssueFields(original)
  if (date === previous.date && time === previous.time) return original
  const next = new Date(date + 'T' + time + ':00+05:30')
  if (!Number.isFinite(next.getTime())) throw new Error('Enter a valid invoice date and time.')
  return next.toISOString()
}
export const shopDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

const coverageDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })
export const formatCoverageDate = (date: string) => coverageDate.format(new Date(date + 'T00:00:00Z'))

export function warrantyStatus(warranty: WarrantyPeriod & { active: boolean }, today = shopDate()) {
  if (!warranty.active) return 'inactive'
  if (today < warranty.starts_on) return 'upcoming'
  return today <= warranty.expires_on ? 'active' : 'expired'
}

export function normalizeWarrantyIdentifiers(details: WarrantyDetails): WarrantyDetails {
  const imei1 = details.imei1?.trim() || undefined
  const second = details.imei2?.trim() || undefined
  const imei2 = second === imei1 ? undefined : second
  const serial = details.serial?.trim().toUpperCase() || undefined
  return { ...details, imei1, imei2, serial: serial === imei1 || serial === imei2 ? undefined : serial }
}

export function lineWarranty(line: CartItem): WarrantyDetails | null {
  if (line.warranty !== undefined) return line.warranty && normalizeWarrantyIdentifiers(line.warranty)
  if (!line.snapshot.warranty_days) return null
  const starts_on = shopDate()
  const end = new Date(starts_on + 'T00:00:00Z')
  end.setUTCDate(end.getUTCDate() + line.snapshot.warranty_days)
  return { starts_on, expires_on: end.toISOString().slice(0,10) }
}

export const browserId = () => globalThis.crypto.randomUUID()

export function validImei(value: string) {
  return /^\d{15}$/.test(value)
}

export function itemTotals(line: Pick<CartItem, 'rate' | 'qty' | 'discount' | 'gst_bps'>, mode: TaxMode) {
  const amount = line.qty * line.rate - line.discount
  if (mode === 'inclusive') {
    const taxable = Math.round(amount * 10000 / (10000 + line.gst_bps))
    return { taxable, tax: amount - taxable, total: amount }
  }
  const tax = mode === 'exclusive' ? Math.round(amount * line.gst_bps / 10000) : 0
  return { taxable: amount, tax, total: amount + tax }
}

export function totals(lines: CartItem[], mode: TaxMode) {
  return lines.reduce((sum, line) => {
    const { taxable, tax, total } = itemTotals(line, mode)
    return { subtotal: sum.subtotal + taxable, tax: sum.tax + tax, total: sum.total + total, discount: sum.discount + line.discount }
  }, { subtotal: 0, tax: 0, total: 0, discount: 0 })
}

export function cartItem(product: Product, mobile?: Mobile, codes: ItemCode[] = []): CartItem {
  return {
    productId: product.id, mobileId: mobile?.id, kind: product.kind,
    stock: mobile ? 1 : product.stock, qty: 1, rate: mobile?.rate ?? product.rate, gst_bps: product.gst_bps, discount: 0,
    snapshot: {
      name: product.name, sku: product.sku, brand: product.brand, model: product.model, hsn: product.hsn,
      warranty_days: product.warranty_days,
      ...(mobile && { ram: mobile.ram, storage: mobile.storage, colour: mobile.colour }),
      ...Object.fromEntries(codes.filter(code => code.kind !== 'barcode').map(code => [code.kind, code.code])),
    },
  }
}

const rights: Record<Role, string[]> = {
  owner: ['*'],
  admin: ['*'],
  manager: ['bill','sales','revise','discount','inventory','purchase','repair','expenses','cash','reports','cost','customers','suppliers','settings'],
  staff: ['bill'],
}
export const can = (role: Staff['role'], action: string) => {
  const permissions = rights[displayRole(role)]
  return permissions.includes('*') || permissions.includes(action)
}

export function displayRole(role: Staff['role']): Role {
  if (role === 'owner' || role === 'admin' || role === 'manager') return role
  return 'staff'
}

