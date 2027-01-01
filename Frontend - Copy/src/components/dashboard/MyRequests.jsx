import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, ArrowRight, CalendarDays, Check, ChevronRight, ClipboardList, Clock, PackageCheck, ShoppingCart } from 'lucide-react'
import { getLeaveRequests } from '../../services/leaveService'
import { cleanPrfNumber, getPrfs, PRF_STATUS_LABELS, PRF_STATUS_STYLES } from '../../services/prfService'

/**
 * Everything the signed-in person asked for, in one list: purchase requests,
 * leave and overtime, each with the steps left before it is done.
 */
const MAX_ROWS = 6
const RECENT_DAYS = 14

const KINDS = {
  purchase: { label: 'Purchase', icon: ShoppingCart, tone: 'bg-primary/10 text-primary', all: '/purchase-requests', steps: ['Approval', 'Ordered', 'Delivery', 'Received'] },
  leave:    { label: 'Leave',    icon: CalendarDays, tone: 'bg-green-50 text-green-700', all: '/human-resources/leave', steps: ['Manager', 'HR', 'Final approval', 'Approved'] },
  overtime: { label: 'Overtime', icon: Clock,        tone: 'bg-orange-50 text-orange-700', all: '/human-resources/overtime', steps: ['Manager', 'HR', 'Final approval', 'Approved'] },
}
const TABS = [['all', 'All'], ...Object.entries(KINDS).map(([key, kind]) => [key, kind.label])]

const AMBER = 'border-amber-300 bg-amber-50 text-amber-800'
const GREEN = PRF_STATUS_STYLES.approved
const RED = PRF_STATUS_STYLES.rejected
const GREY = PRF_STATUS_STYLES.cancelled

const fmt = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''
const count = (n, word) => `${Number(n)} ${word}${Number(n) === 1 ? '' : 's'}`

// step: index of the step being waited on, 4 = finished, null = stopped or on hold.
function purchaseStage(row) {
  if (row.pending_deliveries.length) return { step: 2, label: 'Delivery arrived', style: AMBER }
  if (row.status === 'closed' || (row.status === 'completed' && row.fully_received)) return { step: 4, label: 'Received', style: GREEN }
  if (row.waiting_for_delivery) return { step: 2, label: 'Awaiting delivery', style: PRF_STATUS_STYLES.pending_ehs }
  // "Completed" means every item is on a PO, which is not the end for the requester.
  if (row.status === 'completed') return { step: 1, label: 'Ordering', style: PRF_STATUS_STYLES.completed }
  return {
    step: row.status === 'approved' ? 1 : row.status.startsWith('pending') ? 0 : null,
    label: PRF_STATUS_LABELS[row.status] || row.status,
    style: PRF_STATUS_STYLES[row.status] || GREY,
  }
}

const LEAVE_STAGES = {
  pending:              { step: 0, label: 'Pending Manager', style: PRF_STATUS_STYLES.pending_material },
  manager_approved:     { step: 1, label: 'Pending HR', style: PRF_STATUS_STYLES.pending_ehs },
  hr_approved:          { step: 2, label: 'Pending Final Approval', style: PRF_STATUS_STYLES.pending_depot },
  approved:             { step: 4, label: 'Approved', style: GREEN },
  cancellation_pending: { step: null, open: true, label: 'Cancellation pending', style: AMBER },
  amendment_pending:    { step: null, open: true, label: 'Change pending', style: AMBER },
  rescheduled:          { step: null, open: true, label: 'Submit again', style: AMBER },
  rejected:             { step: null, label: 'Rejected', style: RED },
  cancelled:            { step: null, label: 'Cancelled', style: GREY },
}

const toPurchase = row => {
  const stage = purchaseStage(row)
  return {
    key: `p${row.id}`, kind: 'purchase', row, stage,
    title: 'Purchase request', number: cleanPrfNumber(row.prf_number),
    detail: `${fmt(row.created_at)} · ${count(row.items_count, 'item')}`,
    href: `/purchase-request/${row.id}`,
  }
}

