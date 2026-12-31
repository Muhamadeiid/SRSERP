import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, X, Trash2, FileText, Loader2 } from 'lucide-react'
import { createQuotation, deleteQuotation } from '../../services/procurementRegistryService'
import { vendorContactFields } from '../../utils/vendorDetails'

const fmtMoney = n => Number(n || 0).toLocaleString('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtDate = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const today = () => new Date().toISOString().slice(0, 10)
const INPUT = 'w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30'
const LABEL = 'block text-[10px] font-bold text-neutral-400 uppercase tracking-wider mb-1'

/**
 * Quotations of a PRF. Each quotation covers some of the PRF items with a
 * price per item; items left out wait for another quotation, and every
 * quotation becomes its own PO. The PRF completes itself once all items
 * are quoted.
 */
export default function QuotationsPanel({ prf, quotations, suppliers, canManage, canCreatePO, onChanged }) {
  const navigate = useNavigate()
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const items = prf.items ?? []
  const quotedIds = useMemo(() => new Set(quotations.flatMap(q => (q.items ?? []).map(i => Number(i.prf_item_id)))), [quotations])
  const openItems = items.filter(it => !quotedIds.has(Number(it.id)))
  const itemQuotes = quotations.filter(q => (q.items ?? []).length > 0)
  const legacyQuotes = quotations.filter(q => (q.items ?? []).length === 0)
  const canAdd = canManage && ['approved', 'completed'].includes(prf.status) && openItems.length > 0

  const startQuote = () => {
    setErr('')
    setForm({
      supplier_id: '', supplier_address: '', supplier_contact: '', supplier_phone: '', supplier_email: '', reference: '',
      received_date: today(), delivery_time: '', lead_time_weeks: '', minimum_order_quantity: '', expiry_date: '', notes: '',
      rows: openItems.map(it => ({ prf_item_id: it.id, description: it.description, qty: Number(it.quantity), unit: it.unit, unit_price: '', include: true })),
    })
  }

  const pickSupplier = id => {
    const s = suppliers.find(x => String(x.id) === String(id))
    setForm(f => ({
      ...f,
      supplier_id: id,
      ...vendorContactFields(s),
    }))
  }

  const missingDetails = form?.supplier_id
    ? [['supplier_address', 'address'], ['supplier_contact', 'contact person'], ['supplier_phone', 'phone'], ['supplier_email', 'e-mail']]
      .filter(([k]) => !vendorContactFields(suppliers.find(x => String(x.id) === String(form.supplier_id)))[k]).map(([, l]) => l)
    : []

  const setRow = (idx, patch) => setForm(f => ({ ...f, rows: f.rows.map((r, i) => i === idx ? { ...r, ...patch } : r) }))
  const included = form ? form.rows.filter(r => r.include) : []
  const grandTotal = included.reduce((s, r) => s + (Number(r.unit_price) || 0) * r.qty, 0)

  const save = async e => {
    e.preventDefault()
    if (included.length === 0) { setErr('Keep at least one item in this quotation'); return }
    if (included.some(r => r.unit_price === '' || Number(r.unit_price) < 0)) { setErr('Enter the price of every item kept in the quotation'); return }
    setBusy(true); setErr('')
    try {
      await createQuotation(prf.id, {
        supplier_id: Number(form.supplier_id),
        supplier_address: form.supplier_address || null,
        supplier_phone: form.supplier_phone || null,
        supplier_contact: form.supplier_contact || null,
        supplier_email: form.supplier_email || null,
        reference: form.reference || null,
        received_date: form.received_date,
        delivery_time: form.delivery_time || null,
        lead_time_days: form.lead_time_weeks === '' ? null : Math.round(Number(form.lead_time_weeks) * 7),
        minimum_order_quantity: form.minimum_order_quantity === '' ? null : Number(form.minimum_order_quantity),
        expiry_date: form.expiry_date || null,
        notes: form.notes || null,
        items: included.map(r => ({ prf_item_id: r.prf_item_id, unit_price: Number(r.unit_price) })),
      })
      setForm(null)
      await onChanged()
    } catch (e2) { setErr(e2.message || 'Failed to save the quotation') } finally { setBusy(false) }
  }

  const remove = async q => {
    if (!window.confirm(`Remove the quotation from ${q.supplier?.company_name ?? 'this supplier'}? Its items go back to "waiting for a quotation".`)) return
    setBusy(true)
    try { await deleteQuotation(prf.id, q.id); await onChanged() }
    catch (e) { alert(e.message || 'Failed to remove the quotation') } finally { setBusy(false) }
  }

  const activePo = q => (q.purchase_orders ?? []).find(po => po.status !== 'cancelled')

  return (
    <div className="bg-white rounded-2xl border border-neutral-100 overflow-hidden">
      <div className="px-5 py-3 border-b bg-neutral-50 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-secondary-700">Quotations</p>
          <p className="text-[10px] text-neutral-400">
            {items.length - openItems.length} of {items.length} items quoted
            {openItems.length > 0 && itemQuotes.length > 0 && ` · ${openItems.length} waiting for a quotation`}
          </p>
        </div>
        {canAdd && (
          <button onClick={startQuote} className="flex items-center gap-1 px-3 py-1.5 bg-primary text-white rounded-lg text-xs font-bold">
            <Plus className="w-3.5 h-3.5" />Add Quote
          </button>
        )}
      </div>

      {itemQuotes.length === 0 && legacyQuotes.length === 0 && (
        <p className="px-5 py-6 text-xs text-neutral-400 text-center">No quotations yet.</p>
      )}

      <div className="divide-y divide-neutral-100">
        {itemQuotes.map((q, n) => {
          const po = activePo(q)
          return (
            <div key={q.id} className="px-5 py-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-extrabold text-secondary-700">Quotation {n + 1} — {q.supplier?.company_name ?? '—'}</p>
                  <p className="text-[11px] text-neutral-500">
                    Date {fmtDate(q.received_date)} · Delivery {q.delivery_time || '—'} · Expires {fmtDate(q.expiry_date)}
                    {q.reference && ` · Ref ${q.reference}`}
                  </p>
                  <p className="text-[11px] text-neutral-400">{[q.supplier_address, q.supplier_contact, q.supplier_phone, q.supplier_email].filter(Boolean).join(' · ') || '—'}</p>
                </div>
                <div className="flex items-center gap-2">
                  {po ? (
                    <button onClick={() => navigate(`/purchase-order/${po.id}`)}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-neutral-200 text-secondary text-xs font-bold rounded-lg hover:bg-neutral-50">
                      <FileText className="w-3.5 h-3.5" /> {po.po_number || 'PO (no number yet)'}
                    </button>
                  ) : canCreatePO && (
                    <button onClick={() => navigate(`/purchase-order/new/${prf.id}?quote=${q.id}`)}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white text-xs font-bold rounded-lg">
                      <FileText className="w-3.5 h-3.5" /> Create PO
                    </button>
                  )}
                  {!po && canManage && prf.status !== 'closed' && (
                    <button onClick={() => remove(q)} disabled={busy} title="Remove quotation"
                      className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg disabled:opacity-50">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs min-w-[560px]">
                  <thead className="bg-neutral-50">
                    <tr>{['Item', 'Qty', 'Unit', 'Price', 'Total'].map(h => <th key={h} className="px-3 py-2 text-left text-[10px] text-neutral-400 uppercase">{h}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-50">
                    {q.items.map(it => (
                      <tr key={it.id}>
                        <td className="px-3 py-2 font-semibold text-secondary-700">{it.description}</td>
                        <td className="px-3 py-2 font-mono">{it.qty}</td>
                        <td className="px-3 py-2 text-neutral-500">{it.unit || '—'}</td>
                        <td className="px-3 py-2 font-mono">{fmtMoney(it.unit_price)}</td>
                        <td className="px-3 py-2 font-mono font-bold">{fmtMoney(it.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-neutral-200">
                      <td colSpan={4} className="px-3 py-2 text-right text-[10px] font-bold text-neutral-500 uppercase">Total</td>
                      <td className="px-3 py-2 font-mono font-extrabold text-secondary-700">EGP {fmtMoney(q.price_before_vat)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )
        })}

        {legacyQuotes.length > 0 && (
          <div className="px-5 py-4">
            <p className="text-[10px] font-bold text-neutral-400 uppercase mb-2">Earlier quotations (whole PRF)</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs min-w-[560px]">
                <thead className="bg-neutral-50">
                  <tr>{['Supplier', 'Reference', 'Received', 'Expiry', 'Before VAT', 'VAT', 'Selected'].map(h => <th key={h} className="px-3 py-2 text-left text-[10px] text-neutral-400 uppercase">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-neutral-50">
                  {legacyQuotes.map(q => (
                    <tr key={q.id}>
                      <td className="px-3 py-2 font-bold">{q.supplier?.company_name ?? '—'}</td>
                      <td className="px-3 py-2">{q.reference || '—'}</td>
                      <td className="px-3 py-2">{fmtDate(q.received_date)}</td>
                      <td className="px-3 py-2">{fmtDate(q.expiry_date)}</td>
                      <td className="px-3 py-2">EGP {fmtMoney(q.price_before_vat)}</td>
                      <td className="px-3 py-2">EGP {fmtMoney(q.vat)}</td>
                      <td className="px-3 py-2">{q.selected ? '✓' : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {form && (
        <div className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={save} className="bg-white rounded-2xl p-6 w-full max-w-3xl max-h-[92vh] overflow-y-auto space-y-4">
            <div className="flex justify-between">
              <div>
                <h2 className="font-extrabold text-secondary-700">Add Quotation</h2>
                <p className="text-xs text-neutral-400">PRF {prf.prf_number} — remove any item that is not in this quotation; it stays open for another one.</p>
              </div>
              <button type="button" onClick={() => setForm(null)}><X /></button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <label className="sm:col-span-2"><span className={LABEL}>Supplier Name</span>
                <select required value={form.supplier_id} onChange={e => pickSupplier(e.target.value)} className={INPUT}>
                  <option value="">Select approved supplier</option>
                  {/* Only approved suppliers can quote; the others are listed so a new supplier is not "missing". */}
                  {suppliers.map(s => <option value={s.id} key={s.id} disabled={s.status !== 'approved'}>{s.company_name}{s.status === 'approved' ? '' : ` — ${s.status === 'pending' ? 'assessment incomplete' : s.status.replace('_', '-')}`}</option>)}
                </select>
                {suppliers.some(s => s.status !== 'approved') && <span className="mt-1 block text-[11px] text-neutral-400">Greyed-out suppliers need their assessment completed in Procurement Records → Suppliers.</span>}
              </label>
              {missingDetails.length > 0 && (
                <p className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  The vendor record has no {missingDetails.join(', ')}. Type it below and it is saved for next time.
                </p>
              )}
              <label className="sm:col-span-2"><span className={LABEL}>Address</span>
                <input value={form.supplier_address} onChange={e => setForm({ ...form, supplier_address: e.target.value })} className={INPUT} />
              </label>
              <label><span className={LABEL}>Contact Person</span>
                <input maxLength={255} value={form.supplier_contact} onChange={e => setForm({ ...form, supplier_contact: e.target.value })} className={INPUT} />
              </label>
              <label><span className={LABEL}>E-mail</span>
                <input maxLength={255} value={form.supplier_email} onChange={e => setForm({ ...form, supplier_email: e.target.value })} className={INPUT} />
              </label>
              <label><span className={LABEL}>Phone</span>
                <input value={form.supplier_phone} onChange={e => setForm({ ...form, supplier_phone: e.target.value })} className={INPUT} />
              </label>
              <label><span className={LABEL}>Quotation Date</span>
                <input required type="date" value={form.received_date} onChange={e => setForm({ ...form, received_date: e.target.value })} className={INPUT} />
              </label>
              <label><span className={LABEL}>Delivery Time</span>
                <input value={form.delivery_time} placeholder="e.g. 2 weeks" onChange={e => setForm({ ...form, delivery_time: e.target.value })} className={INPUT} />
              </label>
              <label><span className={LABEL}>Lead Time (weeks)</span>
                <input type="number" min="0" step="0.5" value={form.lead_time_weeks} onChange={e => setForm({ ...form, lead_time_weeks: e.target.value })} className={INPUT} />
              </label>
              <label><span className={LABEL}>MOQ (optional)</span>
                <input type="number" min="0" step="any" value={form.minimum_order_quantity} onChange={e => setForm({ ...form, minimum_order_quantity: e.target.value })} className={INPUT} />
              </label>
              <label><span className={LABEL}>Quotation Expiry</span>
                <input type="date" min={form.received_date} value={form.expiry_date} onChange={e => setForm({ ...form, expiry_date: e.target.value })} className={INPUT} />
              </label>
              <label className="sm:col-span-2"><span className={LABEL}>Quotation Reference (optional)</span>
                <input value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} className={INPUT} />
              </label>
            </div>

            <div className="border border-neutral-100 rounded-xl overflow-x-auto">
              <table className="w-full text-xs min-w-[560px]">
                <thead className="bg-neutral-50">
                  <tr>{['Item', 'Qty', 'Price', 'Total', ''].map(h => <th key={h} className="px-3 py-2 text-left text-[10px] text-neutral-400 uppercase">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-neutral-50">
                  {form.rows.map((r, i) => (
                    <tr key={r.prf_item_id} className={r.include ? '' : 'opacity-40'}>
                      <td className={`px-3 py-2 font-semibold text-secondary-700 ${r.include ? '' : 'line-through'}`}>{r.description}</td>
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{r.qty} {r.unit}</td>
                      <td className="px-3 py-2">
                        <input type="number" min="0" step="any" disabled={!r.include} value={r.unit_price}
                          onChange={e => setRow(i, { unit_price: e.target.value })}
                          className="w-28 border border-neutral-200 rounded-lg px-2 py-1.5 text-sm font-mono" />
                      </td>
                      <td className="px-3 py-2 font-mono font-bold">{r.include ? fmtMoney((Number(r.unit_price) || 0) * r.qty) : '—'}</td>
                      <td className="px-3 py-2 text-right">
                        {r.include ? (
                          <button type="button" onClick={() => setRow(i, { include: false })} title="Not in this quotation"
                            className="p-1 text-red-500 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4" /></button>
                        ) : (
                          <button type="button" onClick={() => setRow(i, { include: true })}
                            className="px-2 py-1 text-[11px] font-bold text-primary hover:bg-primary/10 rounded">Add back</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-neutral-200">
                    <td colSpan={3} className="px-3 py-2 text-right text-[10px] font-bold text-neutral-500 uppercase">Total</td>
                    <td colSpan={2} className="px-3 py-2 font-mono font-extrabold text-secondary-700">EGP {fmtMoney(grandTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="Notes (optional)" rows={2} className={INPUT + ' resize-none'} />

            {err && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{err}</p>}

            <button disabled={busy} className="w-full py-3 bg-primary text-white rounded-xl font-bold flex items-center justify-center gap-2 disabled:opacity-60">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} Save Quotation ({included.length} item{included.length === 1 ? '' : 's'})
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
