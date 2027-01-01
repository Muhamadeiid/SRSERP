import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PackageCheck } from 'lucide-react'
import { getPrfs, PRF_STATUS_LABELS } from '../../services/prfService'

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

  if (!rows.length && !error) return null
  return (
    <section className="space-y-3 rounded-lg border bg-white p-4">
      <h2 className="font-bold">My Purchase Requests</h2>
      {error && <p role="alert" className="text-sm text-red-700">Couldn't refresh purchase requests.</p>}
      {rows.flatMap(row => row.pending_deliveries.map(batch => (
        <Link key={batch.batch_id} to={`/purchase-order/${batch.po_id}`}
          className="flex items-center gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <PackageCheck className="h-5 w-5 shrink-0" />
          <span><strong>Delivery arrived · Action required</strong><br />
            {row.prf_number || `PRF #${row.id}`} · Collect your items and confirm what you accept.</span>
        </Link>
      )))}
      {rows.slice(0, 6).map(row => (
        <Link key={row.id} to={`/purchase-request/${row.id}`} className="flex flex-wrap justify-between gap-2 border-t pt-2 text-sm">
          <span className="font-semibold">{row.prf_number || `PRF #${row.id}`}</span>
          <span>{PRF_STATUS_LABELS[row.status] || row.status}{row.waiting_for_delivery && !row.pending_deliveries.length && ' · Awaiting delivery'}</span>
        </Link>
      ))}
    </section>
  )
}
