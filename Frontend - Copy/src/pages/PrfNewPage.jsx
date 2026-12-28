import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Plus, Trash2, Loader2, CheckCircle, X, FileText, Image as ImageIcon, Upload, Pencil,
  ChevronDown, ChevronUp, Zap, CalendarClock,
} from 'lucide-react'
import { createPrf, getPrf, updatePrf, MATERIAL_CATEGORIES } from '../services/prfService'
import { PRF_TEMPLATES } from '../utils/prfTemplates'

const today = () => new Date().toISOString().slice(0, 10)
const MAX_NOTES_IMAGES = 6
const NOTES_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const readAsDataUrl = file => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result)
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(file)
})
const INPUT = 'w-full px-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg outline-none focus:border-primary transition-colors'
const DELIVERY_LOCATIONS = ['Ganz depot', 'Tura workshop', 'Kozzika', 'Katamya']
const EHS_REQUIREMENTS = ['SDS', 'No EHS Required']
const LEGACY_DELIVERY_LOCATIONS = {
  Ganz: 'Ganz depot',
  Tura: 'Tura workshop',
  Kattamya: 'Katamya',
}

const EMPTY_ITEM = {
  description: '',
  technical_specifications: '',
  quantity: '',
  unit: 'pcs',
  ehs_requirements: 'No EHS Required',
  required_by_date: '',
}

