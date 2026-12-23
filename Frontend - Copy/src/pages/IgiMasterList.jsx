import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, Download, RefreshCw, ClipboardCheck, Hourglass, CheckCircle2, XCircle, Layers, X, ChevronRight } from 'lucide-react'
import { getIgis, IGI_STATUS_LABELS, IGI_STATUS_STYLES } from '../services/igiService'
import { cleanPrfNumber } from '../services/prfService'
import { ageLabel } from '../components/procurement/prfListUi'
import MasterListTabs from '../components/procurement/MasterListTabs'
import { exportMasterList } from '../utils/exportMasterList'

const fmtShort = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const numKey = s => (s || '~~~~').replace(/(\d+)/g, (_, d) => d.padStart(6, '0'))

const STAGE_LABELS = {
  pending_requester: 'Requester', pending_inventory: 'Inventory', pending_quality: 'Quality',
  pending_ehs: 'EHS', pending_procurement: 'Procurement', pending_management: 'Management',
}
const inApproval = g => String(g.approval_status || '').startsWith('pending')
const supplierOf = g => g.supplier_name || g.po?.vendor || '—'
const approvalText = g => inApproval(g) ? `Waiting: ${STAGE_LABELS[g.approval_status] || g.approval_status}`
  : g.approval_status === 'approved' ? 'Approved' : g.approval_status === 'rejected' ? 'Rejected' : 'Not submitted'

const TABS = [
  ['all',      'All',         () => true],
  ['draft',    'Draft',       g => g.status === 'draft'],
  ['approval', 'In approval', g => inApproval(g)],
  ['approved', 'Approved',    g => g.status === 'approved'],
  ['rejected', 'Rejected',    g => g.status === 'rejected'],
]

