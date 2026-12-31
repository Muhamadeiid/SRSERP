import { useEffect, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { evaluateSupplier, getEvaluationSuggestion } from '../../services/procurementRegistryService'
import { EVALUATION_CRITERIA, grandTotal, weightedPercentage } from '../../utils/vendorEvaluation'

const SOURCE_STYLE = { records: 'text-green-700', last: 'text-blue-700', assessment: 'text-violet-700' }

/** F02, filled in by the system; Procurement can change a score before saving. */
export default function VendorEvaluationDialog({ supplier, onClose, onSaved }) {
  const [ratings, setRatings] = useState({})
  const [suggestion, setSuggestion] = useState(null)
  const [notes, setNotes] = useState('')
  const [number, setNumber] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    getEvaluationSuggestion(supplier.id).then(({ data }) => {
      if (!active) return
      setSuggestion(data)
      setNumber(data.next_number)
      const measured = Object.fromEntries(Object.entries(data.scores).filter(([, s]) => s.score).map(([key, s]) => [key, s.score]))
      setRatings(chosen => ({ ...measured, ...chosen }))
    }).catch(e => { if (active) { setSuggestion({ scores: {} }); setError(e.message) } })
    return () => { active = false }
  }, [supplier.id])

  const missing = EVALUATION_CRITERIA.filter(([key]) => !ratings[key]).length
  const save = async e => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const res = await evaluateSupplier(supplier.id, {
        ratings, notes,
        // Left as suggested, the server gives the next free number.
        ...(number.trim() && number.trim() !== suggestion.next_number ? { evaluation_number: number.trim().toUpperCase() } : {}),
      })
      await onSaved(res.data)
    } catch (err) { setError(err.message); setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
      <form onSubmit={save} role="dialog" aria-modal="true" aria-label="Vendor evaluation" className="max-h-[92vh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-2xl bg-white p-6">
        <div className="flex justify-between gap-4">
          <div>
            <h2 className="font-extrabold text-secondary-700">Vendor Evaluation — {supplier.company_name}</h2>
            <p className="text-xs text-neutral-400">SRS-PRC-P01-F02 · 1 to 5{suggestion?.since ? ` · records since ${new Date(suggestion.since).toLocaleDateString('en-GB')}` : ''}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close"><X /></button>
        </div>
        {!suggestion ? <p className="flex items-center gap-2 py-6 text-sm text-neutral-400"><Loader2 className="h-4 w-4 animate-spin" /> Checking the vendor's records…</p> : (
          <div className="divide-y divide-neutral-100">
            {EVALUATION_CRITERIA.map(([key, label]) => {
              const auto = suggestion.scores[key]
              return (
                <div key={key} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="min-w-[220px] flex-1">
                    <p className="text-xs font-semibold text-secondary-700">{label}</p>
                    <p className="mt-0.5 text-[11px] text-neutral-400">
                      {auto?.score ? <><b className={SOURCE_STYLE[auto.source]}>System: {auto.score}</b> · {auto.basis}</> : <><b className="text-amber-700">Rate it yourself</b>{auto && ` · ${auto.basis}`}</>}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    {[1, 2, 3, 4, 5].map(n => (
                      <button type="button" key={n} aria-label={`${label} ${n}`} aria-pressed={ratings[key] === n} onClick={() => setRatings({ ...ratings, [key]: n })}
                        className={`h-8 w-8 rounded-lg text-xs font-bold ${ratings[key] === n ? 'bg-primary text-white' : 'bg-neutral-100 hover:bg-neutral-200'}`}>{n}</button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        <p className="rounded-xl bg-neutral-50 px-4 py-3 text-[11px] leading-relaxed text-neutral-500">
          <b>5</b> Excellent · <b>4</b> Good · <b>3</b> Acceptable · <b>2</b> Needs improvement · <b>1</b> Unacceptable.
          {' '}Quotation response, delivery, quality and EHS: 98% and above = 5, 95% = 4, 90% = 3, 85% = 2, lower = 1.
          {' '}Price above the cheapest other offer: none = 5, up to 5% = 4, 10% = 3, 20% = 2, more = 1.
        </p>
        <label className="flex flex-wrap items-center gap-3 text-xs font-bold text-neutral-500">VE Number
          <input value={number} onChange={e => setNumber(e.target.value)} placeholder="VEF-EG1-006" className="w-44 rounded-lg border px-3 py-2 font-mono font-normal text-secondary-700" />
          <span className="font-normal text-neutral-400">Change it to follow the paper forms; the next evaluations continue from it.</span>
        </label>
        <textarea value={notes} maxLength={2000} onChange={e => setNotes(e.target.value)} placeholder="Notes" className="w-full rounded-xl border p-3 text-sm" />
        {suggestion?.blocked && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">{suggestion.blocked}, so this cannot be saved now.</p>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-bold text-secondary-700">
            {missing ? <span className="text-amber-700">{missing} criteria still to rate</span> : <>Grand total {grandTotal(ratings)} / 50 · Performance {weightedPercentage(ratings)}%</>}
          </p>
          <button disabled={busy || !suggestion || !!suggestion.blocked || missing > 0} className="rounded-xl bg-primary px-6 py-3 font-bold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save & download Word'}</button>
        </div>
      </form>
    </div>
  )
}
