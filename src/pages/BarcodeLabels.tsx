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

const pageWidth = 194
const pageHeight = 281
const labelGap = 2
const pageMargin = 8
const exportDpi = 300

function labelLayout(width: number, height: number) {
  const columns = Math.max(1,Math.floor((pageWidth + labelGap) / (width + labelGap)))
  const rows = Math.max(1,Math.floor((pageHeight + labelGap) / (height + labelGap)))
  return { columns, rows, labelsPerPage: columns * rows }
}

function loadImage(source: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    if (/^https?:/i.test(source)) image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('The shop logo could not be loaded for the PNG sheet.'))
    image.src = source
  })
}

function drawLabel(ctx: CanvasRenderingContext2D, barcode: HTMLCanvasElement, logo: HTMLImageElement, label: Label, shopName: string, x: number, y: number, width: number, height: number) {
  const mm = (pixels: number) => pixels * 25.4 / 96
  const padding = .7
  const left = x + padding
  const innerWidth = width - padding * 2
  const brandFont = mm(6)
  const productFont = mm(6)
  const priceFont = mm(8)
  const codeFont = mm(6)
  const brandHeight = 2.5
  const productHeight = productFont
  const priceHeight = priceFont + mm(2)
  const codeHeight = codeFont * 1.12 + mm(1)
  const barcodeY = y + padding + brandHeight + productHeight + priceHeight
  const barcodeHeight = Math.max(4, height - padding * 2 - brandHeight - productHeight - priceHeight - codeHeight)

  ctx.fillStyle = '#fff'
  ctx.fillRect(x, y, width, height)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, width, height)
  ctx.clip()
  ctx.fillStyle = '#111'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold ' + brandFont + 'px Arial,sans-serif'
  const brandText = shopName
  const brandTextWidth = ctx.measureText(brandText).width
  const logoSize = 2.5
  const brandGap = mm(2)
  const brandWidth = logoSize + brandGap + brandTextWidth
  const brandX = x + (width - brandWidth) / 2
  const logoRatio = Math.min(logoSize / logo.naturalWidth, logoSize / logo.naturalHeight)
  const logoWidth = logo.naturalWidth * logoRatio
  const logoHeight = logo.naturalHeight * logoRatio
  ctx.drawImage(logo, brandX, y + padding + (brandHeight - logoHeight) / 2, logoWidth, logoHeight)
  ctx.fillText(brandText, brandX + logoSize + brandGap + brandTextWidth / 2, y + padding + brandHeight / 2)

  ctx.font = 'bold ' + productFont + 'px Arial,sans-serif'
  ctx.fillText(label.name, x + width / 2, y + padding + brandHeight + productHeight / 2, innerWidth)
  ctx.font = 'bold ' + priceFont + 'px Arial,sans-serif'
  ctx.fillText(money(label.price), x + width / 2, y + padding + brandHeight + productHeight + priceHeight / 2, innerWidth)
  ctx.drawImage(barcode, left, barcodeY, innerWidth, barcodeHeight)

  ctx.font = codeFont + 'px Arial,sans-serif'
  ctx.textBaseline = 'top'
  const codeY = barcodeY + barcodeHeight + mm(1)
  const codeLineHeight = codeFont * 1.12
  let codeLine = ''
  let codeLineIndex = 0
  for (const character of label.code) {
    const candidate = codeLine + character
    if (ctx.measureText(candidate).width > innerWidth && codeLine) {
      ctx.fillText(codeLine, x + width / 2, codeY + codeLineIndex * codeLineHeight, innerWidth)
      codeLine = character
      codeLineIndex += 1
    } else codeLine = candidate
  }
  if (codeLine) ctx.fillText(codeLine, x + width / 2, codeY + codeLineIndex * codeLineHeight, innerWidth)
  ctx.restore()
}

type RegisteredDevice = { id: string; rate: number; item_codes: ItemCode[]; products: Product }

