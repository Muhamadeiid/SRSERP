import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, Check, CheckCheck, ClipboardCheck, Loader2, PackageCheck, Truck, X } from 'lucide-react'
import { decidePoDelivery, recordPoDelivery } from '../../services/poService'

const round = n => Math.round(Number(n) * 1000) / 1000
const sum = lines => lines.reduce((total, line) => total + Number(line.qty), 0)
const fmtWhen = d => d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''

const BADGES = {
  pending:  'border-amber-200 bg-amber-50 text-amber-800',
  accepted: 'border-green-200 bg-green-50 text-green-700',
  partial:  'border-blue-200 bg-blue-50 text-blue-700',
  rejected: 'border-red-200 bg-red-50 text-red-700',
}
const Badge = ({ tone, children }) => (
  <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold ${BADGES[tone]}`}>{children}</span>
)

function batchBadge(batch, canReview) {
  if (batch.status === 'pending') return ['pending', canReview ? 'Waiting for your confirmation' : 'Waiting for the requester']
  const accepted = batch.items.filter(line => line.decision !== 'rejected').length
  if (accepted === batch.items.length) return ['accepted', 'Accepted']
  return accepted ? ['partial', 'Partly accepted'] : ['rejected', 'Rejected']
}

export default function PoDeliveries({ po, canRecord, requester, onRefresh }) {
  const [quantities, setQuantities] = useState({})
  const [decisions, setDecisions] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const batches = po.delivery_batches ?? []
  const items = po.items ?? []
  const canReceive = canRecord && po.approval_status === 'approved' && po.dispatched_at && ['issued', 'received'].includes(po.status)
  const canReview = requester && (po.receipt_only || po.approval_status === 'approved') && ['issued', 'received'].includes(po.status)
  const run = async (e, operation) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try { await operation(); await onRefresh() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  if (!canReceive && !batches.length) return null

  const pendingLines = batches.filter(batch => batch.status === 'pending').flatMap(batch => batch.items)
  const progress = items.map(item => {
    const ordered = Number(item.qty)
    const received = Number(item.received_qty ?? 0)
    const arrived = sum(pendingLines.filter(line => Number(line.id) === item.id))
    return { item, ordered, received, arrived, remaining: Math.max(0, round(ordered - received - arrived)) }
  })
  // What needs an answer first, then the newest delivery.
  const ordered = batches.map((batch, index) => ({ batch, number: index + 1 }))
    .sort((a, b) => (b.batch.status === 'pending') - (a.batch.status === 'pending') || b.number - a.number)
  const submitDelivery = e => run(e, async () => {
    await recordPoDelivery(po.id, items.filter(item => Number(quantities[item.id]) > 0)
      .map(item => ({ id: item.id, qty: Number(quantities[item.id]) })))
    setQuantities({})
  })

  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />{error}
        </p>
      )}

      {/* Ordered against received, item by item */}
      <form onSubmit={submitDelivery} className="overflow-hidden rounded-2xl border border-neutral-100 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 bg-neutral-50/50 px-5 py-3">
          <p className="flex items-center gap-2 text-xs font-bold text-secondary-700"><Truck className="h-4 w-4 text-primary" /> Delivery progress</p>
          <p className="text-[11px] text-neutral-500">
            <span className="font-bold tabular-nums text-secondary-700">{progress.filter(row => row.received >= row.ordered).length} of {items.length}</span> items fully received
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-xs">
            <thead>
              <tr className="border-b border-neutral-100 bg-neutral-50/70 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                <th className="px-5 py-3 text-left">Item</th>
                <th className="px-4 py-3 text-right">Ordered</th>
                <th className="px-4 py-3 text-right">Received</th>
                <th className="px-4 py-3 text-right">To confirm</th>
                <th className="px-4 py-3 text-right">Still to come</th>
                <th className="w-52 px-5 py-3 text-left">Progress</th>
                {canReceive && <th className="px-5 py-3 text-right">Arrived now</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100/80">
              {progress.map(({ item, ordered, received, arrived, remaining }) => {
                const percent = n => ordered > 0 ? Math.min(100, (n / ordered) * 100) : 0
                return (
                  <tr key={item.id} className="transition-colors hover:bg-primary/[0.035]">
                    <td className="px-5 py-3 font-semibold text-secondary-700">{item.item_description}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-neutral-600">{round(ordered)} <span className="text-neutral-400">{item.unit}</span></td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-green-700">{round(received)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${arrived ? 'font-bold text-amber-700' : 'text-neutral-300'}`}>{round(arrived)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${remaining ? 'font-bold text-secondary-700' : 'text-neutral-300'}`}>{remaining}</td>
                    <td className="px-5 py-3">
                      <span className="flex items-center gap-2">
                        <span className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-100">
                          <span className="bg-green-500" style={{ width: `${percent(received)}%` }} />
                          <span className="bg-amber-400" style={{ width: `${percent(arrived)}%` }} />
                        </span>
                        <span className="w-9 text-right text-[10px] font-bold tabular-nums text-neutral-500">{Math.round(percent(received))}%</span>
                      </span>
                    </td>
                    {canReceive && (
                      <td className="px-5 py-2 text-right">
                        <input type="number" min="0" step="0.001" max={remaining} disabled={busy || !remaining} placeholder="0"
                          aria-label={item.item_description + ' received quantity'}
                          value={quantities[item.id] ?? ''} onChange={e => setQuantities({ ...quantities, [item.id]: e.target.value })}
                          className="h-9 w-24 rounded-lg border border-neutral-200 px-2 text-right tabular-nums outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:bg-neutral-50 disabled:text-neutral-300" />
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {canReceive && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 px-5 py-3">
            <p className="text-[11px] text-neutral-500">Enter what arrived; the requester is asked to confirm it.</p>
            <button disabled={busy || !Object.values(quantities).some(q => Number(q) > 0)}
              className="flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-bold text-white transition hover:bg-primary/90 disabled:opacity-50">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PackageCheck className="h-3.5 w-3.5" />} Record delivery
            </button>
          </div>
        )}
      </form>

      {ordered.map(({ batch, number }) => {
        const review = canReview && batch.status === 'pending'
        const [tone, label] = batchBadge(batch, canReview)
        const keyOf = line => batch.id + ':' + line.id
        const decided = batch.items.filter(line => decisions[keyOf(line)]).length
        const decideAll = value => setDecisions({ ...decisions, ...Object.fromEntries(batch.items.map(line => [keyOf(line), value])) })
        return (
          <form key={batch.id} onSubmit={e => run(e, () =>
            decidePoDelivery(po.id, batch.id, batch.items.filter(line => decisions[keyOf(line)] === 'accepted').map(line => line.id))
          )} className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${review ? 'border-amber-300' : 'border-neutral-100'}`}>
            <div className={`flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3 ${review ? 'border-amber-200 bg-amber-50/60' : 'border-neutral-100 bg-neutral-50/50'}`}>
              <div className="flex items-center gap-3">
                <span className={`grid h-9 w-9 place-items-center rounded-xl ${review ? 'bg-amber-100 text-amber-700' : 'bg-primary/10 text-primary'}`}><PackageCheck className="h-4 w-4" /></span>
                <div>
                  <h2 className="text-xs font-bold text-secondary-700">Delivery {number}</h2>
                  <p className="text-[10px] text-neutral-500">
                    {batch.created_at && `Arrived ${fmtWhen(batch.created_at)}`}{batch.reviewed_at && ` · Confirmed ${fmtWhen(batch.reviewed_at)}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {batch.igi_id && !po.receipt_only && (
                  <Link to={`/goods-inspection/${batch.igi_id}`}
                    className="flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-[11px] font-bold text-secondary-700 transition hover:border-primary hover:text-primary">
                    <ClipboardCheck className="h-3.5 w-3.5" /> Open IGI
                  </Link>
                )}
                <Badge tone={tone}>{label}</Badge>
              </div>
            </div>
            <ul className="divide-y divide-neutral-100/80">
              {batch.items.map(line => {
                const item = items.find(row => row.id === Number(line.id))
                const description = item?.item_description ?? line.description ?? String(line.id)
                return (
                  <li key={line.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div>
                      <p className="text-xs font-semibold text-secondary-700">{description}</p>
                      <p className="mt-0.5 text-[11px] text-neutral-500">Quantity arrived: <span className="font-bold tabular-nums text-secondary-700">{round(line.qty)}</span> {item?.unit}</p>
                    </div>
                    {review ? (
                      <div role="radiogroup" aria-label={`Decision for ${description}`} className="flex gap-1 rounded-xl bg-neutral-100/80 p-1">
                        {[['accepted', 'Accept', Check, 'bg-green-600'], ['rejected', 'Reject', X, 'bg-red-600']].map(([value, text, Icon, on]) => {
                          const checked = decisions[keyOf(line)] === value
                          return (
                            <label key={value} className={`flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-4 text-xs font-bold transition focus-within:ring-2 focus-within:ring-primary/40 ${checked ? `${on} text-white shadow-sm` : 'text-neutral-500 hover:bg-white hover:text-secondary-700'}`}>
                              <input type="radio" required className="sr-only" name={keyOf(line)} value={value} disabled={busy} checked={checked}
                                onChange={() => setDecisions({ ...decisions, [keyOf(line)]: value })} />
                              <Icon className="h-3.5 w-3.5" /> {text}
                            </label>
                          )
                        })}
                      </div>
                    ) : batch.status !== 'pending' && (
                      line.decision === 'rejected'
                        ? <Badge tone="rejected"><X className="h-3 w-3" /> Rejected · replacement needed</Badge>
                        : <Badge tone="accepted"><Check className="h-3 w-3" /> Accepted</Badge>
                    )}
                  </li>
                )
              })}
            </ul>
            {review && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 bg-neutral-50/50 px-5 py-3">
                <p className="text-[11px] text-neutral-500"><span className="font-bold tabular-nums text-secondary-700">{decided} of {batch.items.length}</span> decided · rejected items stay due from the vendor</p>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={busy} onClick={() => decideAll('accepted')}
                    className="flex h-9 items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-bold text-secondary-700 transition hover:border-green-500 hover:text-green-700 disabled:opacity-50">
                    <CheckCheck className="h-3.5 w-3.5" /> Accept all
                  </button>
                  <button disabled={busy || decided < batch.items.length}
                    className="flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-bold text-white transition hover:bg-primary/90 disabled:opacity-50">
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Confirm decisions
                  </button>
                </div>
              </div>
            )}
          </form>
        )
      })}
    </div>
  )
}
