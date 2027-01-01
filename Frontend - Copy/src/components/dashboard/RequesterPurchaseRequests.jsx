import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, ArrowRight, Check, ChevronRight, PackageCheck, ShoppingCart } from 'lucide-react'
import { cleanPrfNumber, getPrfs, PRF_STATUS_LABELS, PRF_STATUS_STYLES } from '../../services/prfService'

const STEPS = ['Approval', 'Ordered', 'Delivery', 'Received']
const FINISHED = ['closed', 'cancelled', 'rejected', 'rescheduled']
const MAX_ROWS = 5

const fmt = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''

// Where the request stands for the person who asked for it. The PRF turns
// "Completed" once its items are on a PO, which is not the end for them.
function stageOf(row) {
  if (row.pending_deliveries.length) return { step: 2, label: 'Delivery arrived', style: 'border-amber-300 bg-amber-50 text-amber-800' }
  if (row.status === 'closed') return { step: 4, label: 'Received', style: PRF_STATUS_STYLES.approved }
  if (row.waiting_for_delivery) return { step: 2, label: 'Awaiting delivery', style: PRF_STATUS_STYLES.pending_ehs }
  if (row.status === 'completed') {
    return row.fully_received
      ? { step: 4, label: 'Received', style: PRF_STATUS_STYLES.approved }
      : { step: 1, label: 'Ordering', style: PRF_STATUS_STYLES.completed }
  }
  return {
    step: row.status === 'approved' ? 1 : row.status.startsWith('pending') ? 0 : null,
    label: PRF_STATUS_LABELS[row.status] || row.status,
    style: PRF_STATUS_STYLES[row.status] || PRF_STATUS_STYLES.draft,
  }
}

function Steps({ step }) {
  return (
    <ol className="hidden flex-1 items-center gap-2 lg:flex" aria-label={`Step ${Math.min(step + 1, STEPS.length)} of ${STEPS.length}`}>
      {STEPS.map((name, index) => {
        const done = index < step
        const current = index === step
        return (
          <li key={name} className="flex flex-1 items-center gap-2 last:flex-none">
            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${
              done ? 'bg-green-600 text-white' : current ? 'bg-primary text-white ring-4 ring-primary/10' : 'bg-neutral-100 text-neutral-500'}`}>
              {done ? <Check className="h-3 w-3" /> : index + 1}
            </span>
            <span className={`text-[11px] font-semibold ${done || current ? 'text-secondary-700' : 'text-neutral-500'}`}>{name}</span>
            {index < STEPS.length - 1 && <span className={`h-px flex-1 ${done ? 'bg-green-500' : 'bg-neutral-200'}`} />}
          </li>
        )
      })}
    </ol>
  )
}

export default function RequesterPurchaseRequests({ userId }) {
  const [rows, setRows] = useState([])
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const response = await getPrfs({ requester_dashboard: 1 })
        if (active) { setRows(response.data ?? []); setError(false) }
      } catch {
        if (active) setError(true)
      }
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
  }, [userId])

  // Requests still moving; when none are, the latest ones as a reference.
  const open = rows.filter(row => !FINISHED.includes(row.status) && stageOf(row).step !== STEPS.length)
  const shown = (open.length ? open : rows).slice(0, MAX_ROWS)
  const deliveries = rows.flatMap(row => row.pending_deliveries.map(batch => ({ ...batch, row })))

  if (!rows.length && !error) return null
  return (
    <section className="overflow-hidden rounded-2xl border border-neutral-100 bg-white shadow-sm" aria-label="My purchase requests">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary"><ShoppingCart className="h-5 w-5" /></span>
          <div>
            <h2 className="text-sm font-bold text-secondary-700">My Purchase Requests</h2>
            <p className="text-[11px] text-neutral-500">{open.length ? `${open.length} in progress` : 'Nothing in progress'}</p>
          </div>
        </div>
        <Link to="/purchase-requests" className="flex items-center gap-1 text-xs font-bold text-primary hover:underline">View all <ArrowRight className="h-3.5 w-3.5" /></Link>
      </div>

      {error && (
        <p role="alert" className="flex items-center gap-2 border-b border-red-100 bg-red-50 px-5 py-3 text-xs font-semibold text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> Couldn't refresh purchase requests.
        </p>
      )}

      {deliveries.map(({ row, po_id, batch_id }) => (
        <div key={batch_id} className="flex flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50/70 px-5 py-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700"><PackageCheck className="h-5 w-5" /></span>
          <p className="min-w-[200px] flex-1 text-xs text-amber-900">
            <strong className="block text-[13px]">Your delivery has arrived</strong>
            {cleanPrfNumber(row.prf_number) || `PRF #${row.id}`} · Collect your items and confirm what you accept.
          </p>
          <Link to={`/purchase-order/${po_id}`}
            className="flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-bold text-white transition hover:bg-primary/90">
            Review delivery <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ))}

      <ul className="divide-y divide-neutral-100/80">
        {shown.map(row => {
          const stage = stageOf(row)
          return (
            <li key={row.id}>
              <Link to={`/purchase-request/${row.id}`} className="group flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-primary/[0.035]">
                <span className="min-w-0 flex-1 lg:w-52 lg:flex-none">
                  <span className="block font-mono text-[12.5px] font-bold text-secondary-700">{cleanPrfNumber(row.prf_number) || `PRF #${row.id}`}</span>
                  <span className="block text-[11px] text-neutral-500">{fmt(row.created_at)} · {row.items_count} item{row.items_count === 1 ? '' : 's'}</span>
                </span>
                {stage.step === null ? <span className="hidden flex-1 lg:block" /> : <Steps step={stage.step} />}
                <span className="flex justify-end lg:w-52">
                  <span className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold ${stage.style}`}>{stage.label}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300 transition group-hover:text-primary" />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