const toLeave = (row, userName) => {
  const overtime = row.type === 'otr'
  const range = row.end_date && row.end_date !== row.start_date ? `${fmt(row.start_date)} – ${fmt(row.end_date)}` : fmt(row.start_date)
  // Requests can be submitted for someone else.
  const who = row.employee_name && row.employee_name.trim().toLowerCase() !== (userName || '').trim().toLowerCase() ? ` · ${row.employee_name}` : ''
  const type = row.leave_type || ''
  return {
    key: `l${row.id}`, kind: overtime ? 'overtime' : 'leave', row,
    stage: LEAVE_STAGES[row.status] || { step: null, label: row.status, style: GREY },
    title: overtime ? 'Overtime' : `${type.charAt(0).toUpperCase()}${type.slice(1)} leave`.trim(),
    number: row.tracking_no,
    detail: (overtime
      ? `${fmt(row.ot_date)} · ${row.start_time?.slice(0, 5)}–${row.end_time?.slice(0, 5)} · ${count(row.hours, 'hour')}`
      : `${range} · ${count(row.days, 'day')}`) + who,
    href: `${overtime ? '/human-resources/overtime' : '/human-resources/leave'}?${row.status === 'rescheduled' ? 'resubmit' : 'req'}=${row.id}`,
  }
}

const isOpen = item => item.stage.open || (item.stage.step !== null && item.stage.step < 4)

