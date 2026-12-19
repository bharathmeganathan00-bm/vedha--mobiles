import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ReceiptText, Save, Trash2, UserPlus } from 'lucide-react'
import { db, errorText, result, rpc } from '../api'
import { defaultShop, suppliedBillHeader } from '../branding'
import { browserId, displayRole, paperSizes, staffRoles, type Staff } from '../domain'
import { Button, ErrorLine, Field, Loading, Modal, PageHeading, Status } from '../ui'
import { DataTable } from '../Table'
import { useWorkspace } from '../workspace'
import { Localized, NoTranslate, useLanguage } from '../locale'

export default function Settings({ staffPage }: { staffPage?: boolean }) {
  const { language, setLanguage, t } = useLanguage()
  const { shop, staff, logo } = useWorkspace()
  const query = useQueryClient()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [creatingStaff, setCreatingStaff] = useState(false)
  const [edit, setEdit] = useState<Staff | null>(null)
  const [pendingDeletion, setPendingDeletion] = useState<Staff | null>(null)
  const [showArtwork, setShowArtwork] = useState(shop.print_artwork)
  const teamKey = ['staff',shop.id] as const
  const team = useQuery({
    queryKey: teamKey, enabled: !!staffPage,
    queryFn: async () => result<Staff[]>(await db().from('staff_members').select('*').eq('shop_id',shop.id).order('name')),
  })

  function closeDeletion() {
    if (busy) return
    setPendingDeletion(null)
    setError('')
  }

  async function deleteStaff() {
    if (busy || !pendingDeletion) return
    setBusy(true)
    setError('')
    setNotice('')
    const userId = pendingDeletion.user_id
    try {
      const deletedAt = await rpc<string>('delete_staff',{ p_shop: shop.id, p_user: userId })
      query.setQueryData<Staff[]>(teamKey, members => members?.map(member => member.user_id === userId
        ? { ...member, active: false, deleted_at: deletedAt }
        : member))
      setPendingDeletion(null)
      setNotice('User deleted from this shop.')
      await query.invalidateQueries({ queryKey: teamKey })
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  async function submit(event: FormEvent<HTMLFormElement>, action: 'settings' | 'create' | 'edit') {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    const fields = new FormData(event.currentTarget)
    try {
      if (action === 'settings') {
        const file = fields.get('logo')
        let logoPath = fields.has('reset_logo') ? null : shop.logo_path
        if (file instanceof File && file.size) {
          if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 2097152) throw new Error('Choose a PNG, JPEG or WebP image up to 2 MB.')
          logoPath = shop.id + '/' + browserId()
          result(await db().storage.from('shop-branding').upload(logoPath,file))
        }
        const details = Object.fromEntries(['name','address','phone','gstin','email','state','paper','invoice_prefix','footer'].map(field => [field,String(fields.get(field) ?? '').trim()]))
        if (showArtwork && ['address','phone','gstin'].some(key => details[key] !== defaultShop[key as 'address' | 'phone' | 'gstin'])) {
          throw new Error('Use the editable header to print a different address, phone number or GSTIN.')
        }
        result(await db().from('shops').update({
          ...details, logo_path: logoPath, print_artwork: showArtwork, allow_no_tax: fields.has('allow_no_tax'),
          use_paper_artwork: fields.has('use_paper_artwork'),
        }).eq('id',shop.id))
      } else if (action === 'create') {
        const response = await db().functions.invoke<{ ok?: boolean; user_id?: string }>('create-staff', { body: {
          shop: shop.id, name: fields.get('name'), email: fields.get('email'),
          password: fields.get('password'), role: fields.get('role'),
        } })
        if (response.error) {
          const detail = await response.error.context?.json?.().catch(() => null)
          throw new Error(detail?.error || response.error.message)
        }
        if (response.data?.ok !== true || !response.data.user_id) {
          await query.invalidateQueries({ queryKey: ['staff',shop.id] })
          throw new Error('The deployed create-staff function did not confirm shop access. Check Staff Management before retrying and deploy the latest function.')
        }
        setCreatingStaff(false)
      } else if (edit) {
        await rpc('change_staff',{ p_shop: shop.id, p_user: edit.user_id, p_role: fields.get('role'), p_active: fields.has('active') })
        setEdit(null)
      }
      await query.invalidateQueries()
      setNotice(action === 'create' ? 'Staff account created. They can sign in now.' : 'Changes saved.')
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }

  if (staffPage) return <Localized><>
    <PageHeading title="Staff Management" description="Create staff accounts and manage workspace access." actions={
      <Button className="primary" disabled={busy} onClick={() => { setError(''); setNotice(''); setCreatingStaff(true) }}>
        <UserPlus size={16} /> Create staff account
      </Button>
    } />
    {!creatingStaff && !edit && !pendingDeletion && <ErrorLine text={error || team.error?.message} />}
    {notice && <p role="status" className="notice">{notice}</p>}
    {team.isLoading ? <Loading /> : <DataTable rows={(team.data ?? []).filter(member => !member.deleted_at).map(member => ({ ...member, id: member.user_id }))} columns={[
      { label: 'Name', render: member => member.name, sort: member => member.name },
      { label: 'Role', render: member => <Status value={displayRole(member.role)} /> },
      { label: 'Access', render: member => <Status value={member.active ? 'active' : 'inactive'} /> },
      { label: 'Manage', render: member => member.role !== 'owner' && member.user_id !== staff.user_id && (staff.role === 'owner' || member.role !== 'admin') &&
        <div className="row">
          <Button className="quiet" disabled={busy} onClick={() => { setError(''); setEdit(member) }}>Edit access</Button>
          <Button className="danger" disabled={busy} onClick={() => { setError(''); setNotice(''); setPendingDeletion(member) }}>
            <Trash2 size={15} /> Delete user
          </Button>
        </div> },
    ]} />}
    {pendingDeletion && <Modal title="Delete user?" close={closeDeletion}>
      <p><strong><NoTranslate>{pendingDeletion.name}</NoTranslate></strong> will lose access to this shop. Their invoices and repair history will be kept.</p>
      <ErrorLine text={error} />
      <div className="row">
        <Button className="quiet" autoFocus disabled={busy} onClick={closeDeletion}>Cancel</Button>
        <Button className="danger" disabled={busy} onClick={() => void deleteStaff()}>{busy ? 'Deleting…' : 'Delete user'}</Button>
      </div>
    </Modal>}
    {(creatingStaff || edit) && <Modal title={creatingStaff ? 'Create staff account' : 'Edit ' + edit?.name} close={() => {
      if (busy) return
      setCreatingStaff(false)
      setEdit(null)
      setError('')
    }}>
      {creatingStaff && <p className="muted">Staff can sign in immediately with this email and password.</p>}
      <ErrorLine text={error} />
      <form className="form-stack" aria-busy={busy} onSubmit={event => void submit(event,creatingStaff ? 'create' : 'edit')}>
        {creatingStaff && <>
          <Field label="Full name"><input name="name" autoComplete="off" maxLength={140} required disabled={busy} /></Field>
          <Field label="Email address"><input name="email" type="email" autoComplete="off" maxLength={250} required disabled={busy} /></Field>
          <Field label="Password"><input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={72} placeholder="At least 8 characters" required disabled={busy} /></Field>
        </>}
        <Field label="Role"><select name="role" defaultValue={edit ? displayRole(edit.role) : 'staff'} disabled={busy}>
          {staffRoles.filter(role => role !== 'admin' || staff.role === 'owner').map(role => <option key={role} value={role}>{role[0].toUpperCase() + role.slice(1)}</option>)}
        </select></Field>
        {edit && <label className="check"><input type="checkbox" name="active" defaultChecked={edit.active} disabled={busy} /> Active account</label>}
        <Button className="primary" type="submit" disabled={busy}>{creatingStaff ? (busy ? 'Creating account…' : 'Create account') : 'Save access'}</Button>
      </form>
    </Modal>}
  </></Localized>

  return <Localized><>
    <PageHeading title="Settings" description="Manage shop details and invoice branding."
      actions={<Link to="/bill-preview" className="button quiet"><ReceiptText size={16} /> View original header</Link>} />
    <ErrorLine text={error} />{notice && <p className="notice" role="status">{notice}</p>}
    <section className="panel form-panel language-panel">
      <h2>{t('Language')}</h2>
      <p>{t('Choose the language used across the app and invoices.')}</p>
      <div className="row" role="group" aria-label={t('Application language')}>
        <Button className={language === 'en' ? 'primary' : 'quiet'} aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>English</Button>
        <Button className={language === 'hi' ? 'primary' : 'quiet'} aria-pressed={language === 'hi'} onClick={() => setLanguage('hi')}>हिन्दी</Button>
      </div>
    </section>
    <form className="settings-layout" onSubmit={event => void submit(event,'settings')}>
      <section className="panel form-panel form-stack">
        <h2>Shop details</h2>
        <div className="form-grid">{(['name','phone','email','gstin','state','invoice_prefix'] as const).map(key => <Field key={key}
          label={{ name: 'Shop name', phone: 'Phone', email: 'Email', gstin: 'GSTIN', state: 'State', invoice_prefix: 'Invoice prefix' }[key]}>
          <input name={key} defaultValue={shop[key]} required={['name','state','invoice_prefix'].includes(key)} type={key === 'email' ? 'email' : 'text'} />
        </Field>)}</div>
        <Field label="Address"><textarea name="address" defaultValue={shop.address} /></Field>
        <Field label="Invoice footer"><textarea name="footer" defaultValue={shop.footer} /></Field>
        <Field label="Default paper"><select name="paper" defaultValue={shop.paper}>{paperSizes.map(paper => <option key={paper}>{paper}</option>)}</select></Field>
        <label className="check"><input type="checkbox" name="allow_no_tax" defaultChecked={shop.allow_no_tax} /> Enable Charge 1 for eligible non-GST sales</label>
        <Button className="primary" type="submit" disabled={busy}><Save size={16} /> {busy ? 'Saving…' : 'Save settings'}</Button>
      </section>
      <section className="panel form-panel form-stack">
        <h2>Brand assets</h2>
        <div className="logo-frame"><img src={logo} alt="Current Vedha Mobiles logo" /></div>
        <Field label="Upload shop logo"><input type="file" name="logo" accept="image/png,image/jpeg,image/webp" /></Field>
        {shop.logo_path && <label className="check"><input type="checkbox" name="reset_logo" /> Restore original logo</label>}
        <label className="check"><input type="checkbox" checked={showArtwork} onChange={event => setShowArtwork(event.target.checked)} /> Use original bill header</label>
        {showArtwork && <><img className="settings-artwork" src={suppliedBillHeader} alt="Original Vedha Mobile Service bill header" />
          <label className="check"><input type="checkbox" name="use_paper_artwork" defaultChecked={shop.use_paper_artwork} /> Use the original paper-specific variants when available</label></>}
      </section>
    </form>
  </></Localized>
}

