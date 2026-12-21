import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSelector } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import {
  ClipboardList, Copy, Eye, Loader2, Pencil, Plus, RefreshCw, Search, X, Package,
  Layers, Hourglass, CheckCircle2, BadgeCheck, PackageCheck, MapPin,
} from 'lucide-react'
import { cleanPrfNumber, getPrf, getPrfs, PRF_STATUS_LABELS, PRF_STATUS_STYLES } from '../services/prfService'
import { ageLabel, initials, STATUS_DOT, isPending } from '../components/procurement/prfListUi'
import PrfPreviewModal from '../components/procurement/PrfPreviewModal'

const fmt = value => value
  ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  : '—'

const stageText = {
  pending_material: 'Waiting for Material Controller',
  pending_procurement: 'Material Controller approved · Waiting for Procurement',
  pending_ehs: 'Procurement approved · Waiting for EHS Manager',
  pending_depot: 'EHS Manager approved · Waiting for Depot Manager',
  approved: 'Fully approved',
  completed: 'Completed · purchase order approved',
  closed: 'Closed · goods received in the store',
  rescheduled: 'Rescheduled · submit it again on a later date',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
}

const TABS = [
  ['all',         'All'],
  ['pending',     'Pending'],
  ['approved',    'Approved'],
  ['completed',   'Completed'],
  ['closed',      'Closed'],
  ['rescheduled', 'Rescheduled'],
  ['rejected',    'Rejected'],
  ['cancelled',   'Cancelled'],
]

const matchesTab = (p, tab) => tab === 'all' || (tab === 'pending' ? isPending(p) : p.status === tab)

