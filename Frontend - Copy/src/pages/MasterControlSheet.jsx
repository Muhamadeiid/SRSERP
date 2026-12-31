import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Search, Download, RefreshCw, Table2, LayoutDashboard, Upload, Loader2, X, ChevronLeft, ChevronRight,
  Layers, CheckCircle2, Hourglass, Ban, Truck,
} from 'lucide-react'
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import MasterListTabs from '../components/procurement/MasterListTabs'
import { getMasterControl, importMasterControl, updatePrfDepartment, updateQuotationReceived } from '../services/procurementRegistryService'
import { COLUMNS, INDEX, DASHBOARD_CHARTS, calculate, dashboard, exportMasterControl, readLegacyFile } from '../utils/masterControl'

const PAGE = 100
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmtDate = iso => {
  if (!iso) return ''
  const [y, m, d] = String(iso).slice(0, 10).split('-')
  return `${Number(d)}-${MONTHS[Number(m) - 1]}-${y.slice(2)}`
}
const fmtNum = (v, digits) => (v === null || v === undefined || v === '' ? '' : Number(v).toFixed(digits))
const money = v => (v === null || v === undefined || v === '' ? '' : `EGP ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

const STATUS_STYLE = {
  Supplied: 'bg-[#00B050] text-white',
  'Over supplied': 'bg-[#00B050] text-white',
  'Partily supplied': 'bg-yellow-300 text-neutral-800',
  Cancelled: 'bg-red-600 text-white',
  'Not supplied': 'bg-white text-neutral-600',
}
const FILTERS = [
  ['all', 'All'], ['Open', 'Open'], ['Closed', 'Closed'],
  ['Supplied', 'Supplied'], ['Over supplied', 'Over supplied'], ['Partily supplied', 'Partly supplied'], ['Not supplied', 'Not supplied'], ['Cancelled', 'Cancelled'],
]
const PALETTE = ['#1B5E38', '#2F80ED', '#F2994A', '#9B51E0', '#EB5757', '#27AE60', '#F2C94C', '#56CCF2', '#6D6D6D', '#BB6BD9', '#219653', '#828282']

function show(col, v) {
  const val = v[col.key]
  if (col.date) return fmtDate(val)
  if (col.key === 'S') return money(val)
  if (col.nf === '0.00') return fmtNum(val, 2)
  if (col.nf === '0.0') return fmtNum(val, 1)
  return val ?? ''
}

function ChartCard({ title, measure, data, kind }) {
  return (
    <div className="rounded-2xl border border-neutral-100 bg-white p-4 shadow-sm">
      <p className="text-sm font-bold text-secondary-700">{title}</p>
      <p className="text-[11px] text-neutral-400">{measure}</p>
      <div className="mt-3" style={{ height: kind === 'hbar' ? Math.max(256, data.length * 24 + 40) : 256 }}>
        {data.length === 0 ? <p className="grid h-full place-items-center text-xs text-neutral-400">No data</p> : (
          <ResponsiveContainer width="100%" height="100%">
            {kind === 'pie' ? (
              <PieChart>
                <Pie isAnimationActive={false} data={data} dataKey="value" nameKey="name" innerRadius={title.includes('Late') ? 50 : 0} outerRadius={85} label={({ value }) => value} labelLine={false}>
                  {data.map((d, i) => <Cell key={d.name} fill={PALETTE[i % PALETTE.length]} />)}
                </Pie>
                <Tooltip />
                <Legend verticalAlign="bottom" iconSize={10} wrapperStyle={{ fontSize: 11 }} />
              </PieChart>
            ) : kind === 'line' ? (
              <LineChart data={data} margin={{ left: -10, right: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} allowDecimals />
                <Tooltip />
                <Line isAnimationActive={false} dataKey="value" name={measure} stroke="#1B5E38" strokeWidth={2} dot />
              </LineChart>
            ) : (
              <BarChart data={data} layout={kind === 'hbar' ? 'vertical' : 'horizontal'} margin={{ left: kind === 'hbar' ? 0 : -10, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                {kind === 'hbar' ? <><XAxis type="number" tick={{ fontSize: 10 }} allowDecimals={false} /><YAxis type="category" dataKey="name" tick={{ fontSize: 10 }} width={130} interval={0} /></>
                  : <><XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} angle={-30} textAnchor="end" height={60} /><YAxis tick={{ fontSize: 10 }} allowDecimals={false} /></>}
                <Tooltip />
                <Bar isAnimationActive={false} dataKey="value" name={measure} fill="#1B5E38" radius={3} />
              </BarChart>
            )}
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}
const CHART_KIND = { caseStatus: 'pie', perMonth: 'line', perCategory: 'hbar', lateDelivery: 'pie', perDepartment: 'bar', supplierPerCategory: 'hbar', delayFromRequest: 'line', delayFromLeadTime: 'line' }

export default function MasterControlSheet() {
  const navigate = useNavigate()
  const fileRef = useRef(null)
  const [data, setData] = useState({ rows: [], budget: [], legacy_count: 0, can_edit: false, can_import: false })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [notice, setNotice] = useState('')
  const [view, setView] = useState('table')
  const [filter, setFilter] = useState('all')
  const [source, setSource] = useState('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [editing, setEditing] = useState(null)

  const load = useCallback(async () => {
    setLoading(true); setErr('')
    try { setData((await getMasterControl()).data) }
    catch (e) { setErr(e.message || 'Failed to load') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const rows = useMemo(() => data.rows.map(r => ({ ...r, v: calculate(r.data) })), [data.rows])
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(r => (source === 'all' || r.source === source)
      && (filter === 'all' || r.v.AK === filter || r.v.AD === filter)
      && (!q || ['B', 'C', 'D', 'E', 'K', 'N', 'P', 'W', 'X'].some(k => String(r.v[k] ?? '').toLowerCase().includes(q))))
  }, [rows, filter, source, search])
  useEffect(() => { setPage(0) }, [filter, source, search])

  const charts = useMemo(() => dashboard(shown.map(r => r.v)), [shown])
  const prfs = new Set(rows.map(r => String(r.v.E || '').toUpperCase()).filter(Boolean))
  const kpis = [
    { label: 'Item lines', value: rows.length, icon: Layers, tone: 'text-secondary-700 bg-secondary/10' },
    { label: 'PRFs', value: prfs.size, icon: Table2, tone: 'text-blue-700 bg-blue-100' },
    { label: 'Open', value: rows.filter(r => r.v.AK === 'Open').length, icon: Hourglass, tone: 'text-amber-700 bg-amber-100' },
    { label: 'Supplied', value: rows.filter(r => r.v.AD === 'Supplied').length, icon: CheckCircle2, tone: 'text-green-700 bg-green-100' },
    { label: 'Late deliveries', value: rows.filter(r => r.v.AR === 'Late Delivary').length, icon: Truck, tone: 'text-red-700 bg-red-100' },
    { label: 'Cancelled', value: rows.filter(r => r.v.AD === 'Cancelled').length, icon: Ban, tone: 'text-neutral-600 bg-neutral-100' },
  ]

  const doExport = async () => {
    setBusy('export')
    try { await exportMasterControl({ rows: data.rows.map(r => r.data), budget: data.budget }) }
    catch (e) { setErr(e.message || 'Could not build the Excel file') }
    finally { setBusy('') }
  }

  const doImport = async e => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setErr(''); setNotice('')
    try {
      const list = await readLegacyFile(file)
      const msg = `Import ${list.length} rows from "${file.name}" as the old Master List history?`
        + (data.legacy_count ? `\n\nThis replaces the ${data.legacy_count} rows imported before.` : '')
      if (!window.confirm(msg)) return
      setBusy('import')
      const res = await importMasterControl(list)
      setNotice(`${res.data.imported} old rows imported.`)
      await load()
    } catch (ex) { setErr(ex.message || 'Import failed') }
    finally { setBusy('') }
  }

  const saveDepartment = async (row, value) => {
    setEditing(null)
    const department = value.trim()
    if (department === (row.v.P ?? '')) return
    try {
      await updatePrfDepartment(row.prf_id, department || null)
      // Same PRF, same department on every item line.
      setData(d => ({ ...d, rows: d.rows.map(r => (r.prf_id === row.prf_id ? { ...r, data: { ...r.data, P: department || null } } : r)) }))
    } catch (ex) { setErr(ex.message || 'Could not save the department') }
  }

  const saveReceived = async (row, value) => {
    setEditing(null)
    if (value === (row.v.I ?? '')) return
    try {
      await updateQuotationReceived(row.id.slice(1), value || null)
      setData(d => ({ ...d, rows: d.rows.map(r => (r.id === row.id ? { ...r, data: { ...r.data, I: value || null } } : r)) }))
    } catch (ex) { setErr(ex.message || 'Could not save the date') }
  }

  const pageRows = shown.slice(page * PAGE, page * PAGE + PAGE)
  const pages = Math.max(1, Math.ceil(shown.length / PAGE))

  return (
    <div className="mx-auto max-w-[1700px] space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary/70">Procurement · SRS-PRC-P01-F09</p>
          <h1 className="mt-1 flex items-center gap-2.5 text-2xl font-extrabold leading-tight text-secondary-700 sm:text-[28px]">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary"><Table2 className="h-5 w-5" /></span>
            Master List PR PO Control Sheet
          </h1>
          <p className="mt-1.5 text-sm text-neutral-400">
            One line per PRF item, filled automatically from PRF, quotation, PO and IGI.
            {data.legacy_count > 0 && ` Includes ${data.legacy_count} lines from the Excel sheet kept before the system.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MasterListTabs />
          <button onClick={load} disabled={loading} title="Refresh"
            className="flex h-9 items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-xs font-bold text-neutral-600 shadow-sm hover:bg-neutral-50 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          {data.can_import && (
            <>
              <input ref={fileRef} type="file" accept=".json,.xlsx" className="hidden" onChange={doImport} />
              <button onClick={() => fileRef.current?.click()} disabled={!!busy}
                title="Import the lines of the Excel sheet kept before the system (one time)"
                className="flex h-9 items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-xs font-bold text-neutral-600 shadow-sm hover:bg-neutral-50 disabled:opacity-50">
                {busy === 'import' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} Import old rows
              </button>
            </>
          )}
          <button onClick={doExport} disabled={loading || !!busy || rows.length === 0}
            className="flex h-9 items-center gap-2 rounded-xl bg-primary px-4 text-xs font-bold text-white shadow-sm shadow-primary/20 hover:bg-primary/90 disabled:opacity-50">
            {busy === 'export' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Download F09 Excel
          </button>
        </div>
      </div>

      {err && <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">{err}<button onClick={() => setErr('')}><X className="h-4 w-4" /></button></div>}
      {notice && <div className="flex items-center justify-between rounded-xl border border-green-200 bg-green-50 px-4 py-2.5 text-sm text-green-700">{notice}<button onClick={() => setNotice('')}><X className="h-4 w-4" /></button></div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {kpis.map(k => (
          <div key={k.label} className="flex items-center gap-3 rounded-2xl border border-neutral-100 bg-white p-3.5 shadow-sm">
            <span className={`grid h-9 w-9 place-items-center rounded-xl ${k.tone}`}><k.icon className="h-4 w-4" /></span>
            <div><p className="text-lg font-extrabold leading-none text-secondary-700">{loading ? '…' : k.value}</p><p className="mt-1 text-[11px] text-neutral-400">{k.label}</p></div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl border border-neutral-200 bg-white p-1 shadow-sm">
          {[['table', 'Sheet', Table2], ['dashboard', 'Dashboard', LayoutDashboard]].map(([k, l, Icon]) => (
            <button key={k} onClick={() => setView(k)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${view === k ? 'bg-secondary-700 text-white' : 'text-neutral-500 hover:bg-neutral-50'}`}>
              <Icon className="h-3.5 w-3.5" />{l}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)}
              className={`rounded-full border px-3 py-1 text-[11px] font-bold ${filter === k ? 'border-primary bg-primary text-white' : 'border-neutral-200 bg-white text-neutral-500 hover:border-primary/40'}`}>{l}</button>
          ))}
        </div>
        <select value={source} onChange={e => setSource(e.target.value)} className="h-8 rounded-lg border border-neutral-200 bg-white px-2 text-xs">
          <option value="all">System + old Excel</option>
          <option value="system">System only</option>
          <option value="legacy">Old Excel only</option>
        </select>
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Item, PRF, PO, supplier, requester…"
            className="h-9 w-72 rounded-xl border border-neutral-200 bg-white pl-8 pr-3 text-xs focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20" />
        </div>
      </div>

      {view === 'dashboard' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {DASHBOARD_CHARTS.map(([key, title, measure]) => (
            <ChartCard key={key} title={title} measure={measure} data={charts[key]} kind={CHART_KIND[key]} />
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm">
          <div className="max-h-[68vh] overflow-auto">
            <table className="min-w-max border-collapse text-[11px]">
              <thead className="sticky top-0 z-10">
                <tr>
                  {COLUMNS.map(c => (
                    <th key={c.key} style={{ minWidth: Math.min(c.w * 7, 420) }}
                      className="whitespace-pre-line border border-neutral-300 bg-[#D9D9D9] px-2 py-1.5 text-center font-bold text-neutral-800">{c.header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={COLUMNS.length} className="px-4 py-10 text-left text-neutral-400"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading…</td></tr>
                ) : pageRows.length === 0 ? (
                  <tr><td colSpan={COLUMNS.length} className="px-4 py-10 text-left text-neutral-400">No lines.</td></tr>
                ) : pageRows.map(r => (
                  <tr key={r.id} className={r.source === 'legacy' ? 'bg-neutral-50/60' : 'hover:bg-primary/[0.03]'}>
                    {COLUMNS.map(c => {
                      const base = `border border-neutral-200 px-2 py-1 ${c.left ? 'text-left' : 'text-center'} ${c.calc ? 'bg-[#FCE4D6]/70' : ''}`
                      if (c.key === 'AD') return <td key={c.key} className={`${base} font-semibold ${STATUS_STYLE[r.v.AD] || ''}`}>{r.v.AD}</td>
                      if (c.key === 'E' && r.prf_id) return <td key={c.key} className={base}><button onClick={() => navigate(`/procurement/${r.prf_id}`)} className="font-semibold text-primary hover:underline">{r.v.E}</button></td>
                      if (c.key === 'N' && r.po_id) return <td key={c.key} className={base}><button onClick={() => navigate(`/procurement/po/${r.po_id}`)} className="font-semibold text-primary hover:underline">{r.v.N}</button></td>
                      if (c.key === 'I' && r.source === 'system' && data.can_edit && !r.has_quotation) {
                        return (
                          <td key={c.key} className={base}>
                            {editing === `${r.id}-I` ? (
                              <input autoFocus type="date" aria-label="Quotation received date" min={r.v.H || undefined} defaultValue={r.v.I ?? ''}
                                onBlur={e => saveReceived(r, e.target.value)}
                                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = r.v.I ?? ''; setEditing(null) } }}
                                className="rounded border border-primary px-1 py-0.5 text-[11px]" />
                            ) : (
                              <button onClick={() => setEditing(`${r.id}-I`)} title="Enter the date the quotation was received"
                                className="min-w-[60px] rounded px-1 hover:bg-primary/10">{fmtDate(r.v.I) || <span className="text-neutral-300">set…</span>}</button>
                            )}
                          </td>
                        )
                      }
                      if (c.key === 'P' && r.source === 'system' && data.can_edit) {
                        return (
                          <td key={c.key} className={base}>
                            {editing === r.id ? (
                              <input autoFocus list="f09-departments" defaultValue={r.v.P ?? ''}
                                onBlur={e => saveDepartment(r, e.target.value)}
                                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(null) }}
                                className="w-24 rounded border border-primary px-1 py-0.5 text-[11px]" />
                            ) : (
                              <button onClick={() => setEditing(r.id)} title="Change the department of this PRF"
                                className="min-w-[60px] rounded px-1 hover:bg-primary/10">{r.v.P || <span className="text-neutral-300">set…</span>}</button>
                            )}
                          </td>
                        )
                      }
                      return <td key={c.key} className={base}>{show(c, r.v)}</td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <datalist id="f09-departments">{INDEX.Department.map(d => <option key={d} value={d} />)}</datalist>
          </div>
          <div className="flex items-center justify-between border-t border-neutral-100 px-4 py-2 text-xs text-neutral-500">
            <span>{shown.length} lines · peach columns are calculated like the Excel formulas</span>
            <div className="flex items-center gap-2">
              <button disabled={page === 0} onClick={() => setPage(p => p - 1)} className="rounded-lg border px-2 py-1 disabled:opacity-40"><ChevronLeft className="h-3.5 w-3.5" /></button>
              <span>Page {page + 1} / {pages}</span>
              <button disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)} className="rounded-lg border px-2 py-1 disabled:opacity-40"><ChevronRight className="h-3.5 w-3.5" /></button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
