import { useState } from 'react'
import { Link } from 'react-router-dom'
import { decidePoDelivery, recordPoDelivery } from '../../services/poService'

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
  return <section className="space-y-4 rounded-lg border bg-white p-4">
    <h2 className="font-bold">Deliveries</h2>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {canReceive && <form className="space-y-2" onSubmit={e => run(e, async () => {
      await recordPoDelivery(po.id, items.filter(item => Number(quantities[item.id]) > 0)
        .map(item => ({ id: item.id, qty: Number(quantities[item.id]) })))
      setQuantities({})
    })}>
      {items.map(item => {
        const pending = batches.filter(batch => batch.status === 'pending').flatMap(batch => batch.items)
          .filter(line => Number(line.id) === item.id).reduce((sum, line) => sum + Number(line.qty), 0)
        const remaining = Math.max(0, Math.round((Number(item.qty) - Number(item.received_qty ?? 0) - pending) * 1000) / 1000)
        return <label key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm">
          <span>{item.item_description} · {remaining} In Transit</span>
          <input className="w-28 rounded border px-2 py-1" aria-label={item.item_description + ' received quantity'}
            type="number" min="0" step="0.001" max={remaining} disabled={busy || !remaining} placeholder="Qty received"
            value={quantities[item.id] ?? ''} onChange={e => setQuantities({ ...quantities, [item.id]: e.target.value })} />
        </label>
      })}
      <button className="rounded bg-primary px-3 py-2 text-sm text-white disabled:opacity-50" disabled={busy || !Object.values(quantities).some(q => Number(q) > 0)}>Record delivery</button>
    </form>}
    {batches.map((batch, index) => <form key={batch.id} className="space-y-2 border-t pt-3" onSubmit={e => run(e, () =>
      decidePoDelivery(po.id, batch.id, batch.items.filter(line => decisions[batch.id + ':' + line.id] === 'accepted').map(line => line.id))
    )}>
      <h3 className="text-sm font-semibold">Delivery {index + 1} · {batch.status === 'pending' ? 'Awaiting requester' : 'Reviewed'}</h3>
      {batch.items.map(line => {
        const key = batch.id + ':' + line.id
        const description = items.find(item => item.id === Number(line.id))?.item_description ?? line.description ?? String(line.id)
        return <label key={key} className="flex items-center justify-between gap-3 text-sm">
          <span>{description} · {line.qty}</span>
          {canReview && batch.status === 'pending'
            ? <select required disabled={busy} className="rounded border px-2 py-1" value={decisions[key] ?? ''}
                onChange={e => setDecisions({ ...decisions, [key]: e.target.value })}>
                <option value="">Select decision</option><option value="accepted">Accepted</option><option value="rejected">Rejected</option>
              </select>
            : <span>{line.decision === 'rejected' ? 'Rejected · replacement needed' : line.decision}</span>}
        </label>
      })}
      {canReview && batch.status === 'pending' && <button disabled={busy} className="rounded bg-primary px-3 py-2 text-sm text-white">Confirm decisions</button>}
      {batch.igi_id && !po.receipt_only && <Link className="text-sm font-semibold text-primary" to={`/goods-inspection/${batch.igi_id}`}>Open IGI</Link>}
    </form>)}
  </section>
}
