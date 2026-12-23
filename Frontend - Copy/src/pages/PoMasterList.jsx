import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Search, Download, RefreshCw, ShoppingCart, Hourglass, CheckCircle2, PackageCheck, Layers, X,
  ChevronRight, FileSpreadsheet, Loader2,
} from 'lucide-react'
import { getPos, getPo, PO_STATUS_LABELS, PO_STATUS_STYLES } from '../services/poService'
import { cleanPrfNumber } from '../services/prfService'
import { ageLabel } from '../components/procurement/prfListUi'
import MasterListTabs from '../components/procurement/MasterListTabs'
import { exportMasterList } from '../utils/exportMasterList'

const fmtShort = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const money = n => Number(n || 0).toLocaleString('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const numKey = s => (s || '~~~~').replace(/(\d+)/g, (_, d) => d.padStart(6, '0'))

// Same total as the PO page: items + tax ± withholding tax.
function poTotal(po) {
  const subtotal = (po.items ?? []).reduce((s, it) => s + Number(it.total || 0), 0)
  const wht = Number(po.withholding_tax || 0)
  return subtotal + Number(po.tax || 0) + (po.withholding_tax_additive ? wht : -wht)
}

const inApproval = po => String(po.approval_status || '').startsWith('pending')
const supplierOf = po => po.selected_quotation?.supplier?.company_name || po.vendor || '—'

const APPROVAL_LABELS = {
  draft: 'Not submitted', pending_procurement: 'Procurement', pending_depot: 'Depot Manager',
  pending_management: 'Management', approved: 'Approved', rejected: 'Rejected',
}
const APPROVAL_STYLES = {
  draft: 'text-neutral-400', approved: 'text-green-700', rejected: 'text-red-600',
}

const TABS = [
  ['all',       'All',         po => po.status !== 'cancelled'],
  ['approval',  'In approval', po => po.status !== 'cancelled' && inApproval(po)],
  ['draft',     'Draft',       po => po.status === 'draft' && !inApproval(po)],
  ['issued',    'Issued',      po => po.status === 'issued'],
  ['received',  'Received',    po => po.status === 'received'],
  ['cancelled', 'Cancelled',   po => po.status === 'cancelled'],
]

export default function PoMasterList() {
  const navigate = useNavigate()
  const [pos, setPos]         = useState([])
  const [loading, setLoading] = useState(true)
  const [err, setErr]         = useState('')
  const [tab, setTab]         = useState('all')
  const [search, setSearch]   = useState('')
  const [downloading, setDownloading] = useState(null)

  const fetchAll = useCallback(async () => {
    setLoading(true); setErr('')
    try { setPos((await getPos({ list: 1 }))?.data ?? []) }
    catch (e) { setErr(e.message || 'Failed to load') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { fetchAll() }, [fetchAll])

  const matches = useCallback(po => {
    const q = search.trim().toLowerCase()
    return !q || [po.po_number, cleanPrfNumber(po.prf?.prf_number), supplierOf(po), po.prf?.requester?.name, po.igi?.igi_number]
      .some(v => String(v || '').toLowerCase().includes(q))
  }, [search])

  const counts = useMemo(() => Object.fromEntries(TABS.map(([k, , f]) => [k, pos.filter(p => f(p) && matches(p)).length])), [pos, matches])
  const rows = useMemo(() => {
    const f = TABS.find(t => t[0] === tab)[2]
    return pos.filter(p => f(p) && matches(p)).sort((a, b) => numKey(a.po_number).localeCompare(numKey(b.po_number)))
  }, [pos, tab, matches])

  const live = pos.filter(p => p.status !== 'cancelled')
  const kpis = [
    { key: 'all',      label: 'POs', value: live.length,                                   icon: Layers,       tone: 'text-secondary-700 bg-secondary/10' },
    { key: 'approval', label: 'In approval',     value: live.filter(inApproval).length,                icon: Hourglass,    tone: 'text-amber-700 bg-amber-100' },
    { key: 'issued',   label: 'Issued',          value: live.filter(p => p.status === 'issued').length, icon: CheckCircle2, tone: 'text-blue-700 bg-blue-100' },
    { key: 'received', label: 'Received',        value: live.filter(p => p.status === 'received').length, icon: PackageCheck, tone: 'text-green-700 bg-green-100' },
    { key: 'value',    label: 'Total value (EGP)', value: Math.round(live.reduce((s, p) => s + poTotal(p), 0)).toLocaleString('en-EG'), icon: ShoppingCart, tone: 'text-violet-700 bg-violet-100' },
  ]

  const exportRows = () => exportMasterList({
    sheet: 'PO Master List',
    fileName: `PO-MasterList-${tab}`,
    columns: [
      { header: '#', key: 'idx', width: 5 },
      { header: 'PO Number', key: 'po', width: 24 },
      { header: 'PRF Number', key: 'prf', width: 22 },
      { header: 'Supplier', key: 'supplier', width: 30 },
      { header: 'Requester', key: 'requester', width: 24 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Items', key: 'items', width: 8 },
      { header: 'Total (EGP)', key: 'total', width: 16, numFmt: '#,##0.00' },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Approval', key: 'approval', width: 16 },
      { header: 'IGI', key: 'igi', width: 22 },
    ],
    rows: rows.map((p, i) => ({
      idx: i + 1, po: p.po_number, prf: cleanPrfNumber(p.prf?.prf_number) || '—', supplier: supplierOf(p),
      requester: p.prf?.requester?.name || '—', date: fmtShort(p.date), items: p.items?.length ?? 0,
      total: Number(poTotal(p).toFixed(2)), status: PO_STATUS_LABELS[p.status] || p.status,
      approval: APPROVAL_LABELS[p.approval_status] || p.approval_status || '—', igi: p.igi?.igi_number || '—',
    })),
  })

  // The PO form itself (same file as the Excel button on the PO page).
  const downloadForm = async (e, po) => {
    e.stopPropagation()
    setDownloading(po.id)
    try {
      const [{ generatePO_Excel }, full] = await Promise.all([import('../utils/generatePO_Excel'), getPo(po.id)])
      await generatePO_Excel(full.data)
    } catch (ex) { setErr(ex.message || 'Could not build the PO sheet') }
    finally { setDownloading(null) }
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary/70">Procurement</p>
          <h1 className="mt-1 flex items-center gap-2.5 text-2xl font-extrabold leading-tight text-secondary-700 sm:text-[28px]">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary"><ShoppingCart className="h-5 w-5" /></span>
            PO Master List
          </h1>
          <p className="mt-1.5 text-sm text-neutral-400">Every purchase order, sorted by number. Download each PO form from its row.</p>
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
            <button key={k.key} type="button" onClick={() => TABS.some(t => t[0] === k.key) && setTab(k.key)}
              className="flex items-center gap-3 rounded-2xl border border-neutral-100 bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-primary/20 hover:shadow-md">
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${k.tone}`}><Icon className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="block truncate text-xl font-extrabold leading-none tabular-nums text-secondary-700">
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
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search PO, PRF, supplier, requester or IGI…"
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
          <div className="py-14 text-center text-sm font-semibold text-neutral-400">{search ? 'No POs match your search' : 'No POs in this view'}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-xs">
              <thead>
                <tr className="border-b border-neutral-100 bg-neutral-50/70">
                  {[['#', 'w-12 text-center'], ['PO Number', ''], ['PRF', ''], ['Supplier', ''], ['Date', ''], ['Items', 'text-center'], ['Total (EGP)', 'text-right'], ['Status', ''], ['Approval', ''], ['IGI', ''], ['PO form', 'text-center'], ['', 'w-8']].map(([h, cls]) => (
                    <th key={h || 'go'} className={`px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-neutral-400 ${cls}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100/80">
                {rows.map((p, i) => (
                  <tr key={p.id} onClick={() => navigate(`/procurement/po/${p.id}`)} className="group cursor-pointer transition-colors hover:bg-primary/[0.035]">
                    <td className="px-4 py-3 text-center font-semibold tabular-nums text-neutral-300">{i + 1}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[12.5px] font-bold text-secondary-700 group-hover:text-primary">{p.po_number}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {p.prf ? (
                        <button type="button" onClick={e => { e.stopPropagation(); navigate(`/procurement/${p.prf_id}`) }}
                          className="font-mono font-semibold text-neutral-600 hover:text-primary hover:underline">{cleanPrfNumber(p.prf.prf_number)}</button>
                      ) : '—'}
                      <span className="block text-[10px] text-neutral-400">{p.prf?.requester?.name || ''}</span>
                    </td>
                    <td className="max-w-[220px] truncate px-4 py-3 font-semibold text-secondary-700" title={supplierOf(p)}>{supplierOf(p)}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="block font-medium text-secondary-700">{fmtShort(p.date)}</span>
                      <span className="block text-[10px] text-neutral-400">{ageLabel(p.created_at || p.date)}</span>
                    </td>
                    <td className="px-4 py-3 text-center font-bold tabular-nums text-neutral-600">{p.items?.length ?? 0}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-secondary-700">{money(poTotal(p))}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold ${PO_STATUS_STYLES[p.status] || ''}`}>{PO_STATUS_LABELS[p.status] || p.status}</span>
                    </td>
                    <td className={`whitespace-nowrap px-4 py-3 text-[11px] font-semibold ${inApproval(p) ? 'text-amber-700' : APPROVAL_STYLES[p.approval_status] || 'text-neutral-500'}`}>
                      {inApproval(p) ? `Waiting: ${APPROVAL_LABELS[p.approval_status] || p.approval_status}` : APPROVAL_LABELS[p.approval_status] || '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {p.igi ? (
                        <button type="button" onClick={e => { e.stopPropagation(); navigate(`/procurement/igi/${p.igi.id}`) }}
                          className="font-mono font-semibold text-neutral-600 hover:text-primary hover:underline">{p.igi.igi_number}</button>
                      ) : <span className="text-neutral-300">—</span>}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button type="button" onClick={e => downloadForm(e, p)} disabled={downloading === p.id} title="Download the PO form (Excel)"
                        className="inline-flex items-center gap-1 rounded-lg border border-green-200 bg-green-50 px-2 py-1 text-[10px] font-bold text-green-700 transition hover:bg-green-100 disabled:opacity-60">
                        {downloading === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileSpreadsheet className="h-3 w-3" />} Excel
                      </button>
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