function Steps({ kind, step }) {
  const steps = KINDS[kind].steps
  return (
    <ol className="hidden flex-1 items-center gap-2 xl:flex" aria-label={step >= steps.length ? 'All steps done' : `Step ${step + 1} of ${steps.length}`}>
      {steps.map((name, index) => {
        const done = index < step
        const current = index === step
        return (
          <li key={name} className="flex flex-1 items-center gap-2 last:w-24 last:flex-none">
            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${
              done ? 'bg-green-600 text-white' : current ? 'bg-primary text-white ring-4 ring-primary/10' : 'bg-neutral-100 text-neutral-500'}`}>
              {done ? <Check className="h-3 w-3" /> : index + 1}
            </span>
            <span className={`whitespace-nowrap text-[11px] font-semibold ${done || current ? 'text-secondary-700' : 'text-neutral-500'}`}>{name}</span>
            {index < steps.length - 1 && <span className={`h-px flex-1 ${done ? 'bg-green-500' : 'bg-neutral-200'}`} />}
          </li>
        )
      })}
    </ol>
  )
}

export default function MyRequests({ userId, userName }) {
  const [items, setItems] = useState({ purchase: [], leave: [] })
  const [error, setError] = useState(false)
  const [tab, setTab] = useState('all')

  useEffect(() => {
    let active = true
    const load = async () => {
      // One list failing must not hide the other.
      const [prfs, leaves] = await Promise.allSettled([getPrfs({ requester_dashboard: 1 }), getLeaveRequests({ dashboard: 'mine' })])
      if (!active) return
      setItems(previous => ({
        purchase: prfs.status === 'fulfilled' ? (prfs.value.data ?? []).map(toPurchase) : previous.purchase,
        leave: leaves.status === 'fulfilled' ? (leaves.value.data ?? []).map(row => toLeave(row, userName)) : previous.leave,
      }))
      setError([prfs, leaves].some(result => result.status === 'rejected'))
    }
    const refresh = () => { if (!document.hidden) load() }
    load()
    const timer = setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [userId, userName])

  const all = [...items.purchase, ...items.leave].sort((a, b) => new Date(b.row.created_at) - new Date(a.row.created_at))
  if (!all.length && !error) return null

  const inTab = all.filter(item => tab === 'all' || item.kind === tab)
  const open = inTab.filter(isOpen)
  // What is still moving first, then what was decided lately.
  const since = new Date()
  since.setDate(since.getDate() - RECENT_DAYS)
  const recent = inTab.filter(item => !isOpen(item) && new Date(item.row.updated_at) >= since)
  const shown = [...open, ...recent].slice(0, MAX_ROWS)
  const deliveries = items.purchase.flatMap(item => item.row.pending_deliveries.map(batch => ({ ...batch, item })))
  const openTotal = all.filter(isOpen).length

  return (
    <section className="overflow-hidden rounded-2xl border border-neutral-100 bg-white shadow-sm" aria-label="My requests">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary"><ClipboardList className="h-5 w-5" /></span>
          <div>
            <h2 className="text-sm font-bold text-secondary-700">My Requests</h2>
            <p className="text-[11px] text-neutral-500">{openTotal ? `${openTotal} in progress` : 'Nothing in progress'}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-neutral-100/80 p-1">
          {TABS.map(([key, label]) => {
            const active = tab === key
            return (
              <button key={key} type="button" onClick={() => setTab(key)} aria-pressed={active}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${active ? 'bg-white text-secondary-700 shadow-sm' : 'text-neutral-500 hover:text-secondary-700'}`}>
                {label}
                <span className={`rounded-md px-1.5 py-px text-[10px] tabular-nums ${active ? 'bg-primary text-white' : 'bg-neutral-200/80 text-neutral-500'}`}>
                  {all.filter(item => isOpen(item) && (key === 'all' || item.kind === key)).length}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {error && (
        <p role="alert" className="flex items-center gap-2 border-b border-red-100 bg-red-50 px-5 py-3 text-xs font-semibold text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> Couldn't refresh all of your requests.
        </p>
      )}

      {['all', 'purchase'].includes(tab) && deliveries.map(({ item, po_id, batch_id }) => (
        <div key={batch_id} className="flex flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50/70 px-5 py-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700"><PackageCheck className="h-5 w-5" /></span>
          <p className="min-w-[200px] flex-1 text-xs text-amber-900">
            <strong className="block text-[13px]">Your delivery has arrived</strong>
            {item.number || `PRF #${item.row.id}`} · Collect your items and confirm what you accept.
          </p>
          <Link to={`/purchase-order/${po_id}`}
            className="flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-bold text-white transition hover:bg-primary/90">
            Review delivery <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ))}

      {shown.length === 0 && <p className="px-5 py-8 text-center text-xs text-neutral-500">Nothing in progress here, and nothing decided in the last {RECENT_DAYS} days.</p>}
      <ul className="divide-y divide-neutral-100/80">
        {shown.map(item => {
          const { icon: Icon, tone } = KINDS[item.kind]
          return (
            <li key={item.key}>
              <Link to={item.href} className="group flex items-center gap-4 px-5 py-3 transition-colors hover:bg-primary/[0.035]">
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${tone}`}><Icon className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1 xl:w-72 xl:flex-none">
                  <span className="flex flex-wrap items-baseline gap-x-2 text-xs font-bold text-secondary-700">
                    {item.title}
                    {item.number && <span className="font-mono text-[11px] font-semibold text-neutral-500">{item.number}</span>}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-neutral-500">{item.detail}</span>
                </span>
                {item.stage.step === null ? <span className="hidden flex-1 xl:block" /> : <Steps kind={item.kind} step={item.stage.step} />}
                <span className="flex shrink-0 justify-end xl:w-44">
                  <span className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold ${item.stage.style}`}>{item.stage.label}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300 transition group-hover:text-primary" />
              </Link>
            </li>
          )
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-neutral-100 bg-neutral-50/50 px-5 py-3">
        {Object.entries(KINDS).filter(([key]) => tab === 'all' || tab === key).map(([key, kind]) => (
          <Link key={key} to={kind.all} className="flex items-center gap-1 text-[11px] font-bold text-primary hover:underline">
            All {kind.label.toLowerCase()} requests <ArrowRight className="h-3 w-3" />
          </Link>
        ))}
        {open.length > MAX_ROWS && <span className="ml-auto text-[11px] text-neutral-500">Showing {MAX_ROWS} of {open.length} in progress</span>}
      </div>
    </section>
  )
}
