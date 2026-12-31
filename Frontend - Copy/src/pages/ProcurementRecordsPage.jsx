import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSelector } from 'react-redux'
import { useSearchParams } from 'react-router-dom'
import { Ban, Building2, Calculator, ClipboardCheck, ClipboardX, Download, FileSpreadsheet, Loader2, Plus, RefreshCw, RotateCcw, Search, Star, Upload, X } from 'lucide-react'
import {
  createBudget, createSupplier, getEvaluationSuggestion, decideBudget, updateSupplier,
  getBudgets, getControlLog, getRejectedGoods, getSuppliers, updateRejectedGood,
} from '../services/procurementRegistryService'
import { getPrfs } from '../services/prfService'
import VendorImportDialog from '../components/procurement/VendorImportDialog'
import VendorEvaluationDialog from '../components/procurement/VendorEvaluationDialog'

const CRITERIA = [
  ['valid_commercial_registration', 'Valid Commercial registration'],
  ['valid_tax_registration', 'Tax Identification Number / valid certificate'],
  ['technical_support_available', 'Availability of technical support team'],
  ['timely_competitive_quotations', 'Timely quotations with competitive pricing'],
  ['clear_payment_lead_time', 'Clear payment terms and lead time'],
  ['clear_warranty_terms', 'Clear warranty terms and conditions'],
  ['ehs_compliant', 'Inherent to EHS requirements'],
]
// What still blocks a supplier from being Approved (and from quotations).
const missingCriteria = s => {
  const missing = CRITERIA.filter(([k]) => !s[k]).map(([, label]) => label)
  if (s.is_contractor && (!s.ohs_instructions_acknowledged_at || !s.ohs_acknowledgement_reference)) missing.push('Contractor OH&S acknowledgement')
  return missing
}
const assessmentForm = s => ({
  ...emptySupplier,
  ...Object.fromEntries(Object.keys(emptySupplier).map(k => [k, s[k] ?? emptySupplier[k]])),
  ohs_instructions_acknowledged_at: s.ohs_instructions_acknowledged_at ? String(s.ohs_instructions_acknowledged_at).slice(0, 10) : '',
  id: s.id,
})
const STATUS = {
  approved: 'bg-green-50 text-green-700 border-green-200', pending: 'bg-amber-50 text-amber-700 border-amber-200',
  re_evaluation: 'bg-orange-50 text-orange-700 border-orange-200', suspended: 'bg-red-50 text-red-700 border-red-200',
  pending_depot: 'bg-amber-50 text-amber-700 border-amber-200', pending_management: 'bg-blue-50 text-blue-700 border-blue-200',
  rejected: 'bg-red-50 text-red-700 border-red-200', draft: 'bg-neutral-100 text-neutral-600 border-neutral-200',
}
const emptySupplier = {
  company_name: '', company_address: '', interface_person: '', business_type: '', phone_email: '',
  locations_count: '', specialties: '', lead_time: '', origin: '', contact_number: '',
  is_contractor: false, ohs_instructions_acknowledged_at: '', ohs_acknowledgement_reference: '',
  ...Object.fromEntries(CRITERIA.map(([k]) => [k, false])),
}
const emptyBudgetItem = () => ({ category: 'Consumables', description: '', delivery_term: '', stock: '', average_usage: '', quantity: 1, unit: 'pcs', unit_price: 0, vat_rate: 14, withholding_rate: 1, notes: '' })
const fmt = d => d ? new Date(d).toLocaleDateString('en-GB') : '—'
const money = n => Number(n || 0).toLocaleString('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const nextBudgetPeriod = () => { const d=new Date(); d.setMonth(d.getMonth()+1); return {year:d.getFullYear(),month:d.getMonth()+1} }
// First evaluation after 3 transactions, then when the next one is due (opens a week before).
const evaluationOpen = s => s.successful_deliveries >= 3
  && (!s.next_evaluation_at || new Date(s.next_evaluation_at) <= new Date(Date.now() + 7 * 86400000))

const RECORD_TABS = ['suppliers', 'budgets', 'rejected', 'log']

function Badge({ value }) {
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold capitalize ${STATUS[value] || STATUS.draft}`}>{String(value || '—').replaceAll('_', ' ')}</span>
}

export default function ProcurementRecordsPage() {
  const { user } = useSelector(s => s.auth)
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab')
  const [tab, setTab] = useState(RECORD_TABS.includes(requestedTab) ? requestedTab : 'suppliers')
  const [data, setData] = useState({ suppliers: [], budgets: [], rejected: [], log: [] })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [logPage, setLogPage] = useState(1)
  const [logPages, setLogPages] = useState(1)
  const [logLoading, setLogLoading] = useState(false)
  const [logRefresh, setLogRefresh] = useState(0)
  const [supplierForm, setSupplierForm] = useState(null)
  const [selectedSupplierId, setSelectedSupplierId] = useState('')
  const [importing, setImporting] = useState(false)
  const [evaluation, setEvaluation] = useState(null)
  const [budgetForm, setBudgetForm] = useState(null)
  const canManage = ['admin', 'depot_manager', 'procurement', 'purchasing'].includes(user?.role)

  const load = useCallback(async () => {
    setLoading(true); setError('')
    setLogRefresh(value => value + 1)
    try {
      const [s, b, r] = await Promise.all([getSuppliers(), getBudgets(), getRejectedGoods()])
      setData(previous => ({ ...previous, suppliers: s.data || [], budgets: b.data || [], rejected: r.data || [] }))
    } catch (e) { setError(e.message) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (tab !== 'log') return
    let active = true
    const timer = setTimeout(async () => {
      setLogLoading(true)
      try {
        const response = await getControlLog({ per_page: 50, page: logPage, search: search.trim(), summary: 1 })
        if (!active) return
        setData(previous => ({ ...previous, log: response.data || [] }))
        setLogPages(response.pagination?.last_page || 1)
      } catch (e) { if (active) setError(e.message) } finally { if (active) setLogLoading(false) }
    }, search ? 300 : 0)
    return () => { active = false; clearTimeout(timer) }
  }, [tab, logPage, search, logRefresh])
  useEffect(() => {
    const nextTab = searchParams.get('tab')
    if (RECORD_TABS.includes(nextTab)) setTab(nextTab)
  }, [searchParams])

  const selectTab = (nextTab) => {
    setTab(nextTab)
    setSearch('')
    setLogPage(1)
    setSearchParams({ tab: nextTab }, { replace: true })
  }

  const suppliers = useMemo(() => {
    const q = search.trim().toLowerCase()
    return !q ? data.suppliers : data.suppliers.filter(s => `${s.supplier_number} ${s.company_name} ${s.specialties} ${s.interface_person}`.toLowerCase().includes(q))
  }, [data.suppliers, search])
  const log = data.log

  const saveSupplier = async e => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const { id, ...payload } = { ...supplierForm, locations_count: supplierForm.locations_count || null }
      if (id) await updateSupplier(id, payload)
      else await createSupplier(payload)
      setSupplierForm(null); await load()
    }
    catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const toggleSupplier = async supplier => {
    const suspending = supplier.status !== 'suspended'
    if (!window.confirm(`${suspending ? 'Suspend' : 'Reactivate'} ${supplier.company_name}?`)) return
    setBusy(true); setError('')
    try {
      await updateSupplier(supplier.id, { status: suspending ? 'suspended' : (missingCriteria(supplier).length ? 'pending' : 'approved') })
      await load()
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  // The saved evaluation; before the first one, a preliminary form with the system's scores.
  const printEvaluation = async (supplier, saved = supplier.evaluations?.[0]) => {
    setError('')
    try {
      let row = saved
      if (!row) {
        const { data: suggestion } = await getEvaluationSuggestion(supplier.id)
        row = {
          evaluation_date: new Date().toLocaleDateString('en-CA'), preparer: user,
          ratings: Object.fromEntries(Object.entries(suggestion.scores).map(([key, s]) => [key, s.score])),
        }
      }
      const { generateVendorEvaluation } = await import('../utils/generateVendorEvaluation')
      await generateVendorEvaluation(supplier, row)
    } catch (err) { setError(err.message || 'Could not build the evaluation form') }
  }
  const saveBudget = async e => {
    e.preventDefault(); setBusy(true); setError('')
    try { await createBudget(budgetForm); setBudgetForm(null); await load() }
    catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const budgetDecision = async (id, action) => {
    setBusy(true); setError('')
    try { await decideBudget(id, { action }); await load() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const exportRegister = async () => {
    const { generateProcurementRegister } = await import('../utils/generateProcurementRegister')
    const response = await getControlLog()
    return generateProcurementRegister({ ...data, log: response.data || [] })
  }
  const prepareBudgetFromPrfs = async () => {
    setBusy(true); setError('')
    try {
      const period = nextBudgetPeriod()
      const response = await getPrfs({ status: 'approved' })
      const items = (response?.data || []).flatMap(prf => (prf.items || [])
        .filter(item => { if (!item.required_by_date) return true; const d=new Date(item.required_by_date); return d.getFullYear()===period.year && d.getMonth()+1===period.month })
        .map(item => ({ ...emptyBudgetItem(), category:prf.material_category?.[0] || 'Consumables', description:item.description, quantity:Number(item.quantity||0), unit:item.unit||'pcs', notes:`PRF ${prf.prf_number}` })))
      if (!items.length) throw new Error('No approved PRF items were found for the next budget period')
      setBudgetForm({ ...period, items })
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const tabs = [
    ['suppliers', 'Vendors', Building2], ['budgets', 'Budget Plan', Calculator],
    ['rejected', 'Rejected Goods', ClipboardX], ['log', 'PO & PR Control', FileSpreadsheet],
  ]

  return <div className="p-4 sm:p-6 space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-extrabold text-secondary-700">Procurement Management</h1><p className="text-sm text-neutral-400 mt-1">Supplier management, purchasing controls and live traceability</p></div>
      <div className="flex gap-2"><button onClick={exportRegister} disabled={loading} className="flex items-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-xs font-bold text-secondary-700"><Download className="h-4 w-4"/>Export SOP Register</button><button onClick={load} className="p-2.5 rounded-xl border bg-white text-neutral-500"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></button></div>
    </div>
    <div className="flex flex-wrap gap-2 border-b border-neutral-200">
      {tabs.map(item => {
        const [key, label] = item
        const TabIcon = item[2]
        return <button key={key} onClick={() => selectTab(key)} className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 ${tab === key ? 'border-primary text-primary' : 'border-transparent text-neutral-400'}`}><TabIcon className="w-4 h-4" />{label}</button>
      })}
    </div>
    {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
    {loading ? <div className="py-20 flex justify-center"><Loader2 className="w-7 h-7 animate-spin text-primary" /></div> : <>
      {(tab === 'suppliers' || tab === 'log') && <div className="relative max-w-md"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-300" /><input value={search} onChange={e => { setSearch(e.target.value); if (tab === 'log') setLogPage(1) }} placeholder="Search..." className="w-full pl-10 pr-3 py-2.5 rounded-xl border border-neutral-200 bg-white text-sm outline-none focus:border-primary" /></div>}

      {tab === 'suppliers' && <section className="space-y-4">
        {canManage && <div className="flex flex-wrap gap-2"><button onClick={() => setSupplierForm({ ...emptySupplier })} className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-xs font-bold"><Plus className="w-4 h-4" />New Supplier Assessment</button><button onClick={() => setImporting(true)} className="flex items-center gap-2 px-4 py-2.5 rounded-xl border bg-white text-secondary-700 text-xs font-bold"><Upload className="w-4 h-4" />Import Vendors (Excel)</button></div>}
        {canManage && <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Vendor to suspend or reactivate" className="min-w-56 rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm" value={selectedSupplierId} onChange={e => setSelectedSupplierId(e.target.value)}>
            <option value="">Select vendor</option>
            {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.company_name} ({supplier.status})</option>)}
          </select>
          {selectedSupplierId && (() => {
            const supplier = suppliers.find(s => String(s.id) === selectedSupplierId)
            return supplier && <button type="button" disabled={busy} onClick={() => toggleSupplier(supplier)} className="inline-flex items-center gap-2 rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-50">
              {supplier.status === 'suspended' ? <RotateCcw className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
              {supplier.status === 'suspended' ? 'Reactivate' : 'Suspend'}
            </button>
          })()}
        </div>}
        <div className="bg-white border border-neutral-100 rounded-2xl overflow-x-auto"><table className="w-full text-xs min-w-[900px]"><thead className="bg-neutral-50"><tr>{['NSA No.','Supplier','Specialties','Interface','Transactions','Performance','Next Evaluation','Status','Action'].map(h=><th key={h} className="px-4 py-3 text-left text-[10px] uppercase text-neutral-400">{h}</th>)}</tr></thead><tbody className="divide-y divide-neutral-100">{suppliers.map(s=><tr key={s.id}><td className="px-4 py-3 font-mono font-bold">{s.supplier_number}</td><td className="px-4 py-3"><b>{s.company_name}</b><div className="text-neutral-400 mt-1">{s.phone_email}</div></td><td className="px-4 py-3">{s.specialties || '—'}</td><td className="px-4 py-3">{s.interface_person || '—'}</td><td className="px-4 py-3 text-center">{s.successful_deliveries}</td><td className="px-4 py-3">{s.latest_performance_percentage == null ? '—' : `${s.latest_performance_percentage}%`}</td><td className="px-4 py-3">{s.next_evaluation_at ? <>{fmt(s.next_evaluation_at)}{evaluationOpen(s) && <div className="mt-1 text-[10px] font-bold text-amber-700">Due</div>}</> : evaluationOpen(s) ? <b className="text-amber-700">First evaluation due</b> : <span className="text-neutral-400">After 3 transactions ({s.successful_deliveries}/3)</span>}</td><td className="px-4 py-3"><Badge value={s.status} />{s.status==='pending' && missingCriteria(s).length > 0 && <div className="mt-1 max-w-[220px] text-[10px] leading-snug text-amber-700">Not in quotations until assessed. Missing: {missingCriteria(s).join(', ')}</div>}</td><td className="px-4 py-3"><div className="flex flex-col items-start gap-1.5">{canManage && ['pending','approved'].includes(s.status) && <button onClick={()=>setSupplierForm(assessmentForm(s))} className="flex items-center gap-1 text-primary font-bold"><ClipboardCheck className="w-3.5 h-3.5" />{s.status==='pending' ? 'Complete assessment' : 'Edit assessment'}</button>}{canManage && <button disabled={!evaluationOpen(s)} title={evaluationOpen(s) ? '' : s.successful_deliveries < 3 ? 'Available after 3 completed transactions' : `Next evaluation ${fmt(s.next_evaluation_at)}`} onClick={()=>setEvaluation(s)} className="flex items-center gap-1 text-primary font-bold disabled:text-neutral-300"><Star className="w-3.5 h-3.5" />Evaluate</button>}{canManage && <button onClick={()=>printEvaluation(s)} title={s.evaluations?.[0] ? `Download ${s.evaluations[0].evaluation_number} (Word)` : 'Preliminary form with the scores the system has so far'} className="flex items-center gap-1 text-primary font-bold"><Download className="w-3.5 h-3.5" />{s.evaluations?.[0] ? 'Evaluation (Word)' : 'Preliminary (Word)'}</button>}</div></td></tr>)}</tbody></table></div>
      </section>}

      {tab === 'budgets' && <section className="space-y-4">
        {canManage && <div className="flex flex-wrap gap-2"><button onClick={()=>setBudgetForm({ ...nextBudgetPeriod(), items:[emptyBudgetItem()] })} className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-xs font-bold"><Plus className="w-4 h-4" />New Monthly Plan</button><button onClick={prepareBudgetFromPrfs} disabled={busy} className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-primary/30 bg-white text-primary text-xs font-bold"><FileSpreadsheet className="w-4 h-4"/>Build from Approved PRFs</button></div>}
        <div className="grid gap-3">{data.budgets.map(b=><div key={b.id} className="bg-white rounded-2xl border border-neutral-100 p-4 flex flex-wrap items-center gap-4"><div className="min-w-[130px]"><p className="font-bold text-secondary-700">{String(b.month).padStart(2,'0')}/{b.year}</p><p className="text-[10px] text-neutral-400">{b.items?.length || 0} items</p></div><div><p className="text-[10px] text-neutral-400 uppercase">Grand Total</p><p className="font-bold">EGP {money(b.grand_total)}</p></div><Badge value={b.status} /><div className="ml-auto flex gap-2">{b.status==='pending_depot' && ['admin','depot_manager'].includes(user?.role) && <><button onClick={()=>budgetDecision(b.id,'approve')} className="px-3 py-1.5 rounded-lg bg-green-600 text-white text-xs font-bold">Approve</button><button onClick={()=>budgetDecision(b.id,'reject')} className="px-3 py-1.5 rounded-lg bg-red-50 text-red-600 text-xs font-bold">Reject</button></>}{b.status==='pending_management' && user?.role==='admin' && <><button onClick={()=>budgetDecision(b.id,'approve')} className="px-3 py-1.5 rounded-lg bg-green-600 text-white text-xs font-bold">Management Approve</button><button onClick={()=>budgetDecision(b.id,'reject')} className="px-3 py-1.5 rounded-lg bg-red-50 text-red-600 text-xs font-bold">Reject</button></>}</div></div>)}</div>
      </section>}

      {tab === 'rejected' && <div className="bg-white border border-neutral-100 rounded-2xl overflow-x-auto"><table className="w-full text-xs min-w-[850px]"><thead className="bg-neutral-50"><tr>{['RGF No.','PO','Item','Qty','Rejecting Date','Reason','Status','Action'].map(h=><th key={h} className="px-4 py-3 text-left text-[10px] uppercase text-neutral-400">{h}</th>)}</tr></thead><tbody className="divide-y divide-neutral-100">{data.rejected.map(r=><tr key={r.id}><td className="px-4 py-3 font-mono font-bold">{r.rejection_number}</td><td className="px-4 py-3">{r.igi?.po?.po_number || '—'}</td><td className="px-4 py-3">{r.item_description}<div className="text-neutral-400">{r.part_number}</div></td><td className="px-4 py-3">{r.quantity_affected}</td><td className="px-4 py-3">{fmt(r.rejecting_date)}</td><td className="px-4 py-3 max-w-xs">{r.reason}</td><td className="px-4 py-3"><Badge value={r.status} /></td><td className="px-4 py-3">{canManage && r.status!=='closed' && <select value={r.status} onChange={async e=>{setBusy(true);try{await updateRejectedGood(r.id,{status:e.target.value});await load()}catch(x){setError(x.message)}finally{setBusy(false)}}} className="border rounded-lg px-2 py-1"><option value="pending_return">Pending return</option><option value="supplier_acknowledged">Supplier acknowledged</option><option value="returned">Returned</option><option value="closed">Closed</option></select>}</td></tr>)}</tbody></table></div>}

      {tab === 'log' && <div className="bg-white border border-neutral-100 rounded-2xl overflow-x-auto"><table className="w-full text-xs min-w-[1150px]"><thead className="bg-neutral-50"><tr>{['PRF','Requester','Req. Date','Required By','PRF Status','PO','Supplier','PO Date','PO Approval','PO Status','IGI','Delivery','Payment'].map(h=><th key={h} className="px-3 py-3 text-left text-[10px] uppercase text-neutral-400">{h}</th>)}</tr></thead><tbody className="divide-y divide-neutral-100">{log.map(x=><tr key={`${x.prf_id}-${x.po_id || 'no-po'}`}><td className="px-3 py-3 font-mono font-bold">{x.prf_number}</td><td className="px-3 py-3">{x.requester}</td><td className="px-3 py-3">{fmt(x.prf_date)}</td><td className="px-3 py-3">{fmt(x.required_by_date)}</td><td className="px-3 py-3"><Badge value={x.prf_status}/></td><td className="px-3 py-3 font-mono">{x.po_number||'—'}</td><td className="px-3 py-3">{x.supplier||'—'}</td><td className="px-3 py-3">{fmt(x.po_date)}</td><td className="px-3 py-3"><Badge value={x.approval_status}/></td><td className="px-3 py-3"><Badge value={x.po_status}/></td><td className="px-3 py-3 font-mono">{x.igi_number||'—'}</td><td className="px-3 py-3">{fmt(x.delivery_date)}</td><td className="px-3 py-3"><Badge value={x.payment_status}/></td></tr>)}</tbody></table></div>}
      {tab === 'log' && <div className="flex items-center justify-end gap-3 text-xs text-neutral-600">
        {logLoading && <Loader2 className="h-4 w-4 animate-spin" />}
        <button type="button" disabled={logPage <= 1 || logLoading} onClick={() => setLogPage(page => page - 1)} className="rounded border px-3 py-1.5 disabled:opacity-40">Previous</button>
        <span>Page {logPage} of {logPages}</span>
        <button type="button" disabled={logPage >= logPages || logLoading} onClick={() => setLogPage(page => page + 1)} className="rounded border px-3 py-1.5 disabled:opacity-40">Next</button>
      </div>}
    </>}

    {importing && <VendorImportDialog existing={data.suppliers} onClose={() => setImporting(false)} onDone={load} />}
    {supplierForm && <div className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4"><form onSubmit={saveSupplier} className="bg-white rounded-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto p-6 space-y-4"><div className="flex justify-between"><div><h2 className="font-extrabold text-secondary-700">{supplierForm.id ? 'Supplier Assessment' : 'New Supplier Assessment'}</h2><p className="text-xs text-neutral-400">SRS-PRC-P01-F01</p></div><button type="button" onClick={()=>setSupplierForm(null)}><X/></button></div><div className="grid sm:grid-cols-2 gap-3">{[['company_name','Company name'],['company_address','Company address'],['interface_person','Interface person'],['business_type','Type of business'],['phone_email','Phone / Mail'],['locations_count','Number of locations'],['specialties','Specialities'],['lead_time','Lead time'],['origin','Origin'],['contact_number','Contact No.']].map(([k,l])=><label key={k} className="text-xs font-bold text-neutral-500">{l}<input required={k==='company_name'} value={supplierForm[k]} onChange={e=>setSupplierForm({...supplierForm,[k]:e.target.value})} className="mt-1 w-full border rounded-lg px-3 py-2 font-normal text-secondary-700" /></label>)}</div><label className="flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-bold"><input type="checkbox" checked={supplierForm.is_contractor} onChange={e=>setSupplierForm({...supplierForm,is_contractor:e.target.checked})}/>This external provider is a contractor</label>{supplierForm.is_contractor&&<div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-bold text-neutral-500">OH&amp;S instructions acknowledgement date<input required type="date" value={supplierForm.ohs_instructions_acknowledged_at} onChange={e=>setSupplierForm({...supplierForm,ohs_instructions_acknowledged_at:e.target.value})} className="mt-1 w-full border rounded-lg px-3 py-2 font-normal"/></label><label className="text-xs font-bold text-neutral-500">Signed acknowledgement reference<input required value={supplierForm.ohs_acknowledgement_reference} onChange={e=>setSupplierForm({...supplierForm,ohs_acknowledgement_reference:e.target.value})} className="mt-1 w-full border rounded-lg px-3 py-2 font-normal"/></label></div>}<div className="border rounded-xl overflow-hidden">{CRITERIA.map(([k,l])=><label key={k} className="flex items-center justify-between gap-3 px-4 py-3 border-b last:border-0 text-xs"><span>{l}</span><input type="checkbox" checked={supplierForm[k]} onChange={e=>setSupplierForm({...supplierForm,[k]:e.target.checked})} className="w-4 h-4" /></label>)}</div>{missingCriteria(supplierForm).length > 0 ? <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">This supplier will be saved as <b>Pending</b> and will not appear in quotations until every criterion is met. Missing: {missingCriteria(supplierForm).join(', ')}.</p> : <p className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-xs text-green-800">All criteria met: the supplier will be <b>Approved</b> and available in quotations.</p>}<button disabled={busy} className="w-full py-3 rounded-xl bg-primary text-white font-bold">{busy?'Saving...':'Save Assessment'}</button></form></div>}

    {evaluation && <VendorEvaluationDialog supplier={evaluation} onClose={() => setEvaluation(null)} onSaved={async row => { const supplier = evaluation; setEvaluation(null); await printEvaluation(supplier, row); await load() }} />}

    {budgetForm && <div className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4"><form onSubmit={saveBudget} className="bg-white rounded-2xl w-full max-w-5xl max-h-[92vh] overflow-y-auto p-6 space-y-4"><div className="flex justify-between"><div><h2 className="font-extrabold">Monthly Budget & Cost Control</h2><p className="text-xs text-neutral-400">SRS-PRC-P01-F05</p></div><button type="button" onClick={()=>setBudgetForm(null)}><X/></button></div><div className="flex gap-3"><input type="number" value={budgetForm.month} onChange={e=>setBudgetForm({...budgetForm,month:+e.target.value})} min="1" max="12" className="border rounded-lg px-3 py-2 w-24"/><input type="number" value={budgetForm.year} onChange={e=>setBudgetForm({...budgetForm,year:+e.target.value})} className="border rounded-lg px-3 py-2 w-28"/></div><div className="space-y-3">{budgetForm.items.map((it,i)=><div key={i} className="grid sm:grid-cols-8 gap-2 p-3 border rounded-xl"><select value={it.category} onChange={e=>{const a=[...budgetForm.items];a[i]={...it,category:e.target.value};setBudgetForm({...budgetForm,items:a})}} className="border rounded-lg px-2 py-2 text-xs"><option>Consumables</option><option>Safety</option><option>Asset maintenance</option><option>Stationary</option><option>Office operating expenses</option><option>Water</option><option>Office Communication</option></select>{[['description','Description'],['delivery_term','Delivery'],['stock','Stock'],['average_usage','Avg Usage'],['quantity','Qty'],['unit_price','Unit Price'],['notes','Notes']].map(([k,p])=><input key={k} required={k==='description'} type={['stock','average_usage','quantity','unit_price'].includes(k)?'number':'text'} step="any" value={it[k]} placeholder={p} onChange={e=>{const a=[...budgetForm.items];a[i]={...it,[k]:e.target.value};setBudgetForm({...budgetForm,items:a})}} className="border rounded-lg px-2 py-2 text-xs"/>)}</div>)}</div><button type="button" onClick={()=>setBudgetForm({...budgetForm,items:[...budgetForm.items,emptyBudgetItem()]})} className="text-primary text-xs font-bold">+ Add item</button><button disabled={busy} className="w-full py-3 rounded-xl bg-primary text-white font-bold">Submit to Depot Manager</button></form></div>}
  </div>
}
