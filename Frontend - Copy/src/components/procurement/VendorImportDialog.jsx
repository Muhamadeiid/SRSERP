import { useRef, useState } from 'react'
import { ClipboardPaste, Download, FileUp, Loader2, X } from 'lucide-react'
import { importSuppliers } from '../../services/procurementRegistryService'
import { RATINGS, downloadVendorTemplate, readPastedRows, readVendorFile } from '../../utils/vendorImport'

const perf = r => r.ratings ? Math.round(RATINGS.reduce((s, [k, , w]) => s + r.ratings[k] / 5 * w, 0) * 100) : null
const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()

/** Import vendors from the Vendor Master List template (file or rows pasted from Excel). */
export default function VendorImportDialog({ existing = [], onClose, onDone }) {
  const fileRef = useRef(null)
  const [mode, setMode] = useState('file')
  const [paste, setPaste] = useState('')
  const [parsed, setParsed] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const known = new Set(existing.map(s => norm(s.company_name)))

  const take = res => {
    setError('')
    setResult(null)
    if (!res.rows.length && !res.problems.length) { setParsed(null); setError('No vendor rows found. The first column must be the Supplier Name.'); return }
    setParsed(res)
  }
  const pickFile = async e => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try { take(await readVendorFile(file)) } catch (x) { setParsed(null); setError(x.message) } finally { setBusy(false) }
  }
  const readPaste = () => take(readPastedRows(paste))

  const submit = async () => {
    setBusy(true); setError('')
    try {
      const res = await importSuppliers(parsed.rows)
      setResult(res.data)
      setParsed(null)
      await onDone?.()
    } catch (x) { setError(x.message) } finally { setBusy(false) }
  }

  return <div className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4">
    <div className="bg-white rounded-2xl w-full max-w-4xl max-h-[92vh] overflow-y-auto p-6 space-y-4">
      <div className="flex justify-between gap-3">
        <div>
          <h2 className="font-extrabold text-secondary-700">Import Vendors</h2>
          <p className="text-xs text-neutral-400">Vendor Master List SRS-PRC-P01-F03 · assessment F01 · evaluation F02</p>
        </div>
        <button type="button" onClick={onClose}><X /></button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setMode('file')} className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold ${mode === 'file' ? 'bg-primary text-white' : 'bg-neutral-100 text-secondary-700'}`}><FileUp className="w-3.5 h-3.5" />Excel file</button>
        <button type="button" onClick={() => setMode('paste')} className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold ${mode === 'paste' ? 'bg-primary text-white' : 'bg-neutral-100 text-secondary-700'}`}><ClipboardPaste className="w-3.5 h-3.5" />Paste from Excel</button>
        <button type="button" onClick={() => downloadVendorTemplate()} className="ml-auto flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold text-secondary-700"><Download className="w-3.5 h-3.5" />Download template</button>
      </div>

      {mode === 'file' ? <div className="rounded-xl border-2 border-dashed border-neutral-200 p-6 text-center space-y-2">
        <p className="text-xs text-neutral-500">Pick the vendor import file (.xlsx). If Excel saved it under ShadowCube it can't be read here: use Paste from Excel.</p>
        <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="rounded-lg bg-primary/10 px-4 py-2 text-xs font-bold text-primary">Choose file</button>
        <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={pickFile} />
      </div> : <div className="space-y-2">
        <p className="text-xs text-neutral-500">In Excel select the vendor rows (all columns, from Supplier Name to C-10; the header row is optional), copy, and paste here.</p>
        <textarea value={paste} onChange={e => setPaste(e.target.value)} rows={6} placeholder="Paste the rows copied from Excel…" className="w-full rounded-xl border p-3 font-mono text-[11px]" />
        <button type="button" disabled={!paste.trim()} onClick={readPaste} className="rounded-lg bg-primary/10 px-4 py-2 text-xs font-bold text-primary disabled:opacity-40">Read rows</button>
      </div>}

      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">{error}</div>}

      {parsed && <div className="space-y-3">
        {parsed.problems.length > 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          <b>Fix these rows first:</b>
          <ul className="mt-1 list-disc pl-5">{parsed.problems.slice(0, 12).map(p => <li key={p}>{p}</li>)}</ul>
          {parsed.problems.length > 12 && <p className="mt-1">…and {parsed.problems.length - 12} more</p>}
        </div>}
        <div className="border rounded-xl overflow-x-auto">
          <table className="w-full text-xs min-w-[720px]">
            <thead className="bg-neutral-50"><tr>{['#', 'Supplier', 'Specialities', 'Origin', 'Assessment', 'Perf. %', 'In system'].map(h => <th key={h} className="px-3 py-2 text-left text-[10px] uppercase text-neutral-400">{h}</th>)}</tr></thead>
            <tbody className="divide-y">{parsed.rows.map((r, i) => {
              const allYes = ['valid_commercial_registration', 'valid_tax_registration', 'technical_support_available', 'timely_competitive_quotations', 'clear_payment_lead_time', 'clear_warranty_terms', 'ehs_compliant'].every(k => r[k])
              const p = perf(r)
              const exists = known.has(norm(r.company_name))
              return <tr key={`${r.company_name}-${i}`}>
                <td className="px-3 py-2 text-neutral-400">{i + 1}</td>
                <td className="px-3 py-2 font-bold">{r.company_name}</td>
                <td className="px-3 py-2">{r.specialties || '—'}</td>
                <td className="px-3 py-2">{r.origin || '—'}</td>
                <td className="px-3 py-2">{allYes ? <span className="text-green-700 font-bold">Complete</span> : <span className="text-amber-700 font-bold">Incomplete → Pending</span>}</td>
                <td className={`px-3 py-2 font-bold ${p == null ? 'text-neutral-300' : p >= 70 ? 'text-green-700' : 'text-red-600'}`}>{p == null ? '—' : `${p}%`}</td>
                <td className="px-3 py-2">{exists ? <span className="text-blue-700">Exists · fill blanks only</span> : 'New'}</td>
              </tr>
            })}</tbody>
          </table>
        </div>
        <button type="button" disabled={busy || parsed.problems.length > 0 || !parsed.rows.length} onClick={submit} className="w-full py-3 rounded-xl bg-primary text-white font-bold disabled:opacity-40">
          {busy ? <Loader2 className="mx-auto w-4 h-4 animate-spin" /> : `Import ${parsed.rows.length} vendor${parsed.rows.length === 1 ? '' : 's'}`}
        </button>
      </div>}

      {result && <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-xs text-green-800 space-y-2">
        <p><b>Done.</b> {result.created} new · {result.updated} updated · {result.unchanged} already complete · {result.evaluations} evaluations recorded.</p>
        <div className="max-h-60 overflow-y-auto rounded-lg bg-white border border-green-100">
          <table className="w-full text-[11px]"><tbody className="divide-y">{result.rows.map(r => <tr key={r.row}>
            <td className="px-3 py-1.5 font-mono">{r.supplier_number}</td>
            <td className="px-3 py-1.5 font-bold">{r.company_name}</td>
            <td className="px-3 py-1.5 capitalize">{r.action}</td>
            <td className="px-3 py-1.5 capitalize">{String(r.status).replaceAll('_', ' ')}</td>
            <td className="px-3 py-1.5">{r.evaluation ? 'Evaluation added' : ''}</td>
          </tr>)}</tbody></table>
        </div>
      </div>}
    </div>
  </div>
}
