import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'
import InvoiceDocument from '../InvoiceDocument'
import { defaultShop } from '../branding'
import type { Invoice } from '../domain'
import { Localized } from '../locale'

const preview: Invoice = {
  id: '', number: 'PREVIEW', issued_at: new Date().toISOString(), mode: 'inclusive', interstate: false,
  paper: 'A5', status: 'confirmed', shop_snapshot: { ...defaultShop, footer: 'Layout preview only' },
  customer: { name: 'Walk-in', phone: '', address: '', gstin: '' },
  subtotal: 0, discount: 0, tax: 0, total: 0, paid: 0, sales_invoice_items: [], payments: [],
}

export default function BrandPreview() {
  return <Localized><main className="standalone-print">
    <Link className="back-link" to="/"><ArrowLeft size={17} /> Back to Vedha Mobiles</Link>
    <header className="page-heading"><div><h1>Bill header preview</h1><p>Check the original artwork at each supported paper size.</p></div></header>
    <InvoiceDocument invoice={preview} />
  </main></Localized>
}