export default function MyPrfRequestsPage() {
  const navigate = useNavigate()
  const { user } = useSelector(state => state.auth)
  const canReviewAll = ['admin', 'material_controller', 'procurement', 'purchasing', 'ehs_manager', 'depot_manager', 'hm_supervisor'].includes(user?.role)
    || ['prf.approve_material', 'prf.approve_procurement', 'prf.approve_ehs', 'prf.approve_depot'].some(permission => user?.permissions?.includes(permission))
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null)
  const [previewingId, setPreviewingId] = useState(null)
  const [tab, setTab] = useState('all')
  const [search, setSearch] = useState('')

  const openPreview = async id => {
    setPreviewingId(id)
    try {
      const res = await getPrf(id)
      setPreview(res?.data ?? res)
    } catch (e) {
      setError(e.message || 'Failed to load purchase request details')
    } finally {
      setPreviewingId(null)
    }
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await getPrfs(canReviewAll ? {} : { mine: 1 })
      setRequests(res?.data ?? [])
    } catch (e) {
      setError(e.message || 'Failed to load purchase requests')
    } finally {
      setLoading(false)
    }
  }, [canReviewAll])

  useEffect(() => { load() }, [load])

  const matchesSearch = useCallback(p => {
    const q = search.trim().toLowerCase()
    return !q
      || cleanPrfNumber(p.prf_number).toLowerCase().includes(q)
      || (p.requester?.name || '').toLowerCase().includes(q)
      || (p.delivery_location || '').toLowerCase().includes(q)
  }, [search])

  const counts = useMemo(() => {
    const c = {}
    requests.filter(matchesSearch).forEach(p => TABS.forEach(([key]) => { if (matchesTab(p, key)) c[key] = (c[key] || 0) + 1 }))
    return c
  }, [requests, matchesSearch])

  const rows = useMemo(() => requests.filter(p => matchesTab(p, tab) && matchesSearch(p)), [requests, tab, matchesSearch])

  const kpis = [
    { key: 'all',       label: canReviewAll ? 'Total requests' : 'My requests', value: requests.length, icon: Layers, tone: 'text-secondary-700 bg-secondary/10' },
    { key: 'pending',   label: 'In approval', value: requests.filter(isPending).length, icon: Hourglass, tone: 'text-amber-700 bg-amber-100' },
    { key: 'approved',  label: 'Approved',    value: requests.filter(p => p.status === 'approved').length,  icon: CheckCircle2, tone: 'text-green-700 bg-green-100' },
    { key: 'completed', label: 'Completed',   value: requests.filter(p => p.status === 'completed').length, icon: BadgeCheck,   tone: 'text-teal-700 bg-teal-100' },
    { key: 'closed',    label: 'Closed',      value: requests.filter(p => p.status === 'closed').length,    icon: PackageCheck, tone: 'text-violet-700 bg-violet-100' },
  ]

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6 p-4 sm:p-6 lg:p-7">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary/70">Purchase Requests</p>
          <h1 className="mt-1 flex items-center gap-2.5 text-2xl font-extrabold leading-tight text-secondary-700 sm:text-[28px]">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary">
              <ClipboardList className="h-5 w-5" />
            </span>
            {canReviewAll ? 'Purchase Requests' : 'My Purchase Requests'}
          </h1>
          <p className="mt-1.5 text-sm text-neutral-400">
            {canReviewAll ? 'Track submitted PRFs and their current approval stage' : 'Track approvals and updates for your submitted PRFs'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} disabled={loading} title="Refresh"
            className="flex h-9 items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-xs font-bold text-neutral-600 shadow-sm transition hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button onClick={() => navigate('/purchase-request/new')}
            className="flex h-9 items-center gap-2 rounded-xl bg-primary px-4 text-xs font-bold text-white shadow-sm shadow-primary/20 transition hover:bg-primary/90">
            <Plus className="h-4 w-4" /> New Request
          </button>
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {kpis.map(k => {
          const Icon = k.icon
          return (
            <button key={k.key} type="button" onClick={() => setTab(k.key)}
              className={`group flex items-center gap-3 rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
                tab === k.key ? 'border-primary/40 ring-2 ring-primary/10' : 'border-neutral-100 hover:border-primary/20'
              }`}>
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

      {/* List */}
      <section className="overflow-hidden rounded-2xl border border-neutral-100 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-neutral-100 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-neutral-100/80 p-1">
            {TABS.map(([key, label]) => {
              const active = tab === key
              return (
                <button key={key} onClick={() => setTab(key)} aria-pressed={active}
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
              placeholder={canReviewAll ? 'Search PRF number, requester or delivery…' : 'Search PRF number or delivery…'}
              className="h-9 w-full rounded-xl border border-neutral-200 bg-neutral-50/60 pl-9 pr-8 text-xs outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15" />
            {search && (
              <button type="button" onClick={() => setSearch('')} title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <span className="text-xs text-neutral-400">
            <span className="font-bold tabular-nums text-secondary-700">{rows.length}</span> record{rows.length !== 1 ? 's' : ''}
          </span>
        </div>

        {loading ? (
          <div className="animate-pulse divide-y divide-neutral-50 px-5">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="flex items-center gap-4 py-4">
                <span className="h-3 w-36 rounded bg-neutral-100" />
                <span className="h-7 w-7 rounded-full bg-neutral-100" />
                <span className="h-3 w-32 rounded bg-neutral-100" />
                <span className="ml-auto h-5 w-40 rounded-full bg-neutral-100" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="py-16 text-center text-sm text-red-600">{error}</div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16">
            <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-neutral-50 text-neutral-300"><ClipboardList className="h-6 w-6" /></span>
            <p className="text-sm font-bold text-secondary-700">
              {requests.length === 0 ? 'No purchase requests yet' : search ? 'No requests match your search' : 'No requests in this view'}
            </p>
            {requests.length === 0 && <p className="mt-1 text-xs text-neutral-400">Your submitted requests will appear here.</p>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-xs">
              <thead>
                <tr className="border-b border-neutral-100 bg-neutral-50/70">
                  {['PRF Number', 'Requested By', 'Submitted', 'Delivery', 'Current Stage', 'Last Updated', 'Items', ''].map(label => (
                    <th key={label || 'actions'} className={`px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-neutral-400 ${label === 'Items' ? 'text-center' : ''}`}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100/80">
                {rows.map(request => {
                  const canEdit = String(request.requested_by) === String(user?.id)
                    && request.status === 'pending_material'
                    && (request.approvals ?? []).length === 0
                  return (
                    <tr key={request.id} className="group transition-colors hover:bg-primary/[0.035]">
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="font-mono text-[12.5px] font-bold text-secondary-700">{cleanPrfNumber(request.prf_number)}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="flex items-center gap-2.5">
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-secondary/10 text-[10px] font-bold text-secondary-700">
                            {initials(request.requester?.name)}
                          </span>
                          <span className="font-semibold text-secondary-700">{request.requester?.name || '—'}</span>
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="block font-medium text-secondary-700">{fmt(request.created_at)}</span>
                        <span className="block text-[10px] text-neutral-400">{ageLabel(request.created_at)}</span>
                      </td>
                      <td className="px-4 py-3 text-neutral-600">
                        {request.delivery_location
                          ? <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3 text-neutral-300" />{request.delivery_location}</span>
                          : <span className="text-neutral-300">—</span>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold ${PRF_STATUS_STYLES[request.status]}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[request.status] || 'bg-neutral-400'}`} />
                          {PRF_STATUS_LABELS[request.status] || request.status}
                        </span>
                        <p className="mt-1 text-[10px] text-neutral-400">{stageText[request.status] || request.status}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="block text-neutral-600">{fmt(request.updated_at)}</span>
                        <span className="block text-[10px] text-neutral-400">{ageLabel(request.updated_at)}</span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="inline-flex items-center gap-1 rounded-md bg-neutral-100 px-2 py-0.5 font-bold tabular-nums text-neutral-600">
                          <Package className="h-3 w-3 text-neutral-400" />{request.items?.length ?? 0}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button onClick={() => openPreview(request.id)} title="Quick view" disabled={previewingId === request.id}
                            className="grid h-8 w-8 place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-500 transition hover:border-primary hover:text-primary disabled:opacity-60">
                            {previewingId === request.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                          </button>
                          {String(request.requested_by) === String(user?.id) && (
                            <button onClick={() => navigate(`/purchase-request/new?duplicate=${request.id}`)} title="Duplicate as a new request"
                              aria-label={`Duplicate ${cleanPrfNumber(request.prf_number)}`}
                              className="grid h-8 w-8 place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-500 transition hover:border-primary hover:text-primary">
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {canEdit && (
                            <button onClick={() => navigate(`/purchase-request/${request.id}/edit`)} title="Edit request"
                              className="grid h-8 w-8 place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-500 transition hover:border-primary hover:text-primary">
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {preview && <PrfPreviewModal prf={preview} onClose={() => setPreview(null)} onOpen={() => navigate(`/purchase-request/${preview.id}`)} />}
    </div>
  )
}
