import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useSelector } from 'react-redux'
import {
  Search, Download, RefreshCw, FileSpreadsheet, ShoppingCart, BadgeCheck, PackageCheck,
  Hourglass, CheckCircle2, Layers, X, ChevronDown, ChevronRight, Package,
} from 'lucide-react'
import { saveAs } from 'file-saver'
import { getPrfs, mergePrfs, setPrfIgiConfirmation, PRF_STATUS_LABELS, PRF_STATUS_STYLES, cleanPrfNumber } from '../services/prfService'
import { ageLabel, initials, STATUS_DOT, isPending } from '../components/procurement/prfListUi'
import MasterListTabs from '../components/procurement/MasterListTabs'
import { trackingKey } from '../utils/trackingNumber'

const fmtShort = (d) =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'


const byNumber = (a, b) => trackingKey(a.prf_number).localeCompare(trackingKey(b.prf_number))
const canMergePending = p => ['pending_material', 'pending_procurement', 'pending_ehs', 'pending_depot'].includes(p.status) && !p.reapproval_return_status

const VALID_STATUSES = new Set([
  'all',
  'pending',
  'pending_material',
  'pending_procurement',
  'pending_ehs',
  'pending_depot',
  'approved',
  'rescheduled',
  'rejected',
  'cancelled',
])

