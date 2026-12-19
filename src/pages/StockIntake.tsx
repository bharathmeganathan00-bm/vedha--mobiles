import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Barcode, Camera as CameraIcon, PackagePlus, ScanLine } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { db, errorText, rpc } from '../api'
import Camera from '../Camera'
import { browserId, money, paise, rupees } from '../domain'
import { Button, ErrorLine, Field, Modal, PageHeading } from '../ui'
import { useWorkspace } from '../workspace'
import { Localized, NoTranslate } from '../locale'

type StockTarget = { id: string | null; name: string; rate: number; stock: number }
type StockReceipt = { requestId: string; code: string; cost: number; qty: number; target: StockTarget }

export default function StockIntake() {
  const { shop, staff } = useWorkspace()
  const query = useQueryClient()
  const location = useLocation()
  const receiptKey = 'vedha:stock-receipt:' + shop.id + ':' + staff.user_id
  const [pending, setPending] = useState<StockReceipt | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(receiptKey) ?? 'null') }
    catch { return null }
  })
  const [code, setCode] = useState(() => typeof location.state?.barcode === 'string' ? location.state.barcode : '')
  const [target, setTarget] = useState<StockTarget | null>(null)
  const [cost, setCost] = useState(() => pending ? rupees(pending.cost) : '')
  const [quantity, setQuantity] = useState(() => pending ? String(pending.qty) : '1')
  const [camera, setCamera] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const selected = pending?.target ?? target

  async function lookup(value: string) {
    const barcode = value.trim().toUpperCase()
    if (!barcode || busy || pending) return
    setCode(barcode)
    setBusy(true)
    setError('')
    setNotice('')
    try {
      setTarget(await rpc<StockTarget>('inspect_stock_barcode', { p_shop: shop.id, p_code: barcode }))
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  function clearForm() {
    setTarget(null)
    setCode('')
    setCost('')
    setQuantity('1')
    setError('')
  }

  function clearPending() {
    sessionStorage.removeItem(receiptKey)
    setPending(null)
  }

  async function receive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !selected) return
    setBusy(true)
    setError('')
    try {
      let receipt = pending
      if (!receipt) {
        const qty = Number(quantity)
        const unitCost = paise(cost)
        if (!Number.isSafeInteger(qty) || qty < 1 || qty > 2_147_483_647) throw new Error('Enter a positive whole quantity.')
        if (unitCost > 2_147_483_647) throw new Error('The purchase price is too high.')
        receipt = { requestId: browserId(), code, qty, cost: unitCost, target: selected }
        sessionStorage.setItem(receiptKey, JSON.stringify(receipt))
        setPending(receipt)
      }

      const response = await db().rpc('receive_stock_barcode', {
        p_shop: shop.id, p_code: receipt.code, p_qty: receipt.qty, p_cost: receipt.cost, p_request: receipt.requestId,
      })
      if (response.error) {
        if (response.status >= 400 && response.status < 500) {
          setTarget(receipt.target)
          setCode(receipt.code)
          clearPending()
        }
        throw new Error(response.error.message)
      }
      clearPending()
      clearForm()
      setNotice(receipt.qty + (receipt.qty === 1 ? ' unit' : ' units') + ' received for ' + receipt.target.name + '.')
      await Promise.all(['products','stock','low-stock','report'].map(key => query.invalidateQueries({ queryKey: [key,shop.id] })))
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  return <Localized><>
    <Link to="/stock" className="back-link"><ArrowLeft size={16} /> Stock Management</Link>
    <PageHeading title="Receive by barcode" description="Scan a label to add incoming stock." />
    <section className="panel form-panel stock-intake">
      {notice && <p className="notice" role="status">{notice}</p>}
      <ErrorLine text={error} />
      {selected ? <form className="form-stack" key="receive" onSubmit={event => void receive(event)}>
        <div className="panel-title"><span className="feature-icon"><PackagePlus size={20} /></span><div>
          <h2><NoTranslate>{selected.name}</NoTranslate></h2>
          <p>{money(selected.rate)} selling price · {selected.id ? selected.stock + ' in stock' : 'New stock item'}</p>
        </div></div>
        <div className="form-grid">
          <Field label="Purchase price per unit (₹)"><input autoFocus name="purchase-price" inputMode="decimal" required
            value={cost} disabled={busy || !!pending} onChange={event => setCost(event.target.value)} placeholder="0.00" /></Field>
          <Field label="Quantity"><input name="quantity" type="number" min="1" step="1" max="2147483647" required
            value={quantity} disabled={busy || !!pending} onChange={event => setQuantity(event.target.value)} /></Field>
        </div>
        {pending && !busy && <p className="muted">Receipt confirmation is pending. Retry to check whether these units were received.</p>}
        <div className="row">
          <Button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : pending ? 'Retry receipt' : 'Receive stock'}</Button>
          {!pending && <Button className="quiet" disabled={busy} onClick={clearForm}>Scan another</Button>}
        </div>
      </form> : <form className="form-stack" key="scan" onSubmit={event => { event.preventDefault(); void lookup(code) }}>
        <Field label="Stock barcode"><div className="input-icon"><Barcode size={17} aria-hidden="true" />
          <input autoFocus value={code} disabled={busy} onFocus={event => event.target.select()} onChange={event => setCode(event.target.value)}
            placeholder="Scan or enter a barcode" autoComplete="off" maxLength={120} required
            onKeyDown={event => { if (event.key === 'Tab' && code.trim()) { event.preventDefault(); void lookup(code) } }} />
        </div></Field>
        <div className="row">
          <Button type="submit" className="primary" disabled={busy || !code.trim()}><ScanLine size={17} /> {busy ? 'Looking up…' : 'Look up barcode'}</Button>
          <Button className="quiet" disabled={busy} onClick={() => setCamera(true)}><CameraIcon size={17} /> Use camera</Button>
        </div>
      </form>}
    </section>
    {camera && <Modal title="Scan stock barcode" close={() => setCamera(false)}>
      <Camera onRead={value => { setCamera(false); void lookup(value) }} />
    </Modal>}
  </></Localized>
}
