import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { Barcode, Download, IndianRupee, PackagePlus, Printer } from 'lucide-react'
import JsBarcode from 'jsbarcode'
import { allRows, db, errorText, result } from '../api'
import { categoryLabelCode, readCategoryLabel, resolveLabelCategory } from '../categoryLabels'
import { isPhoneCategory, money, paise, type Category, type ItemCode, type Product } from '../domain'
import { Button, Empty, ErrorLine, Field, Loading, PageHeading } from '../ui'
import { useWorkspace } from '../workspace'
import { Localized, NoTranslate } from '../locale'

const sizes = [[25,15],[30,15],[40,20],[50,25],[50,30]]
type Label = { code: string; name: string; price: number }

type RegisteredDevice = { id: string; rate: number; item_codes: ItemCode[]; products: Product }

function LabelPreview({ label, shopName, width, height, copies, setCopies, logo, receiveStock = true }: {
  label: Label; shopName: string; width: number; height: number; copies: number; setCopies: (copies: number) => void; logo: string; receiveStock?: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [source, setSource] = useState('')
  const { code, name, price } = label
  const pageWidth = 194
  const pageHeight = 281
  const gap = 2
  const columns = Math.max(1,Math.floor((pageWidth + gap) / (width + gap)))
  const rows = Math.max(1,Math.floor((pageHeight + gap) / (height + gap)))
  const labelsPerPage = columns * rows
  const pageCount = Math.ceil(copies / labelsPerPage)

  useEffect(() => {
    if (!canvas.current) return
    JsBarcode(canvas.current, code, { format: 'CODE128', width: 3, height: 72, displayValue: false, margin: 0, marginLeft: 30, marginRight: 30 })
    setSource(canvas.current.toDataURL('image/png'))
  }, [code])

  return <Localized><>
    <canvas ref={canvas} hidden />
    <style media="print">{'@page { size: A4 portrait; margin: 8mm; }'}</style>
    <div className="row label-tools">
      {source && <a className="button quiet" href={source} download={code + '.png'}><Download size={16} /> Barcode PNG</a>}
      <Button className="primary" disabled={!source} onClick={() => window.print()}><Printer size={16} /> Print labels</Button>
      {receiveStock && <Link className="button quiet" to="/stock/receive" state={{ barcode: code }}><PackagePlus size={16} /> Receive stock</Link>}
      <Field label="Copies"><input type="number" min="1" max="100" value={copies}
        onChange={event => {
          const value = Number(event.target.value)
          setCopies(Number.isFinite(value) ? Math.max(1,Math.min(100,Math.trunc(value))) : 1)
        }} /></Field>
    </div>
    <div className="label-sheet">
      {Array.from({ length: pageCount }, (_, pageIndex) => <div key={pageIndex} className="label-sheet-page" style={{
        gridTemplateColumns: 'repeat(' + columns + ', ' + width + 'mm)',
        gridAutoRows: height + 'mm',
      }}>
        {Array.from({ length: Math.min(labelsPerPage,copies - pageIndex * labelsPerPage) }, (_, index) => <div key={index} className="barcode-label" style={{ width: width + 'mm', height: height + 'mm' }}>
          <div className="barcode-brand">
            <img className="barcode-logo" src={logo} alt="" />
            <NoTranslate><strong className="barcode-shop">{shopName}</strong></NoTranslate>
          </div>
          <NoTranslate><strong className="barcode-product" title={name}>{name}</strong></NoTranslate>
          <strong className="barcode-price">{money(price)}</strong>
          {source && <img className="barcode-image" src={source} alt={'Barcode ' + code} />}
          <small>{code}</small>
        </div>)}
      </div>)}
    </div>
  </></Localized>
}

export default function BarcodeLabels() {
  const { shop, logo } = useWorkspace()
  const { id: deviceId } = useParams()
  const [categoryId, setCategoryId] = useState('')
  const [price, setPrice] = useState('')
  const [label, setLabel] = useState<Label | null>(null)
  const [size, setSize] = useState('3')
  const [customSize, setCustomSize] = useState([50,25])
  const [copies, setCopies] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const categories = useQuery({
    queryKey: ['categories',shop.id], enabled: !deviceId,
    queryFn: () => allRows<Category>('categories',shop.id,'*','name'),
  })
  const device = useQuery({
    queryKey: ['device-barcode',shop.id,deviceId], enabled: !!deviceId,
    queryFn: async () => result<RegisteredDevice | null>(await db().from('mobile_units')
      .select('*,item_codes(code,kind),products!inner(*)').eq('shop_id',shop.id).eq('id',deviceId!).maybeSingle()),
  })
  const [width,height] = size === 'custom' ? customSize : sizes[Number(size)]
  const labelCategories = (categories.data ?? []).filter(category => !isPhoneCategory(category.name))

  if (deviceId) {
    const barcode = device.data?.item_codes.find(code => code.kind === 'barcode')?.code
    if (device.isLoading) return <Loading />
    if (device.error) return <Localized><><PageHeading title="Device barcode" description="Print a unique barcode for this phone." /><ErrorLine text={device.error.message} /></></Localized>
    if (!device.data) return <Localized><><PageHeading title="Device barcode" description="Print a unique barcode for this phone." /><Empty title="Device unavailable" /></></Localized>
    return <Localized><>
      <PageHeading title="Device barcode" description={'Print a unique scan label for ' + device.data.products.name + '.'} />
      {barcode
        ? <section className="panel form-panel label-preview" aria-label="Device barcode preview">
          <LabelPreview key={barcode} label={{ code: barcode, name: device.data.products.name, price: device.data.rate }}
            shopName={shop.name} width={50} height={30} copies={copies} setCopies={setCopies} logo={logo} receiveStock={false} />
        </section>
        : <ErrorLine text="This device has no barcode yet. Apply the device barcode migration and reload the page." />}
    </></Localized>
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setLabel(null)
    try {
      const entries = labelCategories
      const category = entries.find(entry => entry.id === categoryId)
      if (!category) throw new Error('Select a category.')
      const rate = paise(price)
      const code = categoryLabelCode(category.id, rate)
      const decoded = readCategoryLabel(code)
      if (!decoded || resolveLabelCategory(entries, decoded.key)?.id !== category.id) throw new Error('This category cannot be encoded.')

      const [barcode, sku] = await Promise.all([
        db().from('item_codes').select('code').eq('shop_id',shop.id).eq('code',code).maybeSingle(),
        db().from('products').select('sku').eq('shop_id',shop.id).eq('sku',code).maybeSingle(),
      ])
      const hasBarcode = result(barcode)
      const hasSku = result(sku)
      if (hasBarcode || hasSku) throw new Error('This code is already assigned to a product or device. Use its existing barcode.')
      setLabel({ code, name: category.name, price: rate })
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  return <Localized><>
    <PageHeading title="Barcode Labels" description="Choose a category and enter a selling price to print a label." />
    <div className="settings-layout">
      <section className="panel form-panel form-stack label-settings">
        <form className="form-stack" onSubmit={event => void generate(event)}>
          <div className="field">
            <label htmlFor="label-category">Category</label>
            <select id="label-category" required value={categoryId} disabled={busy || categories.isLoading}
              onChange={event => { setCategoryId(event.target.value); setLabel(null); setError('') }}>
              <option value="">{categories.isLoading ? 'Loading categories…' : 'Select category'}</option>
              {labelCategories.map(category => <option key={category.id} value={category.id}><NoTranslate>{category.name}</NoTranslate></option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="label-price">Selling price</label>
            <div className="input-icon"><IndianRupee size={16} aria-hidden="true" />
              <input id="label-price" required inputMode="decimal" value={price} disabled={busy || !categoryId} placeholder="0.00"
                onChange={event => { setPrice(event.target.value); setLabel(null); setError('') }} />
            </div>
          </div>
          {labelCategories.length === 0 && !categories.isLoading && <p className="muted">Barcode labels are for non-phone categories. Register individual phones in Mobile Inventory.</p>}
          <ErrorLine text={error || categories.error?.message} />
          <Button type="submit" className="primary" disabled={busy || !categoryId || !price.trim()}>
            <Barcode size={17} /> {busy ? 'Generating…' : 'Generate label'}
          </Button>
        </form>
        {label && <details className="label-options">
          <summary>Print options</summary>
          <div className="form-stack">
            <div className="form-grid">
              <Field label="Label size"><select value={size} onChange={event => setSize(event.target.value)}>
                {sizes.map(([w,h],index) => <option key={w + ':' + h} value={index}>{w} × {h} mm</option>)}
                <option value="custom">Custom</option>
              </select></Field>
            </div>
            {size === 'custom' && <div className="form-grid">{customSize.map((value,index) => <Field key={index} label={index ? 'Height (mm)' : 'Width (mm)'}>
              <input type="number" min={index ? '12' : '25'} max="100" value={value}
                onChange={event => setCustomSize(current => current.map((dimension,i) => i === index ? Math.min(100,Math.max(index ? 12 : 25,Number(event.target.value))) : dimension))} />
            </Field>)}</div>}
          </div>
        </details>}
      </section>
      <section className="panel form-panel label-preview" aria-label="Label preview">
        {label ? <LabelPreview key={label.code} label={label} shopName={shop.name} width={width} height={height} copies={copies} setCopies={setCopies} logo={logo} />
          : <Empty title="Label preview" message="Generate a label to preview and print it." />}
      </section>
    </div>
  </></Localized>
}
