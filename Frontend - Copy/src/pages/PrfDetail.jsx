import { useState, useEffect, useCallback } from 'react'
import { useSelector } from 'react-redux'
import { useParams, useNavigate } from 'react-router-dom'
import {
  Loader2, X, Check, Printer, ArrowLeft, FileText, MessageSquare,
  CheckCircle, XCircle, Clock, Plus, Pencil, Ban, Trash2, History, RotateCcw, BadgeCheck, PackageCheck, CalendarClock,
} from 'lucide-react'
import {
  getPrf, approvePrf, rejectPrf, reschedulePrf, updatePrfNumber, cancelPrf, deletePrf, completePrf, closePrf, reopenPrf,
  updatePrfEhsRequirements, PRF_COMPLETE_ROLES,
  PRF_STATUS_LABELS, PRF_STATUS_STYLES, MATERIAL_CATEGORIES, canActOnStage, cleanPrfNumber,
} from '../services/prfService'
import { createQuotation, getQuotations, getSuppliers } from '../services/procurementRegistryService'

const fmtShort   = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const fmtFullDay = d => d ? new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '—'

const STAGE_LABEL = {
  material_controller: 'Material Controller',
  procurement:   'Procurement',
  ehs:           'EHS / Safety',
  ehs_manager:   'EHS Manager',
  depot_manager: 'Depot Manager',
}