export default function IgiMasterList() {
  const navigate = useNavigate()
  const [igis, setIgis]       = useState([])
  const [loading, setLoading] = useState(true)
  const [err, setErr]         = useState('')
  const [tab, setTab]         = useState('all')
  const [search, setSearch]   = useState('')

  const fetchAll = useCallback(async () => {
    setLoading(true); setErr('')
    try { setIgis((await getIgis({ list: 1 }))?.data ?? []) }
    catch (e) { setErr(e.message || 'Failed to load') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { fetchAll() }, [fetchAll])

  const matches = useCallback(g => {
    const q = search.trim().toLowerCase()
    return !q || [g.igi_number, g.po?.po_number, cleanPrfNumber(g.po?.prf?.prf_number), supplierOf(g), g.delivery_note_no, g.creator?.name]
      .some(v => String(v || '').toLowerCase().includes(q))
  }, [search])

  const counts = useMemo(() => Object.fromEntries(TABS.map(([k, , f]) => [k, igis.filter(g => f(g) && matches(g)).length])), [igis, matches])
  const rows = useMemo(() => {
    const f = TABS.find(t => t[0] === tab)[2]
    return igis.filter(g => f(g) && matches(g)).sort((a, b) => numKey(a.igi_number).localeCompare(numKey(b.igi_number)))
  }, [igis, tab, matches])

  const kpis = [
    { key: 'all',      label: 'Inspections', value: igis.length,                                      icon: Layers,       tone: 'text-secondary-700 bg-secondary/10' },
    { key: 'draft',    label: 'Draft',       value: igis.filter(g => g.status === 'draft').length,    icon: ClipboardCheck, tone: 'text-neutral-600 bg-neutral-100' },
    { key: 'approval', label: 'In approval', value: igis.filter(inApproval).length,                   icon: Hourglass,    tone: 'text-amber-700 bg-amber-100' },
    { key: 'approved', label: 'Approved',    value: igis.filter(g => g.status === 'approved').length, icon: CheckCircle2, tone: 'text-green-700 bg-green-100' },
    { key: 'rejected', label: 'Rejected',    value: igis.filter(g => g.status === 'rejected').length, icon: XCircle,      tone: 'text-red-600 bg-red-100' },
  ]

  const exportRows = () => exportMasterList({
    sheet: 'IGI Master List',
    fileName: `IGI-MasterList-${tab}`,
    columns: [
      { header: '#', key: 'idx', width: 5 },
      { header: 'IGI Number', key: 'igi', width: 24 },
      { header: 'PO Number', key: 'po', width: 24 },
      { header: 'PRF Number', key: 'prf', width: 22 },
      { header: 'Supplier', key: 'supplier', width: 30 },
      { header: 'Delivery Note', key: 'dn', width: 18 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Items', key: 'items', width: 8 },
      { header: 'Inspected by', key: 'by', width: 24 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Approval', key: 'approval', width: 22 },
    ],
    rows: rows.map((g, i) => ({
      idx: i + 1, igi: g.igi_number, po: g.po?.po_number || '—', prf: cleanPrfNumber(g.po?.prf?.prf_number) || '—',
      supplier: supplierOf(g), dn: g.delivery_note_no || '—', date: fmtShort(g.date), items: g.items_count ?? 0,
      by: g.creator?.name || '—', status: IGI_STATUS_LABELS[g.status] || g.status, approval: approvalText(g),
    })),
  })

  return (
    <div className="mx-auto max-w-[1600px] space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary/70">Procurement</p>
          <h1 className="mt-1 flex items-center gap-2.5 text-2xl font-extrabold leading-tight text-secondary-700 sm:text-[28px]">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary"><ClipboardCheck className="h-5 w-5" /></span>
            IGI Master List
          </h1>
          <p className="mt-1.5 text-sm text-neutral-400">Every incoming goods inspection, sorted by number.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MasterListTabs />
          <button onClick={fetchAll} disabled={loading} title="Refresh"
            className="flex h-9 items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-xs font-bold text-neutral-600 shadow-sm transition hover:bg-neutral-50 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button onClick={exportRows} disabled={loading || rows.length === 0}
            className="flex h-9 items-center gap-2 rounded-xl bg-primary px-4 text-xs font-bold text-white shadow-sm shadow-primary/20 transition hover:bg-primary/90 disabled:opacity-50">
            <Download className="h-3.5 w-3.5" /> Export Excel
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {kpis.map(k => {
          const Icon = k.icon
          return (
            <button key={k.key} type="button" onClick={() => setTab(k.key)}
              className="flex items-center gap-3 rounded-2xl border border-neutral-100 bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-primary/20 hover:shadow-md">
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${k.tone}`}><Icon className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="block text-2xl font-extrabold leading-none tabular-nums text-secondary-700">
                  {loading ? <span className="inline-block h-6 w-8 animate-pulse rounded bg-neutral-100" /> : k.value}
                </span>
                <span className="mt-1 block truncate text-[11px] font-semibold text-neutral-400">{k.label}</span>
              </span>
            </button>
          )
        })}
      </div>

      <section className="overflow-hidden rounded-2xl border border-neutral-100 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-neutral-100 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-neutral-100/80 p-1">
            {TABS.map(([key, label]) => {
              const active = tab === key
              return (
                <button key={key} onClick={() => setTab(key)} aria-pressed={active}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${active ? 'bg-white text-secondary-700 shadow-sm' : 'text-neutral-500 hover:text-secondary-700'}`}>
                  {label}
                  <span className={`rounded-md px-1.5 py-px text-[10px] tabular-nums ${active ? 'bg-primary text-white' : 'bg-neutral-200/80 text-neutral-500'}`}>{counts[key] || 0}</span>
                </button>
              )
            })}
          </div>
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-300" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search IGI, PO, PRF, supplier or delivery note…"
              className="h-9 w-full rounded-xl border border-neutral-200 bg-neutral-50/60 pl-9 pr-8 text-xs outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15" />
            {search && (
              <button type="button" onClick={() => setSearch('')} title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:bg-neutral-100"><X className="h-3.5 w-3.5" /></button>
            )}
          </div>
          <span className="text-xs text-neutral-400"><span className="font-bold tabular-nums text-secondary-700">{rows.length}</span> record{rows.length !== 1 ? 's' : ''}</span>
        </div>

        {loading ? (
          <div className="animate-pulse space-y-4 px-5 py-5">{Array.from({ length: 5 }, (_, i) => <div key={i} className="h-4 rounded bg-neutral-100" />)}</div>
        ) : err ? (
          <div className="py-12 text-center text-sm text-red-500">{err}</div>
        ) : rows.length === 0 ? (
          <div className="py-14 text-center text-sm font-semibold text-neutral-400">{search ? 'No IGIs match your search' : 'No IGIs in this view'}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-xs">
              <thead>
                <tr className="border-b border-neutral-100 bg-neutral-50/70">
                  {[['#', 'w-12 text-center'], ['IGI Number', ''], ['PO', ''], ['PRF', ''], ['Supplier', ''], ['Delivery note', ''], ['Date', ''], ['Items', 'text-center'], ['Status', ''], ['Approval', ''], ['', 'w-8']].map(([h, cls]) => (
                    <th key={h || 'go'} className={`px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-neutral-400 ${cls}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100/80">
                {rows.map((g, i) => (
                  <tr key={g.id} onClick={() => navigate(`/procurement/igi/${g.id}`)} className="group cursor-pointer transition-colors hover:bg-primary/[0.035]">
                    <td className="px-4 py-3 text-center font-semibold tabular-nums text-neutral-300">{i + 1}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[12.5px] font-bold text-secondary-700 group-hover:text-primary">{g.igi_number}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {g.po ? (
                        <button type="button" onClick={e => { e.stopPropagation(); navigate(`/procurement/po/${g.po.id}`) }}
                          className="font-mono font-semibold text-neutral-600 hover:text-primary hover:underline">{g.po.po_number}</button>
                      ) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-neutral-500">
                      {cleanPrfNumber(g.po?.prf?.prf_number) || '—'}
                      <span className="block font-sans text-[10px] text-neutral-400">{g.po?.prf?.requester?.name || ''}</span>
                    </td>
                    <td className="max-w-[220px] truncate px-4 py-3 font-semibold text-secondary-700" title={supplierOf(g)}>{supplierOf(g)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-neutral-600">{g.delivery_note_no || '—'}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="block font-medium text-secondary-700">{fmtShort(g.date)}</span>
                      <span className="block text-[10px] text-neutral-400">{ageLabel(g.created_at || g.date)}</span>
                    </td>
                    <td className="px-4 py-3 text-center font-bold tabular-nums text-neutral-600">{g.items_count ?? 0}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold ${IGI_STATUS_STYLES[g.status] || ''}`}>{IGI_STATUS_LABELS[g.status] || g.status}</span>
                    </td>
                    <td className={`whitespace-nowrap px-4 py-3 text-[11px] font-semibold ${inApproval(g) ? 'text-amber-700' : g.approval_status === 'approved' ? 'text-green-700' : g.approval_status === 'rejected' ? 'text-red-600' : 'text-neutral-400'}`}>
                      {approvalText(g)}
                    </td>
                    <td className="px-2 py-3 text-neutral-300"><ChevronRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:text-primary" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
