import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Search, Tags, Trash2 } from 'lucide-react'
import { allRows, db, errorText, result } from '../api'
import { paise, rupees } from '../domain'
import { useWorkspace } from '../workspace'
import { Button, ErrorLine, Field, Loading, Modal, PageHeading } from '../ui'
import { DataTable } from '../Table'
import { Localized, NoTranslate } from '../locale'

type Spare = {
  id: string
  name: string
  part_number: string
  compatible_models: string[]
  details: string
  category_id: string | null
  quantity: number
  rate: number
  unit_cost: number
  gst_bps: number
}

type SpareCategory = { id: string; name: string }
type SpareForm = Omit<Spare, 'id'> & { id?: string }

const modelsValue = (models: string[]) => models.join('\n')
const categoryLabel = (name: string) => {
  const normalized = name.trim().toLowerCase()
  if (normalized === 'original' || normalized === 'og') return 'OG'
  if (normalized === 'compatible' || normalized === 'comfort') return 'Comfort'
  return name
}

export default function Spares() {
  const { shop, staff } = useWorkspace()
  const query = useQueryClient()
  const spares = useQuery({
    queryKey: ['spares', shop.id],
    queryFn: () => allRows<Spare>('spare_parts', shop.id, '*', 'name'),
  })
  const categories = useQuery({
    queryKey: ['spare-categories', shop.id],
    queryFn: () => allRows<SpareCategory>('spare_part_categories', shop.id, '*', 'name'),
  })
  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [editing, setEditing] = useState<SpareForm | null>(null)
  const [deleting, setDeleting] = useState<Spare | null>(null)
  const [categoryDialog, setCategoryDialog] = useState(false)
  const [categoryName, setCategoryName] = useState('')
  const [editingCategory, setEditingCategory] = useState<SpareCategory | null>(null)
  const [deletingCategory, setDeletingCategory] = useState<SpareCategory | null>(null)
  const [categoryError, setCategoryError] = useState('')
  const [categoryBusy, setCategoryBusy] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const term = search.trim().toLowerCase()
  const filtered = (spares.data ?? []).filter(spare =>
    (selectedCategory === 'all' || spare.category_id === selectedCategory)
    && [spare.name, spare.part_number, spare.details, categories.data?.find(category => category.id === spare.category_id)?.name ?? '',
      ...spare.compatible_models].join(' ').toLowerCase().includes(term))

  function open(spare?: Spare) {
    setError('')
    setEditing(spare ?? { name: '', part_number: '', compatible_models: [], details: '', category_id: null, quantity: 0, rate: 0, unit_cost: 0, gst_bps: 1800 })
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const fields = new FormData(event.currentTarget)
    const read = (key: string) => String(fields.get(key) ?? '').trim()
    const compatibleModels = [...new Set(read('compatible_models').split(/[\n,]+/).map(model => model.trim()).filter(Boolean))]
    try {
      const values = {
        name: read('name'),
        part_number: read('part_number'),
        compatible_models: compatibleModels,
        details: read('details'),
        category_id: read('category_id') || null,
        quantity: Number(read('quantity')),
        rate: paise(read('rate')),
        unit_cost: read('unit_cost') ? paise(read('unit_cost')) : 0,
        gst_bps: paise(read('gst')),
      }
      if (editing?.id) {
        result<{ id: string }>(await db().from('spare_parts').update(values).eq('id', editing.id).eq('shop_id', shop.id).select('id').single())
      } else {
        result(await db().from('spare_parts').insert({ ...values, shop_id: shop.id }))
      }
      setEditing(null)
      await query.invalidateQueries({ queryKey: ['spares', shop.id] })
    } catch (issue) {
      setError(errorText(issue))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!deleting || busy) return
    setBusy(true)
    setError('')
    try {
      result<{ id: string }>(await db().from('spare_parts').delete().eq('id', deleting.id).eq('shop_id', shop.id).select('id').single())
      setDeleting(null)
      await query.invalidateQueries({ queryKey: ['spares', shop.id] })
    } catch (issue) {
      setError(errorText(issue))
    } finally {
      setBusy(false)
    }
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (categoryBusy) return
    const name = categoryName.trim()
    if (!name) return
    setCategoryBusy(true)
    setCategoryError('')
    try {
      if (editingCategory) {
        result(await db().from('spare_part_categories').update({ name }).eq('id', editingCategory.id).eq('shop_id', shop.id).select('id').single())
      } else {
        result(await db().from('spare_part_categories').insert({ shop_id: shop.id, name }).select('id').single())
      }
      setEditingCategory(null)
      setCategoryName('')
      await query.invalidateQueries({ queryKey: ['spare-categories', shop.id] })
    } catch (issue) {
      setCategoryError(errorText(issue))
    } finally {
      setCategoryBusy(false)
    }
  }

  async function removeCategory(category: SpareCategory) {
    if (categoryBusy) return
    setCategoryBusy(true)
    setCategoryError('')
    try {
      const assigned = result<{ id: string }[]>(await db().from('spare_parts').select('id')
        .eq('shop_id', shop.id).eq('category_id', category.id).limit(1))
      if (assigned.length) throw new Error('Move spare parts to another category before deleting this one.')
      result(await db().from('spare_part_categories').delete().eq('id', category.id).eq('shop_id', shop.id).select('id').single())
      setDeletingCategory(null)
      if (selectedCategory === category.id) setSelectedCategory('all')
      await query.invalidateQueries({ queryKey: ['spare-categories', shop.id] })
    } catch (issue) {
      setCategoryError(errorText(issue))
    } finally {
      setCategoryBusy(false)
    }
  }

  return <Localized><>
    <PageHeading title="Spare Parts" description="Manage spare details, compatible phone models, and available quantity." actions={
      <>
        {staff.role === 'owner' && <Button className="quiet" onClick={() => { setCategoryError(''); setCategoryDialog(true) }}><Tags size={17} /> Manage categories</Button>}
        <Button className="primary" onClick={() => open()}><Plus size={17} /> Add spare</Button>
      </>
    } />
    {!editing && !deleting && !categoryDialog && <ErrorLine text={error || spares.error?.message || categories.error?.message} />}
    <div className="spare-category-cards" role="group" aria-label="Filter spare parts by category">
      <button type="button" className="panel spare-category-card" aria-pressed={selectedCategory === 'all'} onClick={() => setSelectedCategory('all')}>
        <span className="feature-icon"><Tags size={18} /></span>
        <span><strong>All spares</strong><small>{spares.data?.length ?? 0} parts</small></span>
      </button>
      {categories.data?.map(category => {
        const count = spares.data?.filter(spare => spare.category_id === category.id).length ?? 0
        return <button type="button" className="panel spare-category-card" key={category.id}
          aria-pressed={selectedCategory === category.id} onClick={() => setSelectedCategory(category.id)}>
          <span className="feature-icon"><Tags size={18} /></span>
          <span><strong><NoTranslate>{categoryLabel(category.name)}</NoTranslate></strong><small>{count} {count === 1 ? 'part' : 'parts'}</small></span>
        </button>
      })}
    </div>
    <div className="panel filter-bar">
      <div className="input-icon"><Search size={16} /><input aria-label="Search spare parts" placeholder="Search spares or compatible models…" value={search} onChange={event => setSearch(event.target.value)} /></div>
    </div>
    {spares.isLoading ? <Loading /> : <DataTable rows={filtered} empty={selectedCategory === 'all' ? 'No spare parts found' : 'No parts in this category'} columns={[
      { label: 'Spare', render: spare => <><strong>{spare.name}</strong>{spare.part_number && <small>{spare.part_number}</small>}</>, sort: spare => spare.name },
      { label: 'Category', render: spare => categories.data?.find(category => category.id === spare.category_id)?.name ?? '—' },
      { label: 'Compatible phone models', render: spare => spare.compatible_models.length ? spare.compatible_models.join(', ') : '—' },
      { label: 'Details', render: spare => spare.details || '—' },
      { label: 'Price', render: spare => rupees(spare.rate) },
      { label: 'Cost', render: spare => rupees(spare.unit_cost) },
      { label: 'GST', render: spare => spare.gst_bps / 100 + '%' },
      { label: 'Quantity', render: spare => spare.quantity, sort: spare => spare.quantity },
      { label: 'Manage', render: spare => <div className="row">
        <Button className="quiet" aria-label={'Edit ' + spare.name} onClick={() => open(spare)}><Pencil size={15} /> Edit</Button>
        <Button className="quiet" aria-label={'Delete ' + spare.name} onClick={() => { setError(''); setDeleting(spare) }}><Trash2 size={15} /> Delete</Button>
      </div> },
    ]} />}
    {editing && <Modal title={editing.id ? 'Edit spare' : 'Add spare'} close={() => { if (!busy) setEditing(null) }} wide>
      <ErrorLine text={error} />
      <form className="form-stack" onSubmit={event => void save(event)}>
        <div className="form-grid">
          <Field label="Spare name"><input name="name" required maxLength={120} defaultValue={editing.name} /></Field>
          <Field label="Part number (optional)"><input name="part_number" maxLength={80} defaultValue={editing.part_number} /></Field>
          <Field label="Category"><select name="category_id" defaultValue={editing.category_id ?? ''}>
            <option value="">Uncategorized</option>
            {categories.data?.map(category => <option key={category.id} value={category.id}><NoTranslate>{category.name}</NoTranslate></option>)}
          </select></Field>
          <Field label="Selling price (₹)"><input name="rate" type="number" min="0.01" step="0.01" required defaultValue={rupees(editing.rate)} /></Field>
          <Field label="Purchase cost (₹, optional)"><input name="unit_cost" type="number" min="0" step="0.01" defaultValue={rupees(editing.unit_cost)} /></Field>
          <Field label="GST (%)"><input name="gst" type="number" min="0" max="100" step="0.01" required defaultValue={rupees(editing.gst_bps)} /></Field>
          <Field label="Quantity in stock"><input name="quantity" type="number" min="0" step="1" required defaultValue={editing.quantity ?? 0} /></Field>
        </div>
        <Field label="Compatible phone models (one per line, or comma-separated)">
          <textarea name="compatible_models" placeholder={'iPhone 13\\n iPhone 14'} defaultValue={modelsValue(editing.compatible_models ?? [])} />
        </Field>
        <Field label="Spare details (optional)"><textarea name="details" maxLength={1000} defaultValue={editing.details} /></Field>
        <Button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save spare'}</Button>
      </form>
    </Modal>}
    {deleting && <Modal title="Delete spare" close={() => { if (!busy) setDeleting(null) }}>
      <ErrorLine text={error} />
      <p>Delete <strong><NoTranslate>{deleting.name}</NoTranslate></strong>? This removes it from the spare inventory.</p>
      <div className="row">
        <Button className="quiet" disabled={busy} onClick={() => setDeleting(null)}>Cancel</Button>
        <Button className="danger" disabled={busy} onClick={() => void remove()}><Trash2 size={16} />{busy ? 'Deleting…' : 'Delete spare'}</Button>
      </div>
    </Modal>}
    {categoryDialog && <Modal title="Manage spare categories" close={() => {
      if (!categoryBusy) { setCategoryDialog(false); setEditingCategory(null); setDeletingCategory(null) }
    }}>
      <ErrorLine text={categoryError || categories.error?.message} />
      <form className="form-stack" onSubmit={event => void saveCategory(event)}>
        <Field label={editingCategory ? 'Rename category' : 'New category name'}>
          <input value={categoryName} onChange={event => setCategoryName(event.target.value)} required maxLength={60} />
        </Field>
        <div className="row">
          <Button className="primary" type="submit" disabled={categoryBusy}>{categoryBusy ? 'Saving…' : editingCategory ? 'Save category' : 'Add category'}</Button>
          {editingCategory && <Button className="quiet" disabled={categoryBusy} onClick={() => { setEditingCategory(null); setCategoryName('') }}>Cancel edit</Button>}
        </div>
      </form>
      {categories.data?.map(category => <div className="list-row" key={category.id}>
        <strong><NoTranslate>{category.name}</NoTranslate></strong>
        {deletingCategory?.id === category.id
          ? <div className="row"><Button className="danger" disabled={categoryBusy} onClick={() => void removeCategory(category)}>Confirm delete</Button>
            <Button className="quiet" disabled={categoryBusy} onClick={() => setDeletingCategory(null)}>Cancel</Button></div>
          : <div className="row">
            <Button className="quiet" aria-label={'Rename ' + category.name} disabled={categoryBusy} onClick={() => { setEditingCategory(category); setCategoryName(category.name); setCategoryError('') }}><Pencil size={15} /> Edit</Button>
            <Button className="quiet" aria-label={'Delete ' + category.name} disabled={categoryBusy} onClick={() => { setDeletingCategory(category); setCategoryError('') }}><Trash2 size={15} /> Delete</Button>
          </div>}
      </div>)}
    </Modal>}
  </></Localized>
}
