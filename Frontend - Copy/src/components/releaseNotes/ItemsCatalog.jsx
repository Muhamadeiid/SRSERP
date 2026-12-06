import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Boxes, Download, FileSpreadsheet, Loader2, Pencil, Plus, Search, Trash2, Upload, X,
} from 'lucide-react'
import {
  createInventoryItem, deleteInventoryItem, downloadInventoryTemplate, exportInventoryItems,
  getInventoryItems, importInventoryItems, updateInventoryItem,
} from '../../services/inventoryItemService'

const CATEGORIES = ['Spare Part', 'Consumable']
const PAGE = 50
const inputClass = 'w-full rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/10'
const labelClass = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-neutral-500'
const errorOf = (err, fallback) => {
  const errors = err.response?.data?.errors
  return errors ? Object.values(errors).flat()[0] : (err.response?.data?.message || fallback)
}

function ItemModal({ item, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({
    category: item?.category || 'Spare Part',
    item_code: item?.item_code || '',
    description: item?.description || '',
    unit: item?.unit || '',
    hrc_part_no: item?.hrc_part_no || '',
    supplier_part_no: item?.supplier_part_no || '',
    site_code: item?.site_code || 'EG1',
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))

  const submit = async event => {
    event.preventDefault()
    setSaving(true); setError('')
    const payload = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() === '' ? null : v.trim()]))
    try {
      onSaved(item ? await updateInventoryItem(item.id, payload) : await createInventoryItem(payload))
    } catch (err) {
      setError(errorOf(err, 'Could not save the item.'))
    } finally {
      setSaving(false)
    }
  }

  const field = (key, label, props = {}) => <label>
    <span className={labelClass}>{label}</span>
    <input className={inputClass} value={form[key]} onChange={e => set(key, e.target.value)} {...props} />
  </label>

  return <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 p-3" onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <form onSubmit={submit} className="w-full max-w-xl rounded-lg bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
        <h2 className="text-lg font-bold text-secondary">{item ? `Edit ${item.item_code}` : 'Add item'}</h2>
        <button type="button" onClick={onClose} className="rounded-md p-2 text-neutral-400 hover:bg-neutral-100" aria-label="Close"><X className="h-5 w-5" /></button>
      </div>
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 sm:col-span-2">{error}</div>}
        <label>
          <span className={labelClass}>Category</span>
          <select className={inputClass} value={form.category} onChange={e => set('category', e.target.value)}>
            {CATEGORIES.map(c => <option key={c}>{c}</option>)}
          </select>
        </label>
        {field('item_code', 'Item code', { required: true, maxLength: 100, placeholder: 'SRSE-001' })}
        <div className="sm:col-span-2">{field('description', 'Item description', { required: true, maxLength: 500 })}</div>
        {field('unit', 'Unit', { maxLength: 50, placeholder: 'EA' })}
        {field('site_code', 'Site code', { maxLength: 50 })}
        {field('hrc_part_no', 'HRC part no.', { maxLength: 255 })}
        {field('supplier_part_no', 'Supplier part no.', { maxLength: 255 })}
      </div>
      <div className="flex justify-end gap-2 border-t border-neutral-200 px-5 py-4">
        <button type="button" onClick={onClose} className="rounded-md border border-neutral-200 px-4 py-2 text-sm font-semibold">Cancel</button>
        <button disabled={saving} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}{item ? 'Save changes' : 'Add item'}
        </button>
      </div>
    </form>
  </div>
}