export default function PrfNewPage() {
  const { user } = useSelector(s => s.auth)
  const navigate = useNavigate()
  const { id } = useParams()
  const isEditing = Boolean(id)
  // ?reschedule=ID — submit a rescheduled PRF again, starting from its content
  const [searchParams] = useSearchParams()
  const rescheduleFromId = isEditing ? null : searchParams.get('reschedule')
  const duplicateId = isEditing ? null : searchParams.get('duplicate')
  const sourceId = id || rescheduleFromId || duplicateId
  const [rescheduledFrom, setRescheduledFrom] = useState(null)

  const canSetPrfNumber = user?.role === 'admin' || ['procurement', 'purchasing'].includes(user?.role)

  const [form, setForm] = useState({
    prf_number: '',
    date: today(),
    delivery_location: '',
    delivery_contact:  '',
    requester_phone:   user?.mobile_number ?? '',
    requester_email:   user?.company_email ?? '',
    notes: '',
    notes_images: [],                               // base64 data-URIs (optional)
    material_category: [],
    items: [ { ...EMPTY_ITEM }, { ...EMPTY_ITEM }, { ...EMPTY_ITEM } ],   // start with 3 rows
  })
  const [saving, setSaving]         = useState(false)
  const [submitted, setSubmitted]   = useState(null)
  const [err, setErr]               = useState('')
  const [templatesOpen, setTemplatesOpen] = useState(true)
  const [addedTemplates, setAddedTemplates] = useState(new Set())
  const [loading, setLoading] = useState(Boolean(sourceId))
  const [editingRequester, setEditingRequester] = useState(null)
  const [otherCategory, setOtherCategory] = useState('')

  useEffect(() => {
    if (!sourceId) return
    let active = true
    getPrf(sourceId)
      .then(res => {
        const prf = res?.data
        if (!active || !prf) return
        if (rescheduleFromId) {
          if (prf.status !== 'rescheduled' || prf.resubmission || String(prf.requested_by) !== String(user?.id)) {
            navigate(`/purchase-request/${prf.id}`, { replace: true })
            return
          }
          setRescheduledFrom(prf)
        }
        const isRequester = String(prf.requested_by) === String(user?.id)
          && prf.status === 'pending_material'
          && (prf.approvals ?? []).length === 0
        const permissions = Array.isArray(user?.permissions) ? user.permissions : []
        const canStageEdit = user?.role === 'admin'
          ? ['pending_material', 'pending_procurement', 'pending_ehs', 'pending_depot'].includes(prf.status)
          : (['procurement', 'purchasing', 'depot_manager'].includes(user?.role) && !['rejected', 'cancelled', 'rescheduled'].includes(prf.status))
            || (prf.status === 'pending_material' && permissions.includes('prf.approve_material'))
            || (prf.status === 'pending_procurement' && permissions.includes('prf.approve_procurement'))
            || (prf.status === 'pending_depot' && permissions.includes('prf.approve_depot'))
        if (!rescheduleFromId && !duplicateId && !isRequester && !canStageEdit) {
          navigate(`/purchase-request/${prf.id}`, { replace: true })
          return
        }
        setEditingRequester(duplicateId ? null : (prf.requester ?? null))
        const categories = Array.isArray(prf.material_category) ? prf.material_category : []
        const customCategory = categories.find(cat => !MATERIAL_CATEGORIES.includes(cat)) ?? ''
        setOtherCategory(customCategory)
        setForm({
          prf_number: rescheduleFromId || duplicateId ? '' : (prf.prf_number ?? ''),
          // A rescheduled PRF starts from the suggested date; the requester can change it
          date: String(duplicateId ? today() : (rescheduleFromId ? (prf.reschedule_date ?? today()) : prf.date) ?? '').slice(0, 10),
          delivery_location: LEGACY_DELIVERY_LOCATIONS[prf.delivery_location] ?? prf.delivery_location ?? '',
          delivery_contact: prf.delivery_contact ?? '',
          requester_phone: duplicateId ? (user?.mobile_number ?? '') : (prf.requester_phone ?? ''),
          requester_email: duplicateId ? (user?.company_email ?? '') : (prf.requester_email ?? user?.company_email ?? ''),
          notes: prf.notes ?? '',
          notes_images: duplicateId ? [] : (prf.notes_images?.length ? prf.notes_images : (prf.notes_image ? [prf.notes_image] : [])),
          material_category: categories.map(cat => cat === customCategory ? 'Others' : cat),
          items: (prf.items ?? []).map(item => ({
            ...(duplicateId ? {} : { id: item.id }),
            description: item.description ?? '',
            technical_specifications: item.technical_specifications ?? '',
            quantity: String(item.quantity ?? ''),
            unit: item.unit ?? 'pcs',
            ehs_requirements: item.ehs_requirements === 'SDS' ? 'SDS' : 'No EHS Required',
            required_by_date: duplicateId ? '' : (item.required_by_date ? String(item.required_by_date).slice(0, 10) : ''),
          })),
        })
      })
      .catch(e => setErr(e.message || 'Failed to load purchase request'))
      .finally(() => active && setLoading(false))
    return () => { active = false }
  }, [sourceId, rescheduleFromId, duplicateId, navigate, user?.company_email, user?.mobile_number, user?.id, user?.role, user?.permissions])

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const addTemplateItem = (tpl) => {
    const key = tpl.description
    setForm(f => {
      // Replace the first fully-empty row, otherwise append
      const emptyIdx = f.items.findIndex(it => !it.description.trim())
      const newItem = {
        ...EMPTY_ITEM,
        ...tpl,
        quantity: String(tpl.quantity),
        ehs_requirements: 'No EHS Required',
      }
      const items = emptyIdx >= 0
        ? f.items.map((it, i) => i === emptyIdx ? newItem : it)
        : [...f.items, newItem]
      return { ...f, items }
    })
    setAddedTemplates(prev => new Set(prev).add(key))
  }

  const toggleCat = (cat) => {
    setAddedTemplates(new Set())   // reset so templates can be re-added after category change
    setForm(f => ({
      ...f,
      material_category: f.material_category.includes(cat)
        ? f.material_category.filter(c => c !== cat)
        : [...f.material_category, cat],
    }))
  }

  const updateItem = (idx, k, v) => setForm(f => ({
    ...f,
    items: f.items.map((it, i) => i === idx ? { ...it, [k]: v } : it),
  }))

  const addRow    = ()   => setForm(f => ({ ...f, items: [...f.items, { ...EMPTY_ITEM }] }))
  const removeRow = (i)  => setForm(f => ({
    ...f,
    items: f.items.length > 1 ? f.items.filter((_, idx) => idx !== i) : f.items,
  }))

  // ── Notes images upload (files → base64 data-URIs) ───────────────────────
  const handleNotesImages = async (e) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return
    const room = MAX_NOTES_IMAGES - form.notes_images.length
    if (files.length > room) {
      alert(`You can attach up to ${MAX_NOTES_IMAGES} images`)
      return
    }
    if (files.some(file => !NOTES_IMAGE_TYPES.includes(file.type))) {
      alert('Please upload PNG, JPG, WEBP or GIF images')
      return
    }
    if (files.some(file => file.size > 2 * 1024 * 1024)) {
      alert('Each image must be smaller than 2MB')
      return
    }
    const added = await Promise.all(files.map(readAsDataUrl))
    setForm(f => ({ ...f, notes_images: [...f.notes_images, ...added].slice(0, MAX_NOTES_IMAGES) }))
  }
  const removeNotesImage = (index) => setForm(f => ({ ...f, notes_images: f.notes_images.filter((_, i) => i !== index) }))

  const submit = async (e) => {
    e.preventDefault()
    setErr('')

    // Trim empty rows (any row whose description is blank)
    const items = form.items
      .filter(it => (it.description || '').trim() !== '')
      .map(it => ({
        ...it,
        quantity: parseFloat(it.quantity) || 0,
      }))

    if (items.length === 0) {
      setErr('Please add at least one item with a description')
      return
    }
    if (form.material_category.length === 0) {
      setErr('Please select at least one Material Category')
      return
    }
    if (form.material_category.includes('Others') && !otherCategory.trim()) {
      setErr('Please enter the custom Material Category')
      return
    }

    setSaving(true)
    try {
      const payload = {
        ...form,
        material_category: form.material_category.map(cat => cat === 'Others' ? otherCategory.trim() : cat),
        items,
      }
      if (!payload.prf_number?.trim()) delete payload.prf_number
      if (rescheduledFrom) payload.rescheduled_from_id = rescheduledFrom.id
      const res = isEditing ? await updatePrf(id, payload) : await createPrf(payload)
      setSubmitted(res?.data ?? null)
      setTimeout(() => {
        navigate(`/purchase-request/${res?.data?.id}`)
      }, isEditing ? 300 : 900)
    } catch (e2) {
      setErr(e2.message || 'Failed to submit PRF')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center py-32"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
  }

  return (
    <div className="w-full p-4 sm:p-6 lg:p-7 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-secondary-700 flex items-center gap-2">
            <FileText className="w-5 h-5 text-primary" />
            {isEditing ? 'Edit Purchase Request' : 'New Purchase Request'}
          </h1>
          <p className="text-sm text-neutral-400 mt-0.5">{isEditing ? 'Update this request during your approval stage' : 'Submit a new PRF for procurement approval'}</p>
        </div>
        <button onClick={() => navigate(-1)}
          className="px-4 py-2 text-xs font-bold text-neutral-500 border border-neutral-200 rounded-lg hover:bg-neutral-50 transition-all">
          ← Back
        </button>
      </div>

      {rescheduledFrom && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="text-xs font-bold text-amber-900">
              Submitting a rescheduled request again · suggested date {rescheduledFrom.reschedule_date ? new Date(rescheduledFrom.reschedule_date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
            </p>
            <p className="mt-0.5 text-[11px] text-amber-800">
              {rescheduledFrom.reschedule_reason ? `Reason: ${rescheduledFrom.reschedule_reason}. ` : ''}Set the date you want in the Date field, review the items, then submit.
            </p>
          </div>
        </div>
      )}

      <form onSubmit={submit} className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden">

        {/* ── Top row: PRF Number | Date | Requested By  (matches PDF) ── */}
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-neutral-200 border-b-2 border-neutral-200">
          <div className="px-4 py-3">
            <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-wide mb-1">PRF Number</p>
            {canSetPrfNumber ? (
              <div className="relative">
                <Pencil className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-neutral-400 pointer-events-none" />
                <input
                  value={form.prf_number}
                  onChange={e => set('prf_number', e.target.value)}
                  placeholder="Auto-generated if blank"
                  className="w-full pl-7 pr-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg outline-none focus:border-primary transition-colors"
                />
              </div>
            ) : (
              <p className="text-sm font-bold text-neutral-400 italic">Auto-generated</p>
            )}
          </div>
          <div className="px-4 py-3">
            <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-wide mb-1">Date</p>
            <input type="date" value={form.date} onChange={e => set('date', e.target.value)} className={INPUT} />
          </div>
          <div className="px-4 py-3">
            <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-wide mb-1">Requested By</p>
            <p className="text-sm font-bold text-secondary-700">{editingRequester?.name ?? user?.name ?? '—'}</p>
            <p className="text-[10px] text-neutral-400 capitalize">{editingRequester?.role?.replace('_', ' ') ?? user?.role?.replace('_', ' ')}</p>
          </div>
        </div>

        {/* ── Material Category (8 options, 2 columns × 4 rows — matches PDF) ── */}
        <div className="px-4 py-4 border-b-2 border-neutral-200">
          <div className="flex items-center gap-2 mb-3">
            <p className="text-xs font-bold text-secondary-700">Material Category:</p>
            <span className="text-[10px] font-bold text-red-600">Required</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
            {MATERIAL_CATEGORIES.map(cat => (
              <label key={cat}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-all ${
                  form.material_category.includes(cat)
                    ? 'bg-primary/10 border-primary text-primary font-bold'
                    : 'bg-white border-neutral-200 text-neutral-600 hover:bg-neutral-50'
                }`}>
                <input type="checkbox" checked={form.material_category.includes(cat)}
                  onChange={() => toggleCat(cat)} className="w-3.5 h-3.5 accent-primary" />
                {/* The typed name takes the place of "Others". */}
                {cat === 'Others' && form.material_category.includes(cat) && otherCategory.trim() ? otherCategory.trim() : cat}
              </label>
            ))}
          </div>
          {form.material_category.includes('Others') && (
            <input value={otherCategory} onChange={e => setOtherCategory(e.target.value)}
              aria-label="Custom material category" placeholder="Enter material category"
              maxLength={100} className={`${INPUT} mt-2`} required />
          )}
        </div>

        {/* ── Quick Add Templates (appears when categories are selected) ── */}
        {form.material_category.filter(c => PRF_TEMPLATES[c]).length > 0 && (
          <div className="border-b-2 border-neutral-200 bg-emerald-50/60">
            <button
              type="button"
              onClick={() => setTemplatesOpen(o => !o)}
              className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-emerald-100/50 transition-colors"
            >
              <div className="flex items-center gap-2">
                <Zap className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-xs font-bold text-emerald-800">Quick Add — Common Items</span>
                <span className="text-[10px] text-emerald-600 font-medium">
                  Click any item to add it to the form instantly
                </span>
              </div>
              {templatesOpen
                ? <ChevronUp className="w-4 h-4 text-emerald-600" />
                : <ChevronDown className="w-4 h-4 text-emerald-600" />}
            </button>

            {templatesOpen && (
              <div className="px-4 pb-4 space-y-4">
                {form.material_category.filter(c => PRF_TEMPLATES[c]).map(cat => (
                  <div key={cat}>
                    <p className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider mb-2">{cat}</p>
                    <div className="flex flex-wrap gap-2">
                      {PRF_TEMPLATES[cat].map(tpl => {
                        const added = addedTemplates.has(tpl.description)
                        return (
                          <button
                            key={tpl.description}
                            type="button"
                            onClick={() => !added && addTemplateItem(tpl)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-all ${
                              added
                                ? 'bg-green-50 border-green-300 text-green-700 cursor-default'
                                : 'bg-white border-neutral-200 text-neutral-700 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800 cursor-pointer'
                            }`}
                          >
                            {added
                              ? <CheckCircle className="w-3 h-3 text-green-500 shrink-0" />
                              : <Plus className="w-3 h-3 shrink-0" />}
                            {tpl.description}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Material Detail / Items table ── */}
        <div className="border-b-2 border-neutral-200">
          <div className="px-4 py-3 flex items-center justify-between bg-emerald-50">
            <p className="text-xs font-bold text-secondary-700">Material Detail:</p>
            <button type="button" onClick={addRow}
              className="flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-primary bg-white hover:bg-primary/10 border border-primary/30 rounded-lg transition-all">
              <Plus className="w-3.5 h-3.5" /> Add Row
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[1100px]">
              <thead>
                <tr className="bg-emerald-200/60">
                  <th className="px-2 py-2 text-center text-[10px] font-bold text-emerald-900 w-12 border border-emerald-300">S/N</th>
                  <th className="px-2 py-2 text-center text-[10px] font-bold text-emerald-900 border border-emerald-300">Description</th>
                  <th className="px-2 py-2 text-center text-[10px] font-bold text-emerald-900 border border-emerald-300">Technical Specifications</th>
                  <th className="px-2 py-2 text-center text-[10px] font-bold text-emerald-900 w-20 border border-emerald-300">Quantity</th>
                  <th className="px-2 py-2 text-center text-[10px] font-bold text-emerald-900 w-20 border border-emerald-300">Unit</th>
                  <th className="px-2 py-2 text-center text-[10px] font-bold text-emerald-900 border border-emerald-300">EHS Requirements</th>
                  <th className="px-2 py-2 text-center text-[10px] font-bold text-emerald-900 w-32 border border-emerald-300">Req. By Date</th>
                  <th className="px-1 py-2 text-center text-[10px] font-bold text-emerald-900 w-10 border border-emerald-300"></th>
                </tr>
              </thead>
              <tbody>
                {form.items.map((it, i) => (
                  <tr key={i}>
                    <td className="px-2 py-2 text-center font-bold text-neutral-500 border border-neutral-200">{i + 1}</td>
                    <td className="px-2 py-2 border border-neutral-200"><input value={it.description} onChange={e => updateItem(i, 'description', e.target.value)} placeholder="Item name" className="w-full px-2 py-1 outline-none text-xs" /></td>
                    <td className="px-2 py-2 border border-neutral-200"><input value={it.technical_specifications} onChange={e => updateItem(i, 'technical_specifications', e.target.value)} placeholder="Specs / model" className="w-full px-2 py-1 outline-none text-xs" /></td>
                    <td className="px-2 py-2 border border-neutral-200"><input type="number" min="0" step="0.01" value={it.quantity} onChange={e => updateItem(i, 'quantity', e.target.value)} className="w-full px-2 py-1 outline-none text-xs text-center" /></td>
                    <td className="px-2 py-2 border border-neutral-200"><input value={it.unit} onChange={e => updateItem(i, 'unit', e.target.value)} placeholder="pcs" className="w-full px-2 py-1 outline-none text-xs text-center" /></td>
                    <td className="px-2 py-2 border border-neutral-200">
                      <select
                        value={it.ehs_requirements}
                        onChange={e => updateItem(i, 'ehs_requirements', e.target.value)}
                        className="w-full px-2 py-1 bg-white outline-none text-xs"
                      >
                        {EHS_REQUIREMENTS.map(requirement => (
                          <option key={requirement} value={requirement}>{requirement}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-2 border border-neutral-200"><input type="date" value={it.required_by_date} onChange={e => updateItem(i, 'required_by_date', e.target.value)} className="w-full px-2 py-1 outline-none text-xs" /></td>
                    <td className="px-1 py-2 text-center border border-neutral-200">
                      <button type="button" onClick={() => removeRow(i)} disabled={form.items.length === 1}
                        className="p-1 rounded text-neutral-300 hover:bg-red-50 hover:text-red-500 disabled:opacity-30 disabled:cursor-not-allowed transition-all">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* ── Delivery Information (matches PDF) ── */}
        <div className="border-b-2 border-neutral-200">
          <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200">
            <p className="text-xs font-bold text-secondary-700">Delivery Information:</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-neutral-200">
            <div className="px-4 py-3">
              <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-wide mb-1">Delivery Location</p>
              <select value={form.delivery_location} onChange={e => set('delivery_location', e.target.value)} className={INPUT}>
                <option value="">Select delivery location</option>
                {DELIVERY_LOCATIONS.map(location => <option key={location} value={location}>{location}</option>)}
              </select>
            </div>
            <div className="px-4 py-3">
              <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-wide mb-1">Contact</p>
              <input value={form.delivery_contact} onChange={e => set('delivery_contact', e.target.value)} placeholder="e.g. Eslam Tarek" className={INPUT} />
            </div>
          </div>
        </div>

        {/* ── Requester's Contact Information (matches PDF) ── */}
        <div className="border-b-2 border-neutral-200">
          <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200">
            <p className="text-xs font-bold text-secondary-700">Requester's Contact Information:</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-neutral-200">
            <div className="px-4 py-3">
              <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-wide mb-1">Phone</p>
              <input value={form.requester_phone} onChange={e => set('requester_phone', e.target.value)} placeholder="01x-xxxx-xxxx" className={INPUT} />
            </div>
            <div className="px-4 py-3">
              <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-wide mb-1">Email</p>
              <input type="email" value={form.requester_email} onChange={e => set('requester_email', e.target.value)} className={INPUT} />
            </div>
          </div>
        </div>

        {/* ── Additional Notes (text + optional image) ── */}
        <div className="border-b-2 border-neutral-200">
          <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between">
            <p className="text-xs font-bold text-secondary-700">Additional Notes / Instructions:</p>
            {form.notes_images.length < MAX_NOTES_IMAGES && (
              <label className="flex items-center gap-1.5 px-3 py-1 text-[10px] font-bold text-primary bg-white hover:bg-primary/5 border border-primary/30 rounded-lg cursor-pointer transition-all">
                <Upload className="w-3 h-3" /> {form.notes_images.length ? 'Add Images' : 'Attach Images'}
                <input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" onChange={handleNotesImages} className="hidden" />
              </label>
            )}
          </div>
          <div className="px-4 py-3 space-y-3">
            <textarea value={form.notes} onChange={e => set('notes', e.target.value)} rows={3}
              className={INPUT + ' resize-none'} placeholder="Any additional context or special instructions..." />

            {form.notes_images.length > 0 && (
              <div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {form.notes_images.map((image, index) => (
                    <div key={index} className="relative overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50 shadow-sm">
                      <img src={image} alt={`Notes attachment ${index + 1}`} className="h-40 w-full object-contain" />
                      <button type="button" onClick={() => removeNotesImage(index)} aria-label={`Remove image ${index + 1}`}
                        className="absolute right-1.5 top-1.5 rounded-full border border-red-200 bg-white/95 p-1 text-red-600 shadow-sm hover:bg-red-50">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="mt-1 flex items-center gap-1 text-[10px] text-neutral-400">
                  <ImageIcon className="w-3 h-3" /> {form.notes_images.length} of {MAX_NOTES_IMAGES} images · embedded side by side in the printed PRF
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ── Approval Section ── */}
        <div className="border-b border-neutral-100">
          <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200">
            <p className="text-xs font-bold text-secondary-700">Approval Section:</p>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-neutral-200">
            {[
              ['Requester',           user?.name ?? '—'],
              ['Procurement',         'Pending'],
              ['EHS',                 'Pending'],
              ['Depot Manager',       'Pending'],
            ].map(([label, name]) => (
              <div key={label} className="px-4 py-6 text-center">
                <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-wide mb-3">{label}:</p>
                <p className="text-xs font-semibold text-secondary-700 min-h-[2em]">{name}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Error */}
        {err && (
          <div className="px-4 py-3 bg-red-50 border-t border-red-200 text-xs text-red-700 flex items-center gap-2">
            <X className="w-3.5 h-3.5 shrink-0" /> {err}
          </div>
        )}

        {/* Submit */}
        <div className="px-4 py-4 bg-neutral-50 flex items-center justify-between border-t border-neutral-100">
          <p className="text-[10px] text-neutral-400">
            Doc No: <span className="text-red-500 font-bold">SRS-PRC-P01-F04</span> &nbsp;|&nbsp;
            <span className="text-red-500 font-bold">Rev.: 04</span>
          </p>
          <button type="submit" disabled={saving}
            className="flex items-center gap-2 px-6 py-2.5 bg-primary hover:bg-primary/90 text-white text-sm font-bold rounded-xl transition-all disabled:opacity-60">
            {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</> : isEditing ? 'Save Changes' : 'Submit Request'}
          </button>
        </div>
      </form>

      {submitted && (
        <div className="fixed bottom-6 right-6 z-[60] flex items-start gap-3 bg-white border border-green-200 shadow-2xl rounded-2xl px-5 py-4 max-w-sm">
          <div className="w-9 h-9 rounded-xl bg-green-50 flex items-center justify-center shrink-0">
            <CheckCircle className="w-5 h-5 text-green-500" />
          </div>
          <div>
            <p className="text-sm font-bold text-secondary-700">{isEditing ? 'PRF Updated!' : 'PRF Submitted!'}</p>
            <p className="text-xs text-neutral-400 mt-0.5">{submitted.prf_number} — Awaiting procurement review.</p>
          </div>
        </div>
      )}
    </div>
  )
}
