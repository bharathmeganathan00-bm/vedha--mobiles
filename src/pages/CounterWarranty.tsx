import { useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { errorText, rpc } from '../api'
import { browserId, formatCoverageDate, lineWarranty, normalizeWarrantyIdentifiers, shopDate, warrantyStatus, type CartItem, type WarrantyDetails } from '../domain'
import { Button, Empty, ErrorLine, Field, Modal, Status } from '../ui'
import { useWorkspace } from '../workspace'
import { NoTranslate } from '../locale'

export function WarrantyItemForm({ line, close, save }: {
  line: CartItem; close: () => void; save: (details: WarrantyDetails | null) => void
}) {
  const initial = lineWarranty(line)
  const [start, setStart] = useState(initial?.starts_on ?? shopDate())
  const [error, setError] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const get = (name: string) => String(fields.get(name) ?? '').trim()
    const end = get('expires_on')
    const days = (Date.parse(end) - Date.parse(start)) / 86400000
    if (!Number.isFinite(days) || days < 0 || days > 3650) {
      setError('Choose an end date within 3,650 days of the start date.')
      return
    }
    save(normalizeWarrantyIdentifiers({ starts_on: start, expires_on: end, model: get('model'), variant: get('variant'),
      imei1: get('imei1'), imei2: get('imei2'), serial: get('serial') }))
  }

  return <Modal title={'Warranty for ' + line.snapshot.name} close={close}>
    <ErrorLine text={error} />
    <form className="form-stack" onSubmit={submit}>
      <div className="form-grid">
        <Field label="Coverage starts"><input name="starts_on" type="date" required value={start} onChange={event => setStart(event.target.value)} /></Field>
        <Field label="Coverage ends"><input name="expires_on" type="date" required min={start} defaultValue={initial?.expires_on} /></Field>
        <Field label="Model"><input name="model" maxLength={140} defaultValue={initial?.model || line.snapshot.model} /></Field>
        <Field label="Variant"><input name="variant" maxLength={140} defaultValue={initial?.variant} /></Field>
        {line.mobileId ? <>
          {line.snapshot.imei1 && <Field label="IMEI 1"><input readOnly value={line.snapshot.imei1} /></Field>}
          {line.snapshot.imei2 && <Field label="IMEI 2"><input readOnly value={line.snapshot.imei2} /></Field>}
          {line.snapshot.serial && <Field label="Serial number"><input readOnly value={line.snapshot.serial} /></Field>}
          {[line.snapshot.ram,line.snapshot.storage,line.snapshot.colour].some(Boolean) &&
            <p className="muted">{[line.snapshot.ram,line.snapshot.storage,line.snapshot.colour].filter(Boolean).join(' · ')}</p>}
        </> : <>
          <Field label="IMEI 1"><input name="imei1" inputMode="numeric" pattern="[0-9]{15}" maxLength={15} defaultValue={initial?.imei1} /></Field>
          <Field label="IMEI 2"><input name="imei2" inputMode="numeric" pattern="[0-9]{15}" maxLength={15} defaultValue={initial?.imei2} /></Field>
          <Field label="Serial number"><input name="serial" maxLength={120} defaultValue={initial?.serial} /></Field>
        </>}
      </div>
      {!line.mobileId && <p className="muted">IMEI and serial numbers are optional. Leave them blank for accessories without an identifier.</p>}
      {!line.mobileId && line.qty > 1 && <p className="muted">Entering an IMEI or serial number puts that unit on its own line.</p>}
      <div className="row">
        <Button className="primary" type="submit">Save warranty</Button>
        {initial && <Button className="quiet" onClick={() => save(null)}>Remove coverage</Button>}
      </div>
    </form>
  </Modal>
}

type CounterWarranty = {
  id: string; invoice_number: string; item_name: string; model?: string; variant?: string
  imei1?: string; imei2?: string; serial?: string; starts_on: string; expires_on: string; active: boolean
}

export function CounterWarrantyClaims({ close }: { close: () => void }) {
  const { shop } = useWorkspace()
  const query = useQueryClient()
  const [matches, setMatches] = useState<CounterWarranty[] | null>(null)
  const [selected, setSelected] = useState<CounterWarranty | null>(null)
  const [created, setCreated] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef('')

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const reference = String(new FormData(event.currentTarget).get('reference') ?? '').trim()
    setMatches(null)
    setError('')
    setBusy(true)
    try { setMatches(await rpc<CounterWarranty[]>('find_warranties_at_counter',{ p_shop: shop.id, p_reference: reference })) }
    catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  async function openClaim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || busy) return
    const issue = String(new FormData(event.currentTarget).get('issue') ?? '').trim()
    setError('')
    setBusy(true)
    try {
      setCreated(await rpc<string>('open_warranty_claim_at_counter',{
        p_shop: shop.id, p_warranty: selected.id, p_issue: issue, p_request: request.current,
      }))
      void query.invalidateQueries({ queryKey: ['claims',shop.id] })
    } catch (problem) { setError(errorText(problem)) }
    finally { setBusy(false) }
  }

  return <Modal title="Warranty claims" close={() => { if (!busy) close() }}>
    <ErrorLine text={error} />
    {created ? <p role="status" className="notice">Claim opened. Reference {created.slice(0,8).toUpperCase()}.</p> : selected ?
      <form className="form-stack" onSubmit={event => void openClaim(event)}>
        <p><strong><NoTranslate>{selected.item_name}</NoTranslate></strong> · <NoTranslate>{selected.invoice_number}</NoTranslate></p>
        <Field label="Reported issue"><textarea name="issue" required /></Field>
        <div className="row">
          <Button className="quiet" disabled={busy} onClick={() => { setSelected(null); setError('') }}>Back</Button>
          <Button className="primary" disabled={busy} type="submit">{busy ? 'Opening claim…' : 'Open claim'}</Button>
        </div>
      </form> : <>
        <form className="form-stack" onSubmit={event => void search(event)}>
          <Field label="Invoice number, IMEI or serial"><input name="reference" required maxLength={140} /></Field>
          <Button className="primary" type="submit" disabled={busy}>{busy ? 'Searching…' : 'Find warranty'}</Button>
        </form>
        {matches?.length === 0 && <Empty title="No matching warranty" />}
        {matches?.map(item => {
          const status = warrantyStatus(item)
          return <div className="list-row" key={item.id}>
            <div><strong>{item.item_name}</strong><small>{[item.invoice_number,item.model,item.variant,item.imei1,item.imei2,item.serial].filter(Boolean).join(' · ')}</small>
              <small>{formatCoverageDate(item.starts_on)} to {formatCoverageDate(item.expires_on)}</small></div>
            {status === 'active' ? <Button className="quiet" onClick={() => { request.current = browserId(); setSelected(item) }}>New claim</Button> : <Status value={status} />}
          </div>
        })}
      </>}
  </Modal>
}