/** Items master list — what the Release Note item picker suggests. Material Controller only. */
export default function ItemsCatalog() {
  const [items, setItems] = useState([])
  const [counts, setCounts] = useState({})
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState(undefined)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState(null)
  const fileInput = useRef()

  const load = useCallback(() => {
    setLoading(true)
    getInventoryItems()
      .then(result => { setItems(result.data); setCounts(result.counts) })
      .catch(err => { setItems([]); setMessage({ tone: 'error', text: errorOf(err, 'Could not load the items list.') }) })
      .finally(() => setLoading(false))
  }, [])
  useEffect(load, [load])

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase()
    return items.filter(item => (!category || item.category === category)
      && (!term || `${item.item_code} ${item.description} ${item.hrc_part_no || ''} ${item.supplier_part_no || ''}`.toLowerCase().includes(term)))
  }, [items, search, category])
  useEffect(() => setPage(1), [search, category])
  const pages = Math.max(1, Math.ceil(shown.length / PAGE))
  const visible = shown.slice((page - 1) * PAGE, page * PAGE)

  const upload = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBusy('upload'); setMessage(null)
    try {
      const result = await importInventoryItems(file)
      setMessage({
        tone: 'success',
        text: `Uploaded ${file.name}: ${result.created} new, ${result.updated} updated, ${result.unchanged} unchanged`
          + (result.skipped ? `, ${result.skipped} rows skipped (missing code or description)` : '') + '.',
      })
      load()
    } catch (err) {
      setMessage({ tone: 'error', text: errorOf(err, 'Could not upload the file.') })
    } finally {
      setBusy('')
    }
  }

  const run = async (key, action) => {
    setBusy(key)
    try { await action() } catch (err) { setMessage({ tone: 'error', text: errorOf(err, 'Download failed.') }) } finally { setBusy('') }
  }

  const remove = async item => {
    if (!window.confirm(`Delete ${item.item_code} — ${item.description} from the items list?`)) return
    await deleteInventoryItem(item.id)
    load()
  }

  const total = Object.values(counts).reduce((a, b) => a + Number(b), 0)

  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-3">
      {[['All items', '', total], ['Spare parts', 'Spare Part', counts['Spare Part'] ?? 0], ['Consumables', 'Consumable', counts.Consumable ?? 0]].map(([label, key, n]) =>
        <button key={label} onClick={() => setCategory(key)} className={`rounded-lg border bg-white p-4 text-left transition ${category === key ? 'border-primary ring-2 ring-primary/10' : 'border-neutral-200 hover:border-neutral-300'}`}>
          <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{label}</span>
          <strong className="mt-1 block text-2xl text-secondary">{Number(n).toLocaleString()}</strong>
        </button>)}
    </div>

    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-neutral-200 bg-white p-3">
      <label className="relative min-w-64 flex-1">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-neutral-400" />
        <input className={`${inputClass} pl-9`} placeholder="Search code, description, part no…" value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      <input ref={fileInput} type="file" accept=".xlsx,.xls" className="hidden" onChange={upload} />
      <button onClick={() => fileInput.current?.click()} disabled={busy === 'upload'} className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-bold text-white disabled:opacity-60">
        {busy === 'upload' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Upload Excel
      </button>
      <button onClick={() => run('template', downloadInventoryTemplate)} className="inline-flex items-center gap-2 rounded-md border border-neutral-200 px-3 py-2 text-sm font-semibold text-secondary hover:bg-neutral-50">
        {busy === 'template' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}Template
      </button>
      <button onClick={() => run('export', exportInventoryItems)} className="inline-flex items-center gap-2 rounded-md border border-neutral-200 px-3 py-2 text-sm font-semibold text-secondary hover:bg-neutral-50">
        {busy === 'export' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}Export
      </button>
      <button onClick={() => setEditing(null)} className="inline-flex items-center gap-2 rounded-md border border-primary/30 px-3 py-2 text-sm font-bold text-primary hover:bg-primary/5">
        <Plus className="h-4 w-4" />Add item
      </button>
    </div>

    <p className="text-xs text-neutral-500">
      Upload the master list in the same format as SRS-INV-P01-F02 (sheets “Spare Parts Master List” and “Consumables Master List”).
      New codes are added and existing ones updated — nothing is deleted by an upload.
    </p>

    {message && <div className={`flex items-start justify-between gap-3 rounded-md border px-4 py-2 text-sm ${message.tone === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
      <span>{message.text}</span>
      <button onClick={() => setMessage(null)} aria-label="Dismiss"><X className="h-4 w-4" /></button>
    </div>}

    <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
      <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm">
        <thead className="border-b border-neutral-200 bg-neutral-50 text-xs uppercase tracking-wide text-neutral-500"><tr>
          {['Item code', 'Description', 'Category', 'Unit', 'HRC part no.', 'Supplier part no.', ''].map(h => <th key={h} className="px-4 py-3 text-left font-semibold">{h}</th>)}
        </tr></thead>
        <tbody>
          {loading ? <tr><td colSpan="7" className="py-16 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" /></td></tr>
            : visible.length === 0 ? <tr><td colSpan="7" className="py-16 text-center text-neutral-400">
              <Boxes className="mx-auto mb-2 h-8 w-8 text-neutral-300" />
              {items.length ? 'No items match the search' : 'The items list is empty — upload the master list Excel to start'}
            </td></tr>
              : visible.map(item => <tr key={item.id} className="group border-t border-neutral-100 hover:bg-neutral-50">
                <td className="px-4 py-2.5 font-mono text-xs font-bold text-secondary">{item.item_code}</td>
                <td className="px-4 py-2.5">{item.description}</td>
                <td className="px-4 py-2.5"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.category === 'Consumable' ? 'bg-sky-50 text-sky-700' : 'bg-violet-50 text-violet-700'}`}>{item.category}</span></td>
                <td className="px-4 py-2.5">{item.unit || '—'}</td>
                <td className="px-4 py-2.5 text-neutral-600">{item.hrc_part_no || '—'}</td>
                <td className="px-4 py-2.5 text-neutral-600">{item.supplier_part_no || '—'}</td>
                <td className="px-4 py-2.5"><div className="flex justify-end gap-1 opacity-60 group-hover:opacity-100">
                  <button onClick={() => setEditing(item)} title="Edit" className="rounded p-1.5 text-neutral-500 hover:bg-neutral-100"><Pencil className="h-4 w-4" /></button>
                  <button onClick={() => remove(item)} title="Delete" className="rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
                </div></td>
              </tr>)}
        </tbody>
      </table></div>
      {shown.length > PAGE && <div className="flex items-center justify-between border-t border-neutral-100 px-4 py-2 text-xs text-neutral-500">
        <span>{(page - 1) * PAGE + 1}–{Math.min(page * PAGE, shown.length)} of {shown.length}</span>
        <div className="flex gap-1">
          <button disabled={page === 1} onClick={() => setPage(p => p - 1)} className="rounded border border-neutral-200 px-2 py-1 disabled:opacity-40">Previous</button>
          <button disabled={page === pages} onClick={() => setPage(p => p + 1)} className="rounded border border-neutral-200 px-2 py-1 disabled:opacity-40">Next</button>
        </div>
      </div>}
    </div>

    {editing !== undefined && <ItemModal item={editing} onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); load() }} />}
  </div>
}
