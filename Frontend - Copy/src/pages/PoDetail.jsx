import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useSelector } from 'react-redux'
import { Loader2, ArrowLeft, FileText, ClipboardCheck, Pencil, Check, X, FileSpreadsheet, PackageCheck } from 'lucide-react'
import { decidePo, getPo, submitPoApproval, updatePo, PO_STATUS_LABELS, PO_STATUS_STYLES } from '../services/poService'
import { IGI_STATUS_LABELS, IGI_STATUS_STYLES } from '../services/igiService'
import { poApprovalCycle } from '../utils/poApprovalCycle'
import PoDeliveries from '../components/procurement/PoDeliveries'
import { VAT_RATE, WITHHOLDING_TYPES, poTotals } from '../utils/poTax'
import { poNumber } from '../utils/trackingNumber'

const fmt      = (n) => (n == null ? '—' : Number(n).toLocaleString('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const fmtShort = (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const STATUS_FLOW = ['draft', 'issued', 'received', 'cancelled']

export default function PoDetail() {
  const { id }   = useParams()
  const navigate = useNavigate()
  const { user } = useSelector(s => s.auth)

  const [po,          setPo]          = useState(null)
  const [loading,     setLoading]     = useState(true)
  const [err,         setErr]         = useState('')
  const [busy,        setBusy]        = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [editingNo,   setEditingNo]   = useState(false)
  const [poNoDraft,   setPoNoDraft]   = useState('')
  const [savingNo,    setSavingNo]    = useState(false)
  const [savingTax,   setSavingTax]   = useState(false)
  const [dispatchForm,setDispatchForm]= useState(null)
  const [paymentForm, setPaymentForm] = useState(null)
  const [editForm,    setEditForm]    = useState(null)
  const cycle = poApprovalCycle(po ?? {})

  const canEdit       = ['admin', 'procurement', 'purchasing'].includes(user?.role)
  // Procurement and the Depot Manager edit the PO data at every stage (decision of 2026-12-28);
  // status, dispatch and payment stay with Procurement.
  const canEditData   = canEdit || user?.role === 'depot_manager'
  const canSubmit     = canEditData && ['draft', 'rejected'].includes(po?.approval_status)
  const canApproveStage = (po?.approval_status === 'pending_procurement' && ['admin','procurement','purchasing'].includes(user?.role))
    || (po?.approval_status === 'pending_logistics' && ['admin','material_controller'].includes(user?.role))
    || (po?.approval_status === 'pending_depot' && ['admin','depot_manager'].includes(user?.role))
    || (po?.approval_status === 'pending_management' && user?.role === 'admin')
  // A PO can arrive in several deliveries: one IGI per delivery until nothing is left.
  const igis          = po?.igis ?? (po?.igi ? [po.igi] : [])
  const hasLinkedIgi  = igis.length > 0
  const remainingQty  = Number(po?.remaining_qty ?? (hasLinkedIgi ? 0 : 1))
  const canCreateIgi  = canEditData && !po?.delivery_batches?.length && po?.status === 'received' && remainingQty > 0

  const load = useCallback(async () => {
    setLoading(true)
    setErr('')
    try {
      const res = await getPo(id)
      setPo(res?.data ?? null)
    } catch (e) {
      setErr(e.message || 'Failed to load PO')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { load() }, [load])

  const startEditNo = () => {
    setPoNoDraft(po.po_number ?? '')
    setEditingNo(true)
  }

  const savePoNumber = async () => {
    if (!poNoDraft.trim() || poNoDraft.trim() === po.po_number) { setEditingNo(false); return }
    setSavingNo(true)
    try {
      await updatePo(id, { po_number: poNoDraft.trim() })
      setPo((await getPo(id))?.data ?? null)
      setEditingNo(false)
    } catch (e) {
      alert(e.message)
    } finally {
      setSavingNo(false)
    }
  }

  const saveTax = async (patch) => {
    if (['pending_management', 'approved'].includes(po.approval_status)
      && !window.confirm('Changing the tax sends this PO back to the Depot Manager to approve again. Continue?')) return
    setSavingTax(true)
    try {
      await updatePo(id, { withholding_type: po.withholding_type || 'none', ...patch })
      setPo((await getPo(id))?.data ?? null)
    } catch (e) {
      alert(e.message)
    } finally {
      setSavingTax(false)
    }
  }

  const changeStatus = async (status) => {
    setBusy(true)
    try {
      await updatePo(id, { status })
      setPo((await getPo(id))?.data ?? null)
    } catch (e) {
      alert(e.message)
    } finally {
      setBusy(false)
    }
  }

  const submitApproval = async () => {
    setBusy(true)
    try { await submitPoApproval(id); setPo((await getPo(id))?.data ?? null) } catch(e){ alert(e.message) } finally { setBusy(false) }
  }

  const approvalDecision = async action => {
    setBusy(true)
    try { await decidePo(id,{action, expected_stage: po.approval_status}); setPo((await getPo(id))?.data ?? null) } catch(e){ alert(e.message) } finally { setBusy(false) }
  }

  const saveDispatch = async e => {
    e.preventDefault(); setBusy(true)
    try {
      await updatePo(id, dispatchForm)
      setPo((await getPo(id))?.data ?? null); setDispatchForm(null)
    } catch (e2) { alert(e2.message) } finally { setBusy(false) }
  }

  const savePayment = async e => {
    e.preventDefault(); setBusy(true)
    try {
      await updatePo(id, { ...paymentForm, payment_status: 'paid' })
      setPo((await getPo(id))?.data ?? null); setPaymentForm(null)
    } catch (e2) { alert(e2.message) } finally { setBusy(false) }
  }

  const openEdit = () => setEditForm({
    date:             po.date ? String(po.date).slice(0, 10) : '',
    delivery_terms:   po.delivery_terms ?? '',
    delivery_period:  po.delivery_period ?? '',
    payment_terms:    po.payment_terms ?? '',
    receipt_location: po.receipt_location ?? '',
    comments:         po.comments ?? '',
    items: (po.items ?? []).map(it => ({
      id: it.id, prf_item_id: it.prf_item_id ?? null, item_description: it.item_description ?? '',
      stock: it.stock ?? '', average_con: it.average_con ?? '', qty: it.qty ?? '', unit: it.unit ?? 'pcs',
      unit_price: it.unit_price ?? '', remark: it.remark ?? '',
    })),
  })

  const setEditItem = (index, key, value) => setEditForm(f => ({
    ...f, items: f.items.map((it, i) => i === index ? { ...it, [key]: value } : it),
  }))

  const saveEdit = async e => {
    e.preventDefault(); setBusy(true)
    try {
      await updatePo(id, {
        ...editForm,
        items: editForm.items.map(it => ({
          ...it,
          qty: Number(it.qty),
          unit_price: it.unit_price === '' ? null : Number(it.unit_price),
          stock: it.stock || null, average_con: it.average_con || null, remark: it.remark || null,
        })),
      })
      setPo((await getPo(id))?.data ?? null); setEditForm(null)
    } catch (e2) { alert(e2.message) } finally { setBusy(false) }
  }

  const handleExcel = async () => {
    const { generatePO_Excel } = await import('../utils/generatePO_Excel')
    return generatePO_Excel(po)
  }

  if (loading) return (
    <div className="flex items-center justify-center py-32">
      <Loader2 className="w-8 h-8 animate-spin text-primary" />
    </div>
  )

  if (err || !po) return (
    <div className="p-6 max-w-3xl mx-auto">
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-center">
        <p className="text-sm font-bold text-red-700">{err || 'PO not found'}</p>
        <button onClick={() => navigate('/procurement')} className="mt-3 text-xs font-bold text-primary hover:underline">← Back</button>
      </div>
    </div>
  )

  const totals         = poTotals(po)
  const { subtotal }   = totals
  const grandTotal     = totals.total
  const canEditPo      = canEditData && po.status !== 'cancelled'
  const canEditTax     = canEditPo
  // The requester sees only the deliveries of their own order, never the prices.
  if (po.receipt_only) return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button onClick={() => navigate(-1)} aria-label="Back"
            className="shrink-0 rounded-lg border border-neutral-200 p-2 text-neutral-400 transition-colors hover:bg-neutral-50">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-2xl font-extrabold leading-tight text-secondary-700 sm:text-[28px]">
              <PackageCheck className="h-6 w-6 shrink-0 text-primary" /> Receive items
            </h1>
            <p className="mt-0.5 text-xs text-neutral-500">
              Purchase order {poNumber(po)}{po.prf_number && ` · Your request ${po.prf_number}`}{po.dispatched_at && ` · Sent to the vendor ${fmtShort(po.dispatched_at)}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {po.prf_id && (
            <button onClick={() => navigate(`/purchase-request/${po.prf_id}`)}
              className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-bold text-secondary transition hover:border-primary hover:text-primary">
              <FileText className="h-3.5 w-3.5" /> View my request
            </button>
          )}
          <span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold ${PO_STATUS_STYLES[po.status]}`}>{po.status === 'received' ? 'Partly received' : PO_STATUS_LABELS[po.status]}</span>
        </div>
      </div>
      <PoDeliveries po={po} requester onRefresh={load} />
    </div>
  )

  const goodsReceived  = ['received', 'completed'].includes(po.status)
  // After the Depot Manager approved, a change sends the PO back to him.
  const editResetsApproval = ['pending_management', 'approved'].includes(po.approval_status)

  return (
    <div className="p-4 sm:p-6 space-y-6">

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={() => navigate(-1)}
            className="p-2 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-neutral-400 transition-colors shrink-0">
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-2xl sm:text-[28px] font-extrabold text-secondary-700 leading-tight flex items-center gap-2">
              <FileText className="w-6 h-6 text-primary shrink-0" />
              {editingNo ? (
                <span className="flex items-center gap-1.5">
                  <input
                    autoFocus
                    value={poNoDraft}
                    onChange={e => setPoNoDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') savePoNumber(); if (e.key === 'Escape') setEditingNo(false) }}
                    className="text-base font-bold border border-primary rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-primary/30 w-52"
                  />
                  <button onClick={savePoNumber} disabled={savingNo}
                    className="p-1.5 rounded-lg bg-green-50 hover:bg-green-100 text-green-600 border border-green-200 transition-colors disabled:opacity-50">
                    {savingNo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  </button>
                  <button onClick={() => setEditingNo(false)} disabled={savingNo}
                    className="p-1.5 rounded-lg bg-neutral-50 hover:bg-neutral-100 text-neutral-500 border border-neutral-200 transition-colors">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  {po.po_number || <span className="text-lg text-neutral-400">PO number assigned after the last approval</span>}
                  {canEditData && po.po_number && (
                    <button onClick={startEditNo}
                      className="p-1 rounded-md text-neutral-300 hover:text-primary hover:bg-primary/10 transition-colors">
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </span>
              )}
            </h1>
            <p className="text-sm text-neutral-400 mt-1">
              PRF: <span className="font-semibold text-primary">{po.prf?.prf_number}</span>
              <span className="mx-2 opacity-40">·</span>
              Created {fmtShort(po.created_at)} by {po.creator?.name}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <span className={`inline-flex items-center px-3 py-1 text-xs font-bold rounded-full border ${PO_STATUS_STYLES[po.status]}`}>
            {PO_STATUS_LABELS[po.status]}
          </span>
          <span className="inline-flex items-center px-3 py-1 text-xs font-bold rounded-full border bg-amber-50 text-amber-700 border-amber-200 capitalize">Approval: {(po.approval_status||'draft').replaceAll('_',' ')}</span>
          {igis.map(g => (
            <button key={g.id} onClick={() => navigate(`/procurement/igi/${g.id}`)} title={g.igi_number}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors ${IGI_STATUS_STYLES[g.status]}`}>
              <ClipboardCheck className="w-3.5 h-3.5" />
              {igis.length > 1 ? g.igi_number : 'IGI'}: {IGI_STATUS_LABELS[g.status]}
            </button>
          ))}
          {canCreateIgi && (
            <button onClick={() => navigate(`/procurement/igi/new/${po.id}`)}
              title={hasLinkedIgi ? `${remainingQty} still to be received` : undefined}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-secondary-700 hover:bg-secondary-700/90 text-white text-xs font-bold rounded-lg transition-colors">
              <ClipboardCheck className="w-3.5 h-3.5" /> {hasLinkedIgi ? 'Create IGI for next delivery' : 'Create IGI'}
            </button>
          )}
          {canEditPo && (
            <button onClick={openEdit}
              className="flex items-center gap-2 px-4 py-2 bg-white hover:bg-neutral-50 border border-neutral-200 text-secondary-700 text-xs font-bold rounded-lg transition-colors">
              <Pencil className="w-3.5 h-3.5" /> Edit PO
            </button>
          )}
          <button onClick={handleExcel}
            className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white text-xs font-bold rounded-lg transition-colors">
            <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
          </button>
        </div>
      </div>

      {/* Info cards */}
      <div className="bg-white rounded-2xl border border-neutral-100 overflow-hidden">
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-neutral-100">
          {[
            ['Date',     fmtShort(po.date)],
            ['Category', po.category || '—'],
            ['Vendor',   po.vendor   || '—'],
            ['Ship To',  'Rotem SRS — 250 ST-Degla'],
          ].map(([k, v]) => (
            <div key={k} className="px-5 py-4">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider mb-1">{k}</p>
              <p className="text-xs font-semibold text-secondary-700">{v}</p>
            </div>
          ))}
        </div>
        {(po.vendor_address || po.vendor_contact || po.vendor_phone_email) && <div className="border-t border-neutral-100 px-5 py-3 text-xs text-neutral-600">
          <span className="font-semibold">Vendor details: </span>{[po.vendor_address, po.vendor_contact, po.vendor_phone_email].filter(Boolean).join(' · ')}
        </div>}
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-neutral-100 border-t border-neutral-100">
          {[
            ['Delivery Terms',   po.delivery_terms   || '—'],
            ['Delivery Period',  po.delivery_period  || '—'],
            ['Payment Terms',    po.payment_terms    || '—'],
            ['Receipt Location', po.receipt_location || '—'],
          ].map(([k, v]) => (
            <div key={k} className="px-5 py-4">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider mb-1">{k}</p>
              <p className="text-xs font-semibold text-secondary-700">{v}</p>
            </div>
          ))}
        </div>
        {po.comments && (
          <div className="px-5 py-4 border-t border-neutral-100 bg-neutral-50/50">
            <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider mb-1">Comments</p>
            <p className="text-xs text-secondary-700">{po.comments}</p>
          </div>
        )}
      </div>

      {/* Items table */}
      <div className="bg-white rounded-2xl border border-neutral-100 overflow-hidden">
        <div className="px-5 py-3 border-b border-neutral-100 bg-neutral-50/50 flex items-center justify-between">
          <p className="text-xs font-bold text-secondary-700">Items ({po.items?.length ?? 0})</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs" style={{ minWidth: 700 }}>
            <thead className="bg-neutral-50 border-b border-neutral-100">
              <tr>
                {['NO', 'Item Description', 'Stock', 'Avg Con', 'QTY', 'Unit', 'Unit Price', 'Total', 'Remark'].map(h => (
                  <th key={h} className="px-4 py-2.5 text-left text-[10px] font-bold text-neutral-400 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-50">
              {(po.items ?? []).map(it => (
                <tr key={it.id} className="hover:bg-neutral-50/50">
                  <td className="px-4 py-3 font-bold text-neutral-400">{it.no}</td>
                  <td className="px-4 py-3 font-semibold text-secondary-700">{it.item_description}</td>
                  <td className="px-4 py-3 text-neutral-500">{it.stock || '—'}</td>
                  <td className="px-4 py-3 text-neutral-500">{it.average_con || '—'}</td>
                  <td className="px-4 py-3 font-mono text-secondary-700">{it.qty}</td>
                  <td className="px-4 py-3 text-neutral-500">{it.unit}</td>
                  <td className="px-4 py-3 text-right text-neutral-600">EGP {fmt(it.unit_price)}</td>
                  <td className="px-4 py-3 text-right font-semibold text-secondary-700">EGP {fmt(it.total)}</td>
                  <td className="px-4 py-3 text-neutral-500">{it.remark || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div className="border-t border-neutral-100 px-5 py-4 flex justify-end">
          <div className="space-y-1.5 min-w-[240px] text-xs">
            <div className="flex justify-between">
              <span className="text-neutral-500">Subtotal</span>
              <span className="font-semibold text-secondary-700">EGP {fmt(subtotal)}</span>
            </div>
            <div className="flex justify-between items-center gap-3">
              <span className="text-neutral-500">
                {totals.vatLabel}
                {/* VAT is fixed; only a PO made without it before 2026-12-31 can still get it. */}
                {canEditTax && Number(po.vat_rate || 0) === 0 && Number(po.tax || 0) === 0 && (
                  <button type="button" disabled={savingTax} onClick={() => saveTax({ vat_rate: VAT_RATE })}
                    className="ml-2 font-bold text-primary hover:underline disabled:opacity-50">Apply {VAT_RATE}%</button>
                )}
              </span>
              <span className="text-neutral-600">+ EGP {fmt(po.tax)}</span>
            </div>
            <div className="flex justify-between items-center gap-3">
              {canEditTax ? (
                <select value={po.withholding_type || 'none'} disabled={savingTax}
                  onChange={e => saveTax({ withholding_type: e.target.value })}
                  className="px-2 py-1 text-xs border border-neutral-200 rounded-lg outline-none focus:border-primary text-neutral-600 font-semibold">
                  {WITHHOLDING_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              ) : <span className="text-neutral-500">{totals.whtLabel}</span>}
              <span className="text-neutral-600">{totals.additive ? '+' : '-'} EGP {fmt(po.withholding_tax)}</span>
            </div>
            <div className="flex justify-between text-sm font-extrabold border-t border-neutral-200 pt-2">
              <span className="text-secondary-700">TOTAL</span>
              <span className="text-primary">EGP {fmt(grandTotal)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Signatures */}
      <div className="bg-white rounded-2xl border border-neutral-100 overflow-hidden">
        <div className="px-5 py-3 border-b border-neutral-100 bg-neutral-50/50">
          <p className="text-xs font-bold text-secondary-700">Signatures{cycle.isDraft ? ' - DRAFT' : ''}</p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-neutral-100">
          {[
            ['Requester', po.prf?.prf_number, null, null, true],
            ['Procurement', cycle.approval('procurement')?.approver?.name, cycle.approval('procurement')?.approver?.e_signature, cycle.approval('procurement')?.acted_at],
            ['Logistics Manager', cycle.approval('logistics_manager')?.approver?.name, cycle.approval('logistics_manager')?.approver?.e_signature, cycle.approval('logistics_manager')?.acted_at],
            ['Depot Manager', cycle.approval('depot_manager')?.approver?.name, cycle.approval('depot_manager')?.approver?.e_signature, cycle.approval('depot_manager')?.acted_at],
          ].map(([label, name, signature, date, isRequester]) => (
            <div key={label} className="px-4 py-6 text-center">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider mb-2">{label}</p>
              <div className="h-14 flex items-center justify-center mx-2 mb-1">{isRequester ? <span className="text-xs font-bold text-secondary-700">{name || '—'}</span> : signature && <img src={signature} alt={`${label} signature`} className="max-w-full max-h-full object-contain" />}</div>
              {!isRequester && <><p className="text-[10px] text-neutral-500 truncate">{name || 'Pending'}</p><p className="text-[10px] text-neutral-300">{date ? fmtShort(date) : 'Signature & Date'}</p></>}
              {isRequester && <p className="text-[10px] text-neutral-300">PRF Number</p>}
            </div>
          ))}
        </div>
      </div>

      {po.status !== 'cancelled' && <PoDeliveries po={po} canRecord={canEdit} requester={Number(user?.id) === Number(po.prf?.requested_by)} onRefresh={load} />}
      {/* Status actions */}
      {/* A received PO changed after approval still needs the Depot Manager's approval again. */}
      {po.status !== 'cancelled' && (canApproveStage || (canEdit && !goodsReceived) || canSubmit) && (
        <div className="bg-white rounded-2xl border border-neutral-100 p-5 flex flex-wrap items-center justify-between gap-4">
          <p className="text-xs font-bold text-secondary-700">Update Status</p>
          <div className="flex gap-2 flex-wrap">
            {canSubmit && (
              <button onClick={submitApproval} disabled={busy}
                className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50">
                Submit Approval Cycle
              </button>
            )}
            {canApproveStage && <><button onClick={()=>approvalDecision('approve')} disabled={busy} className="px-4 py-2 text-xs font-bold text-white bg-green-600 rounded-lg">Approve Stage</button><button onClick={()=>approvalDecision('reject')} disabled={busy} className="px-4 py-2 text-xs font-bold text-red-600 bg-red-50 border border-red-200 rounded-lg">Reject</button></>}
            {canEdit && po.status === 'issued' && !po.dispatched_at && (
              <button onClick={() => setDispatchForm({dispatched_at:new Date().toISOString(),dispatched_to:po.vendor||'',dispatch_reference:''})} disabled={busy}
                className="px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors disabled:opacity-50">
                Record Vendor Dispatch
              </button>
            )}
            {canEdit && !goodsReceived && !confirmCancel && <button onClick={() => setConfirmCancel(true)} disabled={busy}
              className="px-4 py-2 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors disabled:opacity-50">
              Cancel PO
            </button>}
            {canEdit && !goodsReceived && confirmCancel && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5">
                <span className="text-xs text-red-700">Cancel this PO only? The PRF stays open{po.po_number && ` and ${po.po_number} goes to the next PO`}.</span>
                <button onClick={() => { setConfirmCancel(false); changeStatus('cancelled') }} disabled={busy}
                  className="px-3 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-md disabled:opacity-50">
                  Yes, cancel PO
                </button>
                <button onClick={() => setConfirmCancel(false)} disabled={busy}
                  className="px-3 py-1.5 text-xs font-semibold text-neutral-600 bg-white border border-neutral-200 rounded-md">
                  Keep
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {canEdit && ['received', 'completed'].includes(po.status) && po.payment_status !== 'paid' && (
        <div className="bg-white rounded-2xl border border-neutral-100 p-5 flex flex-wrap items-center justify-between gap-4">
          <div><p className="text-xs font-bold text-secondary-700">Supplier Payment</p><p className="text-[10px] text-neutral-400 mt-1">Record the agreed payment method and transaction reference.</p></div>
          <button onClick={() => setPaymentForm({payment_method:'bank_transfer',payment_reference:''})} className="px-4 py-2 text-xs font-bold text-white bg-primary rounded-lg">Record Payment</button>
        </div>
      )}

      {dispatchForm && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"><form onSubmit={saveDispatch} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6"><div className="flex items-center justify-between"><div><h2 className="font-extrabold text-secondary-700">Issue PO to Vendor</h2><p className="text-xs text-neutral-400">Creates the dispatch audit record required by the SOP.</p></div><button type="button" onClick={()=>setDispatchForm(null)}><X className="h-5 w-5"/></button></div><input required value={dispatchForm.dispatched_to} onChange={e=>setDispatchForm({...dispatchForm,dispatched_to:e.target.value})} placeholder="Vendor / recipient" className="w-full rounded-lg border px-3 py-2 text-sm"/><input required value={dispatchForm.dispatch_reference} onChange={e=>setDispatchForm({...dispatchForm,dispatch_reference:e.target.value})} placeholder="Email, courier, or dispatch reference" className="w-full rounded-lg border px-3 py-2 text-sm"/><button disabled={busy} className="w-full rounded-xl bg-primary py-3 font-bold text-white">Confirm Dispatch</button></form></div>}

      {editForm && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={saveEdit} className="w-full max-w-5xl max-h-[90vh] overflow-y-auto space-y-4 rounded-2xl bg-white p-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-extrabold text-secondary-700">Edit PO {po.po_number}</h2>
                <p className="text-xs text-neutral-400">Items already received in an IGI keep their link to it.</p>
              </div>
              <button type="button" onClick={() => setEditForm(null)}><X className="h-5 w-5" /></button>
            </div>
            {editResetsApproval && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                This PO is already approved by the Depot Manager. Saving a change sends it back to the Depot Manager to approve again.
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                ['date', 'Date', 'date'],
                ['delivery_terms', 'Delivery Terms'],
                ['delivery_period', 'Delivery Period'],
                ['payment_terms', 'Payment Terms'],
                ['receipt_location', 'Receipt Location'],
                ['comments', 'Comments'],
              ].map(([key, label, type]) => (
                <label key={key} className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                  {label}
                  <input type={type || 'text'} value={editForm[key]} onChange={e => setEditForm({ ...editForm, [key]: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm font-normal normal-case text-secondary-700 outline-none focus:border-primary" />
                </label>
              ))}
            </div>
            <div className="overflow-x-auto rounded-lg border border-neutral-100">
              <table className="w-full text-xs" style={{ minWidth: 760 }}>
                <thead className="bg-neutral-50">
                  <tr>{['NO', 'Item Description', 'QTY', 'Unit', 'Unit Price', 'Total', 'Remark'].map(h => (
                    <th key={h} className="px-3 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-neutral-400">{h}</th>
                  ))}</tr>
                </thead>
                <tbody className="divide-y divide-neutral-50">
                  {editForm.items.map((it, i) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2 font-bold text-neutral-400">{i + 1}</td>
                      <td className="px-3 py-2"><input required value={it.item_description} onChange={e => setEditItem(i, 'item_description', e.target.value)} className="w-full rounded border border-neutral-200 px-2 py-1.5" /></td>
                      <td className="px-3 py-2 w-24"><input required type="number" min="0" step="any" value={it.qty} onChange={e => setEditItem(i, 'qty', e.target.value)} className="w-full rounded border border-neutral-200 px-2 py-1.5" /></td>
                      <td className="px-3 py-2 w-24"><input value={it.unit} onChange={e => setEditItem(i, 'unit', e.target.value)} className="w-full rounded border border-neutral-200 px-2 py-1.5" /></td>
                      <td className="px-3 py-2 w-32"><input type="number" min="0" step="any" value={it.unit_price} onChange={e => setEditItem(i, 'unit_price', e.target.value)} className="w-full rounded border border-neutral-200 px-2 py-1.5" /></td>
                      <td className="px-3 py-2 w-32 text-right font-semibold text-secondary-700">EGP {fmt((Number(it.qty) || 0) * (Number(it.unit_price) || 0))}</td>
                      <td className="px-3 py-2"><input value={it.remark} onChange={e => setEditItem(i, 'remark', e.target.value)} className="w-full rounded border border-neutral-200 px-2 py-1.5" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditForm(null)} disabled={busy} className="h-9 rounded-md border border-neutral-200 px-4 text-xs font-bold text-neutral-600">Cancel</button>
              <button disabled={busy} className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-xs font-bold text-white disabled:opacity-50">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}Save changes
              </button>
            </div>
          </form>
        </div>
      )}

      {paymentForm && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"><form onSubmit={savePayment} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6"><div className="flex items-center justify-between"><div><h2 className="font-extrabold text-secondary-700">Record Supplier Payment</h2><p className="text-xs text-neutral-400">Payment is recorded only after receiving the goods.</p></div><button type="button" onClick={()=>setPaymentForm(null)}><X className="h-5 w-5"/></button></div><select value={paymentForm.payment_method} onChange={e=>setPaymentForm({...paymentForm,payment_method:e.target.value})} className="w-full rounded-lg border px-3 py-2 text-sm"><option value="bank_transfer">Bank transfer</option><option value="check">Check</option><option value="cash">Cash</option></select><input required value={paymentForm.payment_reference} onChange={e=>setPaymentForm({...paymentForm,payment_reference:e.target.value})} placeholder="Transaction / check / receipt reference" className="w-full rounded-lg border px-3 py-2 text-sm"/><button disabled={busy} className="w-full rounded-xl bg-primary py-3 font-bold text-white">Confirm Payment</button></form></div>}

    </div>
  )
}