function LabelPreview({ label, shopName, width, height, copies, setCopies, logo, receiveStock = true }: {
  label: Label; shopName: string; width: number; height: number; copies: number; setCopies: (copies: number) => void; logo: string; receiveStock?: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [source, setSource] = useState('')
  const [copiesInput, setCopiesInput] = useState(String(copies))
  const [selectedSheet, setSelectedSheet] = useState(0)
  const [downloadError, setDownloadError] = useState('')
  const [downloading, setDownloading] = useState(false)
  const { code, name, price } = label
  const { columns, labelsPerPage } = labelLayout(width, height)
  const pageCount = Math.ceil(copies / labelsPerPage)

  useEffect(() => {
    if (!canvas.current) return
    JsBarcode(canvas.current, code, { format: 'CODE128', width: 3, height: 72, displayValue: false, margin: 0, marginLeft: 30, marginRight: 30 })
    setSource(canvas.current.toDataURL('image/png'))
  }, [code])

  useEffect(() => {
    setSelectedSheet(current => Math.min(current, pageCount - 1))
  }, [pageCount])

  async function downloadSheet() {
    if (!canvas.current || downloading) return
    setDownloading(true)
    setDownloadError('')
    try {
      const logoImage = await loadImage(logo)
      const sheet = document.createElement('canvas')
      sheet.width = Math.round(210 / 25.4 * exportDpi)
      sheet.height = Math.round(297 / 25.4 * exportDpi)
      const ctx = sheet.getContext('2d')
      if (!ctx) throw new Error('Could not prepare the A4 PNG sheet.')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, sheet.width, sheet.height)
      ctx.scale(exportDpi / 25.4, exportDpi / 25.4)

      const gridWidth = columns * width + (columns - 1) * labelGap
      const startX = pageMargin + (pageWidth - gridWidth) / 2
      const firstLabel = selectedSheet * labelsPerPage
      const labelsOnSheet = Math.min(labelsPerPage, copies - firstLabel)
      for (let index = 0; index < labelsOnSheet; index += 1) {
        const x = startX + (index % columns) * (width + labelGap)
        const y = pageMargin + Math.floor(index / columns) * (height + labelGap)
        drawLabel(ctx, canvas.current, logoImage, label, shopName, x, y, width, height)
      }

      const blob = await new Promise<Blob>((resolve, reject) => {
        sheet.toBlob(result => result ? resolve(result) : reject(new Error('Could not create the A4 PNG sheet.')), 'image/png')
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = code + '-sheet-' + (selectedSheet + 1) + '.png'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (issue) {
      setDownloadError(issue instanceof Error ? issue.message : String(issue))
    } finally {
      setDownloading(false)
    }
  }

  return <Localized><>
    <canvas ref={canvas} hidden />
    <style media="print">{'@page { size: A4 portrait; margin: 8mm; }'}</style>
    <div className="row label-tools">
      <Button className="quiet" disabled={!source || downloading} onClick={() => void downloadSheet()}><Download size={16} /> {downloading ? 'Preparing PNG…' : 'Download A4 PNG'}</Button>
      {pageCount > 1 && <Field label="A4 sheet"><select value={selectedSheet} onChange={event => setSelectedSheet(Number(event.target.value))}>
        {Array.from({ length: pageCount }, (_, index) => <option key={index} value={index}>Sheet {index + 1}</option>)}
      </select></Field>}
      <span className="muted">{labelsPerPage} labels per A4 sheet · {pageCount} {pageCount === 1 ? 'sheet' : 'sheets'}</span>
      <Button className="primary" disabled={!source} onClick={() => window.print()}><Printer size={16} /> Print labels</Button>
      {receiveStock && <Link className="button quiet" to="/stock/receive" state={{ barcode: code }}><PackagePlus size={16} /> Receive stock</Link>}
      <Field label="Copies"><input type="number" min="1" max="100" value={copiesInput}
        onChange={event => {
          const input = event.target.value
          setCopiesInput(input)
          const value = Number(input)
          if (input && Number.isFinite(value) && value >= 1) setCopies(Math.min(100,Math.trunc(value)))
        }}
        onBlur={() => {
          const value = Number(copiesInput)
          const normalized = copiesInput && Number.isFinite(value) && value >= 1 ? Math.min(100,Math.trunc(value)) : copies
          setCopies(normalized)
          setCopiesInput(String(normalized))
        }} /></Field>
    </div>
    <ErrorLine text={downloadError} />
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