export default function PrfDetail() {
  const { id }   = useParams()
  const navigate = useNavigate()
  const { user } = useSelector(s => s.auth)

  const [prf,     setPrf]     = useState(null)
  const [loading, setLoading] = useState(true)
  const [err,     setErr]     = useState('')
  const [busy,    setBusy]    = useState(false)
  const [comment, setComment] = useState('')
  const [showRejectModal, setShowRejectModal] = useState(false)
  const [rescheduleDate, setRescheduleDate] = useState(null) // suggested date while the Reschedule dialog is open
  const [quotations, setQuotations] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [quoteForm, setQuoteForm] = useState(null)
  const [ehsEditor, setEhsEditor] = useState(null)

  // Inline PRF-number editor (procurement / admin only)
  const [editingNumber, setEditingNumber] = useState(false)
  const [numberDraft,   setNumberDraft]   = useState('')
  const [savingNumber,  setSavingNumber]  = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setErr('')
    try {
      const [res, quotes, vendors] = await Promise.all([getPrf(id), getQuotations(id).catch(()=>({data:[]})), getSuppliers({status:'approved'}).catch(()=>({data:[]}))])
      setPrf(res?.data ?? null)
      setQuotations(quotes?.data ?? [])
      setSuppliers(vendors?.data ?? [])
    } catch (e) {
      setErr(e.message || 'Failed to load PRF')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { load() }, [load])

  const canAct           = prf && canActOnStage(user, prf.status)
  const isApproved       = prf?.status === 'approved'
  const isCompleted      = prf?.status === 'completed'
  const isClosed         = prf?.status === 'closed'
  const canComplete      = PRF_COMPLETE_ROLES.includes(user?.role)
  const isProcurementUser = ['procurement', 'purchasing', 'depot_manager', 'admin'].includes(user?.role)
  const backPath         = ['admin', 'depot_manager', 'material_controller', 'procurement'].includes(user?.role) ? '/procurement' : '/purchase-requests'
  const canCreatePO      = isApproved && user?.role === 'admin'
  const hasLinkedPO      = !!prf?.purchase_order
  const requesterCanModify = String(prf?.requested_by) === String(user?.id)
    && prf?.status === 'pending_material' && (prf?.approvals ?? []).length === 0
  const permissions = Array.isArray(user?.permissions) ? user.permissions : []
  const stageCanModify = user?.role === 'admin'
    ? ['pending_material', 'pending_procurement', 'pending_ehs', 'pending_depot'].includes(prf?.status)
    : (prf?.status === 'pending_material' && permissions.includes('prf.approve_material'))
      || (prf?.status === 'pending_procurement' && permissions.includes('prf.approve_procurement'))
      || (prf?.status === 'pending_depot' && permissions.includes('prf.approve_depot'))
  const canModify = requesterCanModify || stageCanModify
  const canEditEhs = prf?.status === 'pending_ehs'
    && (user?.role === 'admin' || permissions.includes('prf.approve_ehs'))
  const canDelete = prf?.status === 'approved' && user?.role === 'admin' && !hasLinkedPO

  const saveNumber = async () => {
    const value = numberDraft.trim()
    if (!value) { alert('PRF number cannot be empty'); return }
    setSavingNumber(true)
    try {
      const res = await updatePrfNumber(id, value)
      setPrf(res?.data ?? null)
      setEditingNumber(false)
    } catch (e) {
      alert(e.message || 'Failed to update PRF number')
    } finally {
      setSavingNumber(false)
    }
  }

  // Build approval map: role -> { name, date }
  const approvalsByRole = (prf?.approvals ?? []).reduce((acc, a) => {
    if (a.action !== 'approved') return acc
    if (!acc[a.role]) acc[a.role] = a
    return acc
  }, {})

  const handleApprove = async () => {
    setBusy(true)
    try {
      await approvePrf(id, comment)
      setComment('')
      await load()
    } catch (e) {
      alert(e.message)
    } finally {
      setBusy(false)
    }
  }

  const handleReject = async () => {
    if (!comment.trim()) {
      alert('Please provide a reason for rejection')
      return
    }
    setBusy(true)
    try {
      await rejectPrf(id, comment)
      setComment('')
      setShowRejectModal(false)
      await load()
    } catch (e) {
      alert(e.message)
    } finally {
      setBusy(false)
    }
  }

  const handleReschedule = async () => {
    if (!rescheduleDate) return
    setBusy(true)
    try {
      await reschedulePrf(id, rescheduleDate, comment)
      setComment('')
      setRescheduleDate(null)
      await load()
    } catch (e) {
      alert(e.message)
    } finally {
      setBusy(false)
    }
  }

  const handlePrint = async () => {
    const { generatePRF } = await import('../utils/generatePRF')
    return generatePRF(prf)
  }

  const handleCancel = async () => {
    if (!window.confirm('Cancel this purchase request? This action cannot be undone.')) return
    setBusy(true)
    try {
      const res = await cancelPrf(id)
      setPrf(res?.data ?? null)
    } catch (e) {
      alert(e.message || 'Failed to cancel purchase request')
    } finally {
      setBusy(false)
    }
  }

  const changeCompletion = async (action) => {
    const question = {
      complete: hasLinkedPO
        ? 'Mark this PRF as Completed? Do this once its purchase order is approved.'
        : 'This PRF has no purchase order in the system yet. Mark it as Completed anyway?',
      close: 'Mark this PRF as Closed? Do this once the goods have arrived in the store.',
      reopen: isClosed ? 'Reopen this PRF? It goes back to Completed.' : 'Reopen this PRF? It goes back to Approved.',
    }[action]
    if (!window.confirm(question)) return
    setBusy(true)
    try {
      await ({ complete: completePrf, close: closePrf, reopen: reopenPrf }[action])(id)
      await load()
    } catch (e) {
      alert(e.message || 'Failed to change the PRF status')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm('Delete this approved PRF? Its tracking number will be released and later PRF numbers will move down by one.')) return
    setBusy(true)
    try {
      await deletePrf(id)
      navigate('/procurement', { replace: true })
    } catch (e) {
      alert(e.message || 'Failed to delete purchase request')
    } finally {
      setBusy(false)
    }
  }

  const openEhsEditor = () => setEhsEditor((prf.items ?? []).map(item => ({
    id: item.id,
    description: item.description,
    ehs_requirements: item.ehs_requirements === 'SDS' ? 'SDS' : 'No EHS Required',
  })))

  const saveEhsRequirements = async event => {
    event.preventDefault()
    setBusy(true)
    try {
      const response = await updatePrfEhsRequirements(id, ehsEditor.map(({ id: itemId, ehs_requirements }) => ({ id: itemId, ehs_requirements })))
      setPrf(response?.data ?? prf)
      setEhsEditor(null)
    } catch (e) {
      alert(e.message || 'Failed to update safety requirements')
    } finally {
      setBusy(false)
    }
  }

  const saveQuote = async e => {
    e.preventDefault(); setBusy(true)
    try {
      await createQuotation(id, {
        ...quoteForm,
        supplier_id:Number(quoteForm.supplier_id),
        lead_time_days:quoteForm.lead_time_days?Number(quoteForm.lead_time_days):null,
        available_quantity:quoteForm.available_quantity?Number(quoteForm.available_quantity):null,
        minimum_order_quantity:quoteForm.minimum_order_quantity?Number(quoteForm.minimum_order_quantity):null,
        price_before_vat:Number(quoteForm.price_before_vat||0),
        vat:Number(quoteForm.vat||0),
      })
      setQuoteForm(null); await load()
    } catch (e2) { alert(e2.message) } finally { setBusy(false) }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-32">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  if (err || !prf) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-center">
          <p className="text-sm font-bold text-red-700">{err || 'PRF not found'}</p>
          <button onClick={() => navigate(backPath)} className="mt-3 text-xs font-bold text-primary hover:underline">
            ← Back to Dashboard
          </button>
        </div>
      </div>
    )
  }

  const notesImages = prf.notes_images?.length ? prf.notes_images : (prf.notes_image ? [prf.notes_image] : [])

  return (
    <div className="w-full p-4 sm:p-6 lg:p-7 space-y-6">

      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button onClick={() => navigate(backPath)}
            className="p-2 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-neutral-400 transition-colors shrink-0">
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            {editingNumber ? (
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-primary shrink-0" />
                <input
                  value={numberDraft}
                  onChange={e => setNumberDraft(e.target.value)}
                  placeholder="PRF-EG1-2026-0001"
                  autoFocus
                  className="text-base font-bold px-3 py-1 border-2 border-primary rounded-lg outline-none focus:ring-2 focus:ring-primary/30 w-64"
                  onKeyDown={e => { if (e.key === 'Enter') saveNumber(); if (e.key === 'Escape') { setEditingNumber(false); setNumberDraft(prf.prf_number || '') } }}
                />
                <button onClick={saveNumber} disabled={savingNumber}
                  className="px-3 py-1 text-xs font-bold text-white bg-green-600 hover:bg-green-700 rounded-lg disabled:opacity-50">
                  {savingNumber ? '…' : 'Save'}
                </button>
                <button onClick={() => { setEditingNumber(false); setNumberDraft(prf.prf_number || '') }}
                  className="px-3 py-1 text-xs font-bold text-neutral-500 hover:bg-neutral-100 rounded-lg">
                  Cancel
                </button>
              </div>
            ) : (
              <h1 className="text-xl font-extrabold text-secondary-700 flex items-center gap-2">
                <FileText className="w-5 h-5 text-primary" />
                {cleanPrfNumber(prf.prf_number)}
                {isProcurementUser && (
                  <button onClick={() => { setEditingNumber(true); setNumberDraft(cleanPrfNumber(prf.prf_number)) }}
                    className="text-[10px] font-bold text-primary hover:underline ml-1">
                    Edit
                  </button>
                )}
              </h1>
            )}
            <p className="text-xs text-neutral-400 mt-0.5">Submitted on {fmtFullDay(prf.created_at)} · Last updated {fmtShort(prf.updated_at)}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canModify && (
            <button onClick={() => navigate(`/purchase-request/${prf.id}/edit`)} disabled={busy}
              className="flex items-center gap-2 px-3 py-2 bg-white border border-neutral-200 text-secondary text-xs font-bold rounded-lg hover:border-primary hover:text-primary disabled:opacity-50">
              <Pencil className="w-3.5 h-3.5" /> Edit
            </button>
          )}
          {requesterCanModify && (
              <button onClick={handleCancel} disabled={busy}
                className="flex items-center gap-2 px-3 py-2 bg-red-50 border border-red-200 text-red-600 text-xs font-bold rounded-lg hover:bg-red-100 disabled:opacity-50">
                <Ban className="w-3.5 h-3.5" /> Cancel
              </button>
          )}
          {canEditEhs && (
            <button onClick={openEhsEditor} disabled={busy}
              className="flex items-center gap-2 px-3 py-2 bg-white border border-blue-200 text-blue-700 text-xs font-bold rounded-lg hover:bg-blue-50 disabled:opacity-50">
              <Pencil className="w-3.5 h-3.5" /> Edit Safety
            </button>
          )}
          <span title={isClosed ? `Closed by ${prf.closer?.name ?? '—'} on ${fmtShort(prf.closed_at)}`
            : isCompleted ? `Completed by ${prf.completer?.name ?? '—'} on ${fmtShort(prf.completed_at)}` : undefined}
            className={`inline-flex items-center px-3 py-1 text-xs font-bold rounded-full border ${PRF_STATUS_STYLES[prf.status]}`}>
            {PRF_STATUS_LABELS[prf.status]}
          </span>
          {(isApproved || isCompleted || isClosed) && isProcurementUser && (
            <button onClick={handlePrint}
              className="flex items-center gap-2 px-4 py-2 bg-primary hover:bg-primary/90 text-white text-xs font-bold rounded-lg transition-all">
              <Printer className="w-3.5 h-3.5" /> Print (.docx)
            </button>
          )}
          {canCreatePO && !hasLinkedPO && (
            <button onClick={() => navigate(`/purchase-order/new/${prf.id}`)}
              className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white text-xs font-bold rounded-lg transition-all">
              <FileText className="w-3.5 h-3.5" /> Create PO
            </button>
          )}
          {hasLinkedPO && (
            <button onClick={() => navigate(`/purchase-order/${prf.purchase_order.id}`)}
              className="flex items-center gap-2 px-4 py-2 bg-white border border-neutral-200 text-secondary text-xs font-bold rounded-lg hover:bg-neutral-50 transition-all">
              <FileText className="w-3.5 h-3.5" /> View PO
            </button>
          )}
          {isApproved && canComplete && (
            <button onClick={() => changeCompletion('complete')} disabled={busy}
              className="flex items-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold rounded-lg transition-all disabled:opacity-50">
              <BadgeCheck className="w-3.5 h-3.5" /> Mark as Complete
            </button>
          )}
          {isCompleted && canComplete && (
            <button onClick={() => changeCompletion('close')} disabled={busy}
              className="flex items-center gap-2 px-4 py-2 bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold rounded-lg transition-all disabled:opacity-50">
              <PackageCheck className="w-3.5 h-3.5" /> Mark as Closed
            </button>
          )}
          {(isCompleted || isClosed) && canComplete && (
            <button onClick={() => changeCompletion('reopen')} disabled={busy}
              className="flex items-center gap-2 px-3 py-2 bg-white border border-neutral-200 text-neutral-600 text-xs font-bold rounded-lg hover:bg-neutral-50 disabled:opacity-50">
              <RotateCcw className="w-3.5 h-3.5" /> Reopen
            </button>
          )}
          {canDelete && (
            <button onClick={handleDelete} disabled={busy}
              className="flex items-center gap-2 px-3 py-2 bg-red-50 border border-red-200 text-red-600 text-xs font-bold rounded-lg hover:bg-red-100 disabled:opacity-50">
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
          )}
        </div>
      </div>

      {/* Rescheduled: the requester submits it again on a later date */}
      {prf.status === 'rescheduled' && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
          <CalendarClock className="h-5 w-5 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-amber-900">
              Rescheduled by {prf.rescheduler?.name ?? '—'} · suggested date {fmtShort(prf.reschedule_date)}
            </p>
            <p className="text-xs text-amber-800">
              {prf.reschedule_reason ? `Reason: ${prf.reschedule_reason}` : 'Not needed now. Submit it again on a later date.'}
            </p>
          </div>
          {prf.resubmission ? (
            <button onClick={() => navigate(`/purchase-request/${prf.resubmission.id}`)}
              className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100">
              Submitted again as {cleanPrfNumber(prf.resubmission.prf_number)}
            </button>
          ) : String(prf.requested_by) === String(user?.id) && (
            <button onClick={() => navigate(`/purchase-request/new?reschedule=${prf.id}`)}
              className="flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700">
              <CalendarClock className="h-3.5 w-3.5" /> Submit Again
            </button>
          )}
        </div>
      )}
      {prf.rescheduled_from && (
        <p className="text-xs text-neutral-500">
          Submitted again after a reschedule of{' '}
          <button onClick={() => navigate(`/purchase-request/${prf.rescheduled_from.id}`)} className="font-bold text-primary hover:underline">
            the earlier request
          </button>
          {prf.rescheduled_from.reschedule_date ? ` (suggested date ${fmtShort(prf.rescheduled_from.reschedule_date)})` : ''}.
        </p>
      )}

      {/* Top info */}
      <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-neutral-100">
          {[
            ['Requested By', prf.requester?.name ?? '—'],
            ['Date',         fmtShort(prf.date)],
            ['Phone',        prf.requester_phone || '—'],
            ['Email',        prf.requester_email || '—'],
          ].map(([k, v]) => (
            <div key={k} className="px-4 py-3">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide mb-1">{k}</p>
              <p className="text-xs text-secondary-700 font-semibold break-all">{v}</p>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-neutral-100 border-t border-neutral-100">
          <div className="px-4 py-3">
            <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide mb-1">Delivery Location</p>
            <p className="text-xs text-secondary-700 font-semibold">{prf.delivery_location || '—'}</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide mb-1">Delivery Contact</p>
            <p className="text-xs text-secondary-700 font-semibold">{prf.delivery_contact || '—'}</p>
          </div>
        </div>
        <div className="px-4 py-3 border-t border-neutral-100 bg-neutral-50/50">
          <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide mb-2">Selected Material Categories</p>
          <div className="flex flex-wrap gap-2 mb-3">
            {Array.isArray(prf.material_category) && prf.material_category.length > 0 ? (
              prf.material_category.map(cat => (
                <span key={cat} className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-primary/40 bg-primary/10 text-primary text-xs font-bold rounded-lg">
                  <CheckCircle className="w-4 h-4" />
                  {cat}
                </span>
              ))
            ) : (
              <span className="text-xs font-semibold text-red-600">No category was recorded for this legacy request.</span>
            )}
          </div>
          <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide mb-2">All Material Categories</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {MATERIAL_CATEGORIES.map(cat => {
              const selected = Array.isArray(prf.material_category) && prf.material_category.includes(cat)
              return (
                <div
                  key={cat}
                  className={`flex items-center gap-2 px-3 py-2 border rounded-lg text-xs font-semibold ${
                    selected
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-neutral-200 bg-white text-neutral-400'
                  }`}
                >
                  <span className={`w-4 h-4 shrink-0 rounded border flex items-center justify-center ${
                    selected ? 'border-primary bg-primary text-white' : 'border-neutral-300'
                  }`}>
                    {selected && <Check className="w-3 h-3" />}
                  </span>
                  <span>{cat}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {isProcurementUser && <div className="bg-white rounded-2xl border border-neutral-100 overflow-hidden">
        <div className="px-5 py-3 border-b bg-neutral-50 flex items-center justify-between"><div><p className="text-xs font-bold text-secondary-700">Quotation Comparison</p><p className="text-[10px] text-neutral-400">Minimum 3 different approved suppliers unless an exception is justified</p></div><button onClick={()=>setQuoteForm({supplier_id:'',reference:'',requested_date:new Date().toISOString().slice(0,10),received_date:new Date().toISOString().slice(0,10),expiry_date:'',incoterm:'',lead_time_days:'',available_quantity:'',minimum_order_quantity:'',price_before_vat:'',vat:'',technical_compliant:true,ehs_compliant:true,selected:quotations.length===0,notes:'',supporting_documents:''})} className="flex items-center gap-1 px-3 py-1.5 bg-primary text-white rounded-lg text-xs font-bold"><Plus className="w-3.5 h-3.5"/>Add Quote</button></div>
        <div className="overflow-x-auto"><table className="w-full text-xs min-w-[900px]"><thead className="bg-neutral-50"><tr>{['Supplier','Reference','Requested','Received','Response','Expiry','Incoterm','Lead Time','Before VAT','VAT','Technical','EHS','Selected'].map(h=><th key={h} className="px-3 py-2 text-left text-[10px] text-neutral-400 uppercase">{h}</th>)}</tr></thead><tbody className="divide-y">{quotations.map(q=>{const responseDays=q.requested_date&&q.received_date?Math.ceil((new Date(q.received_date)-new Date(q.requested_date))/86400000):null;return <tr key={q.id}><td className="px-3 py-2 font-bold">{q.supplier?.company_name}</td><td className="px-3 py-2">{q.reference||'—'}</td><td className="px-3 py-2">{fmtShort(q.requested_date)}</td><td className="px-3 py-2">{fmtShort(q.received_date)}</td><td className={`px-3 py-2 font-bold ${responseDays>7?'text-red-600':'text-green-600'}`}>{responseDays==null?'—':`${responseDays} days`}</td><td className="px-3 py-2">{fmtShort(q.expiry_date)}</td><td className="px-3 py-2">{q.incoterm||'—'}</td><td className="px-3 py-2">{q.lead_time_days??'—'} days</td><td className="px-3 py-2">EGP {Number(q.price_before_vat||0).toLocaleString('en-EG')}</td><td className="px-3 py-2">EGP {Number(q.vat||0).toLocaleString('en-EG')}</td><td className="px-3 py-2">{q.technical_compliant?'Yes':'No'}</td><td className="px-3 py-2">{q.ehs_compliant?'Yes':'No'}</td><td className="px-3 py-2">{q.selected?'✓':'—'}</td></tr>})}</tbody></table></div>
      </div>}

      {/* Items table */}
      <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-neutral-100 bg-neutral-50/50">
          <p className="text-xs font-bold text-secondary-700">Items ({prf.items?.length ?? 0})</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[900px]">
            <thead className="bg-neutral-100">
              <tr>
                {['S/N', 'Description', 'Specs', 'Qty', 'Unit', 'EHS Req.', 'Required By'].map(h => (
                  <th key={h} className="px-3 py-2 text-left text-[10px] font-bold text-neutral-500">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-50">
              {(prf.items ?? []).map(it => (
                <tr key={it.id} className="hover:bg-neutral-50">
                  <td className="px-3 py-2 font-bold text-neutral-400">{it.sn}</td>
                  <td className="px-3 py-2 text-secondary-700 font-semibold">{it.description}</td>
                  <td className="px-3 py-2 text-neutral-500">{it.technical_specifications || '—'}</td>
                  <td className="px-3 py-2 font-mono text-secondary-700">{it.quantity}</td>
                  <td className="px-3 py-2 text-neutral-500">{it.unit}</td>
                  <td className="px-3 py-2 text-neutral-500">{it.ehs_requirements || '—'}</td>
                  <td className="px-3 py-2 text-neutral-500 whitespace-nowrap">{fmtShort(it.required_by_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Notes (text + optional image) */}
      {(prf.notes || notesImages.length > 0) && (
        <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm p-4 space-y-3">
          <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide">Additional Notes</p>
          {prf.notes && (
            <p className="text-xs text-secondary-700 whitespace-pre-wrap leading-relaxed">{prf.notes}</p>
          )}
          {notesImages.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {notesImages.map((image, index) => (
                <a key={index} href={image} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50 shadow-sm">
                  <img src={image} alt={`Notes attachment ${index + 1}`} className="max-h-72 w-full object-contain" />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Approval timeline */}
      <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-neutral-100 bg-neutral-50/50">
          <p className="text-xs font-bold text-secondary-700">Approval Flow</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-neutral-100">
          <ApprovalBox
            label="Requester"
            name={prf.requester?.name}
            date={prf.created_at}
            sig={prf.requester?.e_signature}
            done
          />
          <ApprovalBox
            label="Material Controller"
            done={!!approvalsByRole.material_controller}
            current={prf.status === 'pending_material'}
            rejected={prf.status === 'rejected' && !approvalsByRole.material_controller}
            noSignature
          />
          <ApprovalBox
            label="Procurement"
            name={approvalsByRole.procurement?.approver?.name}
            date={approvalsByRole.procurement?.acted_at}
            sig={approvalsByRole.procurement?.approver?.e_signature}
            done={!!approvalsByRole.procurement}
            current={prf.status === 'pending_procurement'}
            rejected={prf.status === 'rejected' && !!approvalsByRole.material_controller && !approvalsByRole.procurement}
          />
          <ApprovalBox
            label="EHS Manager"
            name={(approvalsByRole.ehs_manager ?? approvalsByRole.ehs)?.approver?.name}
            date={(approvalsByRole.ehs_manager ?? approvalsByRole.ehs)?.acted_at}
            sig={(approvalsByRole.ehs_manager ?? approvalsByRole.ehs)?.approver?.e_signature}
            done={!!(approvalsByRole.ehs_manager ?? approvalsByRole.ehs)}
            current={prf.status === 'pending_ehs'}
            rejected={prf.status === 'rejected' && !!approvalsByRole.procurement && !(approvalsByRole.ehs_manager ?? approvalsByRole.ehs)}
          />
          <ApprovalBox
            label="Depot Manager"
            name={approvalsByRole.depot_manager?.approver?.name}
            date={approvalsByRole.depot_manager?.acted_at}
            sig={approvalsByRole.depot_manager?.approver?.e_signature}
            done={!!approvalsByRole.depot_manager}
            current={prf.status === 'pending_depot'}
            rejected={prf.status === 'rejected' && !!(approvalsByRole.ehs_manager ?? approvalsByRole.ehs) && !approvalsByRole.depot_manager}
          />
        </div>
      </div>

      {(prf.activities ?? []).length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-100 bg-neutral-50/50">
            <p className="text-xs font-bold text-secondary-700 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" /> Change History
            </p>
          </div>
          <div className="divide-y divide-neutral-50">
            {prf.activities.map(activity => (
              <div key={activity.id} className="px-4 py-3">
                <p className="text-xs font-bold text-secondary-700">
                  {{ completed: 'Marked as Completed by', closed: 'Marked as Closed by', reopened: 'Reopened by' }[activity.action] ?? 'Edited by'} {activity.actor?.name ?? 'Unknown user'}
                  <span className="font-normal text-neutral-400"> · {fmtShort(activity.created_at)}</span>
                </p>
                <ActivityChanges changes={activity.changes ?? {}} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Past comments */}
      {(prf.approvals ?? []).filter(a => a.comment).length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm">
          <div className="px-4 py-3 border-b border-neutral-100 bg-neutral-50/50">
            <p className="text-xs font-bold text-secondary-700 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5" /> Comments
            </p>
          </div>
          <div className="divide-y divide-neutral-50">
            {(prf.approvals ?? []).filter(a => a.comment).map(a => (
              <div key={a.id} className="px-4 py-3 flex items-start gap-3">
                <div className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                  { approved: 'bg-green-50 text-green-600', rescheduled: 'bg-amber-50 text-amber-600' }[a.action] ?? 'bg-red-50 text-red-600'
                }`}>
                  {a.action === 'approved' ? <Check className="w-3 h-3" /> : a.action === 'rescheduled' ? <CalendarClock className="w-3 h-3" /> : <X className="w-3 h-3" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-secondary-700">
                    {a.role === 'material_controller' ? 'Material Controller' : a.approver?.name} <span className="font-normal text-neutral-400">· {STAGE_LABEL[a.role]}</span>
                  </p>
                  <p className="text-xs text-neutral-600 mt-0.5">{a.comment}</p>
                  <p className="text-[10px] text-neutral-400 mt-1">{fmtShort(a.acted_at)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Action panel — only when current user can act */}
      {canAct && (
        <div className="bg-white rounded-2xl border-2 border-primary/30 shadow-sm p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-primary" />
            <p className="text-sm font-bold text-secondary-700">Awaiting your decision</p>
          </div>
          <textarea value={comment} onChange={e => setComment(e.target.value)} rows={3}
            placeholder="Add a comment (required for rejection, optional for approval)…"
            className="w-full px-3 py-2 text-sm border border-neutral-200 rounded-lg outline-none focus:border-primary resize-none" />
          <div className="flex items-center justify-end gap-2">
            <button onClick={() => setShowRejectModal(true)} disabled={busy}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-all disabled:opacity-50">
              <XCircle className="w-3.5 h-3.5" /> Reject
            </button>
            <button onClick={() => setRescheduleDate('')} disabled={busy}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-all disabled:opacity-50">
              <CalendarClock className="w-3.5 h-3.5" /> Reschedule
            </button>
            <button onClick={handleApprove} disabled={busy}
              className="flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-green-600 hover:bg-green-700 rounded-lg transition-all disabled:opacity-50">
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
              Approve
            </button>
          </div>
        </div>
      )}

      {/* Reject confirmation modal */}
      {showRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowRejectModal(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold text-red-700">Reject this PRF?</p>
              <button onClick={() => setShowRejectModal(false)} className="p-1 rounded-lg hover:bg-neutral-100 text-neutral-400"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-neutral-500">A reason is required so the requester knows what went wrong. This action cannot be undone.</p>
            <textarea value={comment} onChange={e => setComment(e.target.value)} rows={3}
              placeholder="Reason for rejection…"
              className="w-full px-3 py-2 text-sm border border-neutral-200 rounded-lg outline-none focus:border-red-400 resize-none" />
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowRejectModal(false)}
                className="px-4 py-2 text-xs font-bold text-neutral-500 hover:bg-neutral-100 rounded-lg">Cancel</button>
              <button onClick={handleReject} disabled={busy || !comment.trim()}
                className="px-5 py-2 text-xs font-bold text-white bg-red-500 hover:bg-red-600 rounded-lg disabled:opacity-50">
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reschedule dialog */}
      {rescheduleDate !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !busy && setRescheduleDate(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-2 text-sm font-bold text-amber-800"><CalendarClock className="w-4 h-4" /> Reschedule this PRF</p>
              <button onClick={() => setRescheduleDate(null)} className="p-1 rounded-lg hover:bg-neutral-100 text-neutral-400"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-neutral-500">Not needed now. The requester is asked to submit it again later; suggest a date. The requester chooses the final date when they submit it again.</p>
            <label className="block">
              <span className="text-[11px] font-bold text-neutral-500">Suggested date</span>
              <input type="date" value={rescheduleDate} min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
                onChange={e => setRescheduleDate(e.target.value)}
                className="mt-1 w-full px-3 py-2 text-sm border border-neutral-200 rounded-lg outline-none focus:border-amber-400" />
            </label>
            <textarea value={comment} onChange={e => setComment(e.target.value)} rows={3}
              placeholder="Reason (optional)…"
              className="w-full px-3 py-2 text-sm border border-neutral-200 rounded-lg outline-none focus:border-amber-400 resize-none" />
            <div className="flex justify-end gap-2">
              <button onClick={() => setRescheduleDate(null)}
                className="px-4 py-2 text-xs font-bold text-neutral-500 hover:bg-neutral-100 rounded-lg">Cancel</button>
              <button onClick={handleReschedule} disabled={busy || !rescheduleDate}
                className="px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg disabled:opacity-50">
                Confirm Reschedule
              </button>
            </div>
          </div>
        </div>
      )}

      {ehsEditor && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" onMouseDown={event => event.target === event.currentTarget && !busy && setEhsEditor(null)}>
        <form onSubmit={saveEhsRequirements} className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white shadow-2xl">
          <div className="flex items-center border-b px-5 py-4"><div><h2 className="font-extrabold text-secondary-700">Edit Safety Requirements</h2><p className="text-xs text-neutral-400">EHS can change the safety requirement only.</p></div><button type="button" onClick={() => setEhsEditor(null)} disabled={busy} className="ml-auto rounded p-1 text-neutral-400 hover:bg-neutral-100"><X className="h-4 w-4" /></button></div>
          <div className="space-y-3 p-5">{ehsEditor.map((item, index) => <div key={item.id} className="grid grid-cols-[1fr_190px] items-center gap-3 rounded-lg border border-neutral-200 p-3"><div><p className="text-[10px] font-bold uppercase text-neutral-400">Item {index + 1}</p><p className="text-sm font-bold text-secondary-700">{item.description}</p></div><select value={item.ehs_requirements} onChange={event => setEhsEditor(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, ehs_requirements: event.target.value } : row))} className="h-10 rounded-md border border-neutral-200 bg-white px-3 text-sm"><option value="SDS">SDS</option><option value="No EHS Required">No EHS Required</option></select></div>)}</div>
          <div className="flex justify-end gap-2 border-t px-5 py-4"><button type="button" onClick={() => setEhsEditor(null)} disabled={busy} className="h-9 rounded-md border border-neutral-200 px-4 text-xs font-bold text-neutral-600">Cancel</button><button disabled={busy} className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-xs font-bold text-white disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}Save Safety</button></div>
        </form>
      </div>}
      {quoteForm && <div className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4"><form onSubmit={saveQuote} className="bg-white rounded-2xl p-6 w-full max-w-2xl max-h-[92vh] overflow-y-auto space-y-4"><div className="flex justify-between"><div><h2 className="font-extrabold">Add Supplier Quotation</h2><p className="text-xs text-neutral-400">Quotation data required by SOP clause 6.2.2</p></div><button type="button" onClick={()=>setQuoteForm(null)}><X/></button></div><div className="grid sm:grid-cols-2 gap-3"><select required value={quoteForm.supplier_id} onChange={e=>setQuoteForm({...quoteForm,supplier_id:e.target.value})} className="border rounded-lg px-3 py-2 text-sm"><option value="">Approved Supplier</option>{suppliers.map(s=><option value={s.id} key={s.id}>{s.company_name}</option>)}</select>{[['reference','Quotation reference'],['requested_date','Requested date'],['received_date','Received date'],['expiry_date','Expiry date'],['incoterm','Incoterm'],['lead_time_days','Lead time days'],['available_quantity','Available quantity'],['minimum_order_quantity','Minimum order quantity'],['price_before_vat','Price before VAT'],['vat','VAT amount']].map(([k,p])=><input key={k} required={k==='price_before_vat'} type={k.includes('date')?'date':['lead_time_days','available_quantity','minimum_order_quantity','price_before_vat','vat'].includes(k)?'number':'text'} step="any" value={quoteForm[k]} placeholder={p} onChange={e=>setQuoteForm({...quoteForm,[k]:e.target.value})} className="border rounded-lg px-3 py-2 text-sm"/>)}</div><div className="flex flex-wrap gap-4 text-xs"><label><input type="checkbox" checked={quoteForm.technical_compliant} onChange={e=>setQuoteForm({...quoteForm,technical_compliant:e.target.checked})}/> Technical compliant</label><label><input type="checkbox" checked={quoteForm.ehs_compliant} onChange={e=>setQuoteForm({...quoteForm,ehs_compliant:e.target.checked})}/> EHS compliant</label><label><input type="checkbox" checked={quoteForm.selected} onChange={e=>setQuoteForm({...quoteForm,selected:e.target.checked})}/> Selected quote</label></div><textarea value={quoteForm.supporting_documents} onChange={e=>setQuoteForm({...quoteForm,supporting_documents:e.target.value})} placeholder="Datasheets, QC sheets, validation tests, MSDS, manufacturing / shelf-life and packing references" className="w-full border rounded-lg p-3 text-sm"/><textarea value={quoteForm.notes} onChange={e=>setQuoteForm({...quoteForm,notes:e.target.value})} placeholder="Additional notes" className="w-full border rounded-lg p-3 text-sm"/><button disabled={busy} className="w-full py-3 bg-primary text-white rounded-xl font-bold">Save Quotation</button></form></div>}
    </div>
  )
}

function ActivityChanges({ changes }) {
  const lines = []
  ;(changes.removed_items ?? []).forEach(item => lines.push(`Removed item: ${item.description}`))
  ;(changes.added_items ?? []).forEach(item => lines.push(`Added item: ${item.description}`))
  ;(changes.quantity_changes ?? []).forEach(item => lines.push(`${item.description}: quantity ${item.from} → ${item.to}`))
  ;(changes.updated_items ?? []).forEach(item => lines.push(`Updated item details: ${item.description}`))
  Object.keys(changes.fields ?? {}).forEach(field => lines.push(`Updated ${field.replaceAll('_', ' ')}`))

  return <div className="mt-1 space-y-0.5">{lines.map((line, index) => <p key={index} className="text-[11px] text-neutral-500">{line}</p>)}</div>
}

// ── Approval box mini-component ──────────────────────────────────────────
function ApprovalBox({ label, name, date, sig, done, current, rejected, noSignature = false }) {
  let cls       = 'border-dashed border-neutral-200 bg-neutral-50/40'
  let badgeCls  = 'text-neutral-400'
  let badgeText = 'Pending'
  let icon      = <Clock className="w-3.5 h-3.5" />

  if (done) {
    cls = 'border-green-200 bg-green-50/30'
    badgeCls = 'text-green-600'
    badgeText = 'Approved'
    icon = <CheckCircle className="w-3.5 h-3.5" />
  } else if (current) {
    cls = 'border-blue-300 bg-blue-50/40'
    badgeCls = 'text-blue-600'
    badgeText = 'Reviewing'
    icon = <Clock className="w-3.5 h-3.5 animate-pulse" />
  } else if (rejected) {
    cls = 'border-red-200 bg-red-50/30'
    badgeCls = 'text-red-600'
    badgeText = 'Rejected'
    icon = <XCircle className="w-3.5 h-3.5" />
  }

  return (
    <div className={`px-4 py-3 border-2 rounded-none ${cls} text-center`}>
      <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide">{label}</p>

      {/* Material Controller is intentionally recorded without an e-signature. */}
      <div className="mt-2 h-14 flex items-center justify-center">
        {noSignature && done ? (
          <span className="text-[11px] font-bold text-green-600">Approved</span>
        ) : done && sig ? (
          <img src={sig} alt={`${label} signature`} className="max-h-14 max-w-full object-contain" />
        ) : done && name ? (
          <div>
            <p className="text-[11px] font-bold text-secondary-700">{name}</p>
            <p className="mt-1 text-[10px] text-neutral-400">{fmtShort(date)}</p>
          </div>
        ) : (
          <span className="text-[10px] text-neutral-300 italic">—</span>
        )}
      </div>

      <div className={`mt-2 flex items-center justify-center gap-1 text-[10px] font-bold ${badgeCls}`}>
        {icon} {badgeText}
      </div>
    </div>
  )
}