export default function PrfMasterList() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const [prfs,    setPrfs]    = useState([])
  const [mergeOpen, setMergeOpen] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState([])
  const [primary, setPrimary] = useState('')
  const [mergeBusy, setMergeBusy] = useState(false)
  const [mergeError, setMergeError] = useState('')
  const canMerge = ['admin', 'procurement', 'purchasing', 'depot_manager'].includes(useSelector(s => s.auth.user?.role))
  const [loading, setLoading] = useState(true)
  const [err,     setErr]     = useState('')
  const [status, setStatus] = useState(() => {
    const requested = searchParams.get('status') || 'all'
    return VALID_STATUSES.has(requested) ? requested : 'all'
  })
  const [search,  setSearch]  = useState('')

  // Keep dashboard deep-links and browser back/forward navigation in sync with
  // the selected status tab.
  useEffect(() => {
    const requested = searchParams.get('status') || 'all'
    setStatus(VALID_STATUSES.has(requested) ? requested : 'all')
  }, [searchParams])

  const selectStatus = useCallback((nextStatus) => {
    setStatus(nextStatus)
    setSearchParams(current => {
      const next = new URLSearchParams(current)
      if (nextStatus === 'all') next.delete('status')
      else next.set('status', nextStatus)
      return next
    }, { replace: true })
  }, [setSearchParams])

  const fetchAll = useCallback(async () => {
    setLoading(true)
    setErr('')
    try {
      const res = await getPrfs({ summary: 1 })
      setPrfs(res?.data ?? [])
    } catch (e) {
      setErr(e.message || 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchAll() }, [fetchAll])

  const matchesSearch = useCallback((p) => {
    const q = search.trim().toLowerCase()
    return !q
      || cleanPrfNumber(p.prf_number).toLowerCase().includes(q)
      || (p.requester?.name || '').toLowerCase().includes(q)
      || (p.notes           || '').toLowerCase().includes(q)
  }, [search])

  // Completed and Closed PRFs have their own lists under the main one.
  // Rejected, Cancelled and Rescheduled show only on their own tabs, not under All.
  const rows = useMemo(() => prfs
    .filter(p => !['completed', 'closed'].includes(p.status)
      && (status === 'all' ? !['rejected', 'cancelled', 'rescheduled'].includes(p.status)
        : status === 'pending' ? String(p.status || '').startsWith('pending')
        : p.status === status)
      && matchesSearch(p))
    .sort(byNumber), [prfs, status, matchesSearch])
  const completedRows = useMemo(() => prfs
    .filter(p => p.status === 'completed' && matchesSearch(p))
    .sort(byNumber), [prfs, matchesSearch])
  const closedRows = useMemo(() => prfs
    .filter(p => p.status === 'closed' && matchesSearch(p))
    .sort(byNumber), [prfs, matchesSearch])

  const exportExcel = async (exportRows, label) => {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    wb.creator = 'SRS Procurement'
    const ws = wb.addWorksheet('PRF Master List', { views: [{ state: 'frozen', ySplit: 1 }] })

    ws.columns = [
      { header: '#',          key: 'idx',       width: 5  },
      { header: 'PRF Number', key: 'prf',       width: 26 },
      { header: 'Requester',  key: 'name',      width: 32 },
      { header: 'Date',       key: 'date',      width: 14 },
      { header: 'Items',      key: 'items',     width: 8  },
      { header: 'Categories', key: 'cats',      width: 30 },
      { header: 'Status',     key: 'status',    width: 18 },
      { header: 'IGI Done',   key: 'igi',       width: 12 },
    ]

    exportRows.forEach((p, i) => {
      ws.addRow({
        idx:    i + 1,
        prf:    p.prf_number || '—',
        name:   p.requester?.name || '—',
        date:   fmtShort(p.date),
        items:  p.items_count ?? 0,
        cats:   Array.isArray(p.material_category) ? p.material_category.join(', ') : '',
        status: PRF_STATUS_LABELS[p.status] || p.status,
        igi: p.igi_confirmed_at ? 'Yes' : 'No',
      })
    })

    const head = ws.getRow(1)
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B5E38' } }
    head.alignment = { vertical: 'middle', horizontal: 'center' }
    head.height = 22

    ws.eachRow({ includeEmpty: false }, (row, rowNum) => {
      row.alignment = { vertical: 'middle', horizontal: rowNum === 1 ? 'center' : 'left', wrapText: true }
      row.eachCell((cell) => {
        cell.border = {
          top:    { style: 'thin', color: { argb: 'FFE5E7EB' } },
          left:   { style: 'thin', color: { argb: 'FFE5E7EB' } },
          bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
          right:  { style: 'thin', color: { argb: 'FFE5E7EB' } },
        }
      })
    })

    const buffer = await wb.xlsx.writeBuffer()
    const date   = new Date().toISOString().slice(0, 10)
    saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
           `PRF-MasterList-${label}-${date}.xlsx`)
  }

  // Main tabs; the four approval stages sit under Pending as a stage filter.
  const TABS = [
    ['all',         'All'],
    ['pending',     'Pending'],
    ['approved',    'Approved'],
    ['rescheduled', 'Rescheduled'],
    ['rejected',    'Rejected'],
    ['cancelled',   'Cancelled'],
  ]
  const STAGES = [
    ['pending',             'All stages'],
    ['pending_material',    'Material Controller'],
    ['pending_procurement', 'Procurement'],
    ['pending_ehs',         'EHS'],
    ['pending_depot',       'Depot Manager'],
  ]
  const activeTab = status.startsWith('pending') ? 'pending' : status

  const counts = useMemo(() => {
    const c = { all: 0, pending: 0 }
    prfs.forEach(p => {
      if (!matchesSearch(p)) return
      c[p.status] = (c[p.status] || 0) + 1
      if (isPending(p)) c.pending += 1
      if (!['completed', 'closed', 'rejected', 'cancelled', 'rescheduled'].includes(p.status)) c.all += 1
    })
    return c
  }, [prfs, matchesSearch])

  const kpis = [
    { key: 'total',     label: 'Total PRFs',  value: prfs.length,                                  icon: Layers,       tone: 'text-secondary-700 bg-secondary/10', onClick: () => selectStatus('all') },
    { key: 'pending',   label: 'In approval', value: prfs.filter(isPending).length,                icon: Hourglass,    tone: 'text-amber-700 bg-amber-100',        onClick: () => selectStatus('pending') },
    { key: 'approved',  label: 'Approved',    value: prfs.filter(p => p.status === 'approved').length,  icon: CheckCircle2, tone: 'text-green-700 bg-green-100', onClick: () => selectStatus('approved') },
    { key: 'completed', label: 'Completed',   value: prfs.filter(p => p.status === 'completed').length, icon: BadgeCheck,   tone: 'text-teal-700 bg-teal-100',   onClick: () => document.getElementById('prf-completed')?.scrollIntoView({ behavior: 'smooth' }) },
    { key: 'closed',    label: 'Closed',      value: prfs.filter(p => p.status === 'closed').length,    icon: PackageCheck, tone: 'text-violet-700 bg-violet-100', onClick: () => document.getElementById('prf-closed')?.scrollIntoView({ behavior: 'smooth' }) },
  ]

  const open = p => navigate(`/procurement/${p.id}`)
  return (
    <div className="mx-auto max-w-[1600px] space-y-6 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary/70">Procurement</p>
          <h1 className="mt-1 flex items-center gap-2.5 text-2xl font-extrabold leading-tight text-secondary-700 sm:text-[28px]">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary">
              <FileSpreadsheet className="h-5 w-5" />
            </span>
            PRF Master List
          </h1>
          <p className="mt-1.5 text-sm text-neutral-400">Every purchase request in one place, sorted by number.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MasterListTabs />
          {canMerge && <button type="button" aria-pressed={selecting} className="h-9 rounded-lg border bg-white px-3 text-xs font-semibold" onClick={() => {
            setSelecting(!selecting)
            setSelected([])
            setPrimary('')
          }}>{selecting ? 'Cancel selection' : 'Select'}</button>}
          {selecting && <button type="button" disabled={selected.length < 2} className="h-9 rounded-lg bg-primary px-3 text-xs font-semibold text-white disabled:opacity-50" onClick={() => {
            setPrimary('')
            setMergeError('')
            setMergeOpen(true)
          }}>Merge ({selected.length})</button>}
          <button onClick={fetchAll} disabled={loading} title="Refresh"
            className="flex h-9 items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-xs font-bold text-neutral-600 shadow-sm transition hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button onClick={() => exportExcel(rows, status)} disabled={loading || rows.length === 0}
            className="flex h-9 items-center gap-2 rounded-xl bg-primary px-4 text-xs font-bold text-white shadow-sm shadow-primary/20 transition hover:bg-primary/90 disabled:opacity-50">
            <Download className="h-3.5 w-3.5" /> Export Excel
          </button>
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {kpis.map(k => {
          const Icon = k.icon
          return (
            <button key={k.key} type="button" onClick={k.onClick}
              className="group flex items-center gap-3 rounded-2xl border border-neutral-100 bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-primary/20 hover:shadow-md">
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${k.tone}`}>
                <Icon className="h-5 w-5" />
              </span>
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

      {/* Main list */}
      <section className="overflow-hidden rounded-2xl border border-neutral-100 bg-white shadow-sm">
        <div className="space-y-3 border-b border-neutral-100 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-neutral-100/80 p-1">
              {TABS.map(([key, label]) => {
                const active = activeTab === key
                return (
                  <button key={key} onClick={() => selectStatus(key)} aria-pressed={active}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                      active ? 'bg-white text-secondary-700 shadow-sm' : 'text-neutral-500 hover:text-secondary-700'
                    }`}>
                    {label}
                    <span className={`rounded-md px-1.5 py-px text-[10px] tabular-nums ${active ? 'bg-primary text-white' : 'bg-neutral-200/80 text-neutral-500'}`}>
                      {counts[key] || 0}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-300" />
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Search PRF number, requester or notes…"
                className="h-9 w-full rounded-xl border border-neutral-200 bg-neutral-50/60 pl-9 pr-8 text-xs outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15" />
              {search && (
                <button type="button" onClick={() => setSearch('')} title="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <span className="text-xs text-neutral-400">
              <span className="font-bold text-secondary-700 tabular-nums">{rows.length}</span> record{rows.length !== 1 ? 's' : ''}
            </span>
          </div>

          {activeTab === 'pending' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">Waiting on</span>
              {STAGES.map(([key, label]) => {
                const active = status === key
                return (
                  <button key={key} onClick={() => selectStatus(key)} aria-pressed={active}
                    className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold transition ${
                      active ? 'border-primary bg-primary/10 text-primary' : 'border-neutral-200 text-neutral-500 hover:border-neutral-300 hover:text-secondary-700'
                    }`}>
                    {key !== 'pending' && <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[key]}`} />}
                    {label}
                    <span className="tabular-nums text-neutral-400">{counts[key] || 0}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {mergeOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <form role="dialog" aria-modal="true" aria-label="Merge PRFs" className="w-full max-w-lg space-y-3 rounded-lg bg-white p-5" onSubmit={async e => {
            e.preventDefault()
            setMergeBusy(true)
            setMergeError('')
            try {
              await mergePrfs(selected, Number(primary))
              setSelected([])
              setPrimary('')
              setMergeOpen(false)
              setSelecting(false)
              await fetchAll()
            } catch (error) { setMergeError(error.message) } finally { setMergeBusy(false) }
          }}>
            <h2 className="font-bold">Merge {selected.length} PRFs</h2>
            <label htmlFor="merge-primary" className="block text-sm font-semibold">Keep requester and details from</label>
            <select id="merge-primary" required aria-label="Primary PRF and requester" value={primary} onChange={e => setPrimary(e.target.value)} className="rounded border p-2 text-xs">
              <option value="">Select primary PRF and requester</option>
              {prfs.filter(p => selected.includes(p.id)).map(p => <option key={p.id} value={p.id}>{p.requester?.name} · {p.prf_number || `#${p.id}`}</option>)}
            </select>
            <button disabled={selected.length < 2 || !primary || mergeBusy} className="ml-2 rounded bg-primary px-3 py-2 text-xs text-white disabled:opacity-50">Merge selected</button>
            <button type="button" disabled={mergeBusy} onClick={() => setMergeOpen(false)} className="ml-2 rounded border px-3 py-2 text-xs">Back</button>
            {mergeError && <p role="alert" className="text-xs text-red-600">{mergeError}</p>}
          </form>
        </div>}
        <PrfTable rows={selecting ? prfs.filter(canMergePending) : rows} loading={loading} err={err} selection={selecting ? selected : null}
          onToggle={id => setSelected(ids => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id])}
          emptyText={selecting ? 'No PRFs awaiting initial final approval are available to merge' : search ? 'No PRFs match your search' : 'No PRFs in this view'} onOpen={open} />
      </section>

      <Section id="prf-completed" icon={BadgeCheck} title="Completed PRFs" subtitle="Every item has its purchase order"
        accent="teal" rows={completedRows} loading={loading} err={err}
        onExport={() => exportExcel(completedRows, 'completed')} emptyText="No completed PRFs yet" onOpen={open} />

      <Section id="prf-closed" icon={PackageCheck} title="Closed PRFs" subtitle="The goods have reached the store"
        accent="violet" rows={closedRows} loading={loading} err={err}
        onExport={() => exportExcel(closedRows, 'closed')} emptyText="No closed PRFs yet" onOpen={open} showIgi
        onMarkIgi={canMerge ? async p => {
          const { data } = await setPrfIgiConfirmation(p.id, !p.igi_confirmed_at)
          setPrfs(current => current.map(row => row.id === p.id ? { ...row, ...data } : row))
        } : undefined} />
    </div>
  )
}

const SECTION_ACCENTS = {
  teal:   { icon: 'bg-teal-100 text-teal-700',     badge: 'bg-teal-50 text-teal-700 border-teal-200' },
  violet: { icon: 'bg-violet-100 text-violet-700', badge: 'bg-violet-50 text-violet-700 border-violet-200' },
}

function Section({ id, icon: Icon, title, subtitle, accent, rows, loading, err, onExport, emptyText, onOpen, showIgi, onMarkIgi }) {
  const [openSection, setOpenSection] = useState(true)
  const a = SECTION_ACCENTS[accent]
  return (
    <section id={id} className="scroll-mt-6 overflow-hidden rounded-2xl border border-neutral-100 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
        <button type="button" onClick={() => setOpenSection(o => !o)} aria-expanded={openSection}
          className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${a.icon}`}><Icon className="h-[18px] w-[18px]" /></span>
          <span className="min-w-0">
            <span className="flex items-center gap-2 text-sm font-extrabold text-secondary-700">
              {title}
              <span className={`rounded-full border px-2 py-px text-[10px] font-bold tabular-nums ${a.badge}`}>{rows.length}</span>
            </span>
            <span className="block text-[11px] text-neutral-400">{subtitle}</span>
          </span>
          {openSection ? <ChevronDown className="ml-1 h-4 w-4 text-neutral-400" /> : <ChevronRight className="ml-1 h-4 w-4 text-neutral-400" />}
        </button>
        <button onClick={onExport} disabled={loading || rows.length === 0}
          className="flex h-8 items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-xs font-bold text-neutral-600 transition hover:bg-neutral-50 disabled:opacity-50">
          <Download className="h-3.5 w-3.5" /> Export Excel
        </button>
      </div>
      {openSection && <div className="border-t border-neutral-100"><PrfTable rows={rows} loading={loading} err={err} emptyText={emptyText} onOpen={onOpen} showIgi={showIgi} onMarkIgi={onMarkIgi} /></div>}
    </section>
  )
}

function PrfTable({ rows, loading, err, emptyText, onOpen, showIgi = false, selection = null, onToggle, onMarkIgi }) {
  const [marking, setMarking] = useState(null)
  const [markError, setMarkError] = useState('')
  const [sort, setSort] = useState({ key: '', direction: 1 })
  const value = (p, key) => ({
    '#': p.id, 'PRF Number': trackingKey(p.prf_number), Requester: p.requester?.name,
    Date: p.date, Items: p.items_count, Categories: p.material_category?.join(', '),
    Status: PRF_STATUS_LABELS[p.status], IGI: p.igi_confirmed_at ? 1 : 0,
  })[key]
  const sortedRows = sort.key ? [...rows].sort((a, b) =>
    sort.direction * String(value(a, sort.key) ?? '').localeCompare(String(value(b, sort.key) ?? ''), undefined, { numeric: true })
  ) : rows
  if (loading) {
    return (
      <div className="animate-pulse divide-y divide-neutral-50 px-5">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="flex items-center gap-4 py-4">
            <span className="h-3 w-6 rounded bg-neutral-100" />
            <span className="h-3 w-36 rounded bg-neutral-100" />
            <span className="h-7 w-7 rounded-full bg-neutral-100" />
            <span className="h-3 w-32 rounded bg-neutral-100" />
            <span className="ml-auto h-5 w-28 rounded-full bg-neutral-100" />
          </div>
        ))}
      </div>
    )
  }
  if (err) return <div className="py-12 text-center text-sm text-red-500">{err}</div>
  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-14 text-neutral-300">
        <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-neutral-50"><ShoppingCart className="h-6 w-6" /></span>
        <p className="text-sm font-semibold text-neutral-400">{emptyText}</p>
      </div>
    )
  }

  return (
    <div className="overflow-x-auto">
      {markError && <p role="alert" className="px-4 py-2 text-sm text-red-700">{markError}</p>}
      <table className="w-full min-w-[860px] text-xs">
        <thead>
          <tr className="border-b border-neutral-100 bg-neutral-50/70">
            {selection && <th className="w-10"><span className="sr-only">Select PRF</span></th>}
            {[['#', 'w-12 text-center'], ['PRF Number', ''], ['Requester', ''], ['Date', ''], ['Items', 'text-center'], ['Categories', ''], ['Status', ''], ...(showIgi ? [['IGI', 'text-center']] : []), ['', 'w-8']].map(([h, cls]) => (
              <th key={h || 'go'} aria-sort={sort.key === h && h ? (sort.direction === 1 ? 'ascending' : 'descending') : undefined} className={`px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-neutral-400 ${cls}`}>
                {h && <button type="button" onClick={() => setSort({ key: h, direction: sort.key === h ? -sort.direction : 1 })}>{h} {sort.key === h ? (sort.direction === 1 ? '↑' : '↓') : '↕'}</button>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100/80">
          {sortedRows.map((p, i) => {
            const cats = Array.isArray(p.material_category) ? p.material_category : []
            return (
              <tr key={p.id} onClick={() => selection ? onToggle(p.id) : onOpen(p)} className="group cursor-pointer transition-colors hover:bg-primary/[0.035]">
                {selection && <td className="px-3" onClick={event => event.stopPropagation()}>
                  <input type="checkbox" aria-label={`Select PRF ${p.prf_number || p.id}`} disabled={!canMergePending(p)}
                    checked={selection.includes(p.id)} onChange={() => onToggle(p.id)} />
                </td>}
                <td className="px-4 py-3 text-center font-semibold tabular-nums text-neutral-300">{i + 1}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <span className="font-mono text-[12.5px] font-bold text-secondary-700 group-hover:text-primary">
                    {cleanPrfNumber(p.prf_number) || <span className="font-normal italic text-neutral-300">—</span>}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span className="flex items-center gap-2.5">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-secondary/10 text-[10px] font-bold text-secondary-700">
                      {initials(p.requester?.name)}
                    </span>
                    <span className="font-semibold text-secondary-700">{p.requester?.name || '—'}</span>
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-3">
                  <span className="block font-medium text-secondary-700">{fmtShort(p.date)}</span>
                  <span className="block text-[10px] text-neutral-400">{ageLabel(p.created_at || p.date)}</span>
                </td>
                <td className="px-4 py-3 text-center">
                  <span className="inline-flex items-center gap-1 rounded-md bg-neutral-100 px-2 py-0.5 font-bold tabular-nums text-neutral-600">
                    <Package className="h-3 w-3 text-neutral-400" />{p.items_count ?? 0}
                  </span>
                </td>
                <td className="max-w-[260px] px-4 py-3">
                  {cats.length ? (
                    <span className="flex flex-wrap gap-1">
                      {cats.slice(0, 2).map(c => (
                        <span key={c} className="max-w-[150px] truncate rounded-md border border-neutral-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-neutral-600">{c}</span>
                      ))}
                      {cats.length > 2 && <span className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10px] font-bold text-neutral-500" title={cats.slice(2).join(', ')}>+{cats.length - 2}</span>}
                    </span>
                  ) : <span className="text-neutral-300">—</span>}
                </td>
                <td className="px-4 py-3">
                  <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold ${PRF_STATUS_STYLES[p.status]}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[p.status] || 'bg-neutral-400'}`} />
                    {PRF_STATUS_LABELS[p.status] || p.status}
                  </span>
                </td>
                {showIgi && <td className="px-4 py-3 text-center">
                  <button type="button" aria-label={`IGI completed for ${cleanPrfNumber(p.prf_number)}`}
                    aria-pressed={Boolean(p.igi_confirmed_at)}
                    title={p.igi_confirmed_at ? 'IGI marked as done' : 'Mark IGI as done'}
                    disabled={!onMarkIgi || marking !== null}
                    onClick={async e => {
                      e.stopPropagation()
                      setMarking(p.id)
                      setMarkError('')
                      try { await onMarkIgi(p) } catch (error) { setMarkError(error.message) } finally { setMarking(null) }
                    }}
                    className={`inline-grid h-7 w-7 place-items-center rounded border transition-colors disabled:cursor-default ${p.igi_confirmed_at ? 'border-green-500 bg-green-500 text-white' : 'border-neutral-300 bg-white text-neutral-300 hover:border-green-400'}`}>
                    <CheckCircle2 className="h-4 w-4" />
                  </button>
                </td>}
                <td className="px-2 py-3 text-neutral-300">
                  <ChevronRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:text-primary" />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
