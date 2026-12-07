import { useEffect, useState } from 'react'
import { BellOff, BellRing, Loader2, MonitorSmartphone } from 'lucide-react'
import {
  disablePushNotifications, enablePushNotifications, pushSubscriptionActive, pushSupported,
} from '../../services/pushService'

/**
 * "Desktop notifications" switch at the top of the notifications panel.
 * Pop-ups only work on HTTPS (or when the browser is told to trust the
 * server address); otherwise it explains why the switch is unavailable.
 */
export default function DesktopNotificationsToggle() {
  const supported = pushSupported() && window.isSecureContext
  const [state, setState] = useState(supported ? 'checking' : 'unsupported')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!supported) return
    let alive = true
    ;(async () => {
      if (Notification.permission === 'denied') { if (alive) setState('blocked'); return }
      const active = await pushSubscriptionActive()
      if (!alive) return
      setState(active ? 'on' : 'off')
      // Already allowed on this device: quietly refresh the subscription so
      // the server always holds a working endpoint for this user.
      if (active) enablePushNotifications().catch(() => {})
    })()
    return () => { alive = false }
  }, [supported])

  const turnOn = async () => {
    setState('busy'); setError('')
    try {
      await enablePushNotifications()
      setState('on')
    } catch (e) {
      setState(Notification.permission === 'denied' ? 'blocked' : 'off')
      setError(e?.response?.data?.message || e?.message || 'Could not turn on desktop notifications.')
    }
  }

  const turnOff = async () => {
    setState('busy'); setError('')
    try { await disablePushNotifications() } finally { setState('off') }
  }

  const box = 'mx-3 mt-2 flex items-start gap-2 rounded-md border px-3 py-2 text-xs'
  if (state === 'unsupported') {
    return <div className={`${box} border-neutral-200 bg-neutral-50 text-neutral-500`}>
      <MonitorSmartphone className="mt-0.5 h-4 w-4 shrink-0" />
      <span>Desktop notifications are not available on this connection. Ask the admin to allow this site address in the browser.</span>
    </div>
  }
  if (state === 'blocked') {
    return <div className={`${box} border-amber-200 bg-amber-50 text-amber-800`}>
      <BellOff className="mt-0.5 h-4 w-4 shrink-0" />
      <span>Desktop notifications are blocked. Click the lock icon next to the address bar and allow Notifications, then reload.</span>
    </div>
  }
  const on = state === 'on'
  const busy = state === 'busy' || state === 'checking'
  return <div className={`${box} ${on ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-sky-200 bg-sky-50 text-sky-900'}`}>
    {on ? <BellRing className="mt-0.5 h-4 w-4 shrink-0" /> : <MonitorSmartphone className="mt-0.5 h-4 w-4 shrink-0" />}
    <div className="flex-1">
      <p className="font-semibold">{on ? 'Desktop notifications are on' : 'Get desktop notifications'}</p>
      <p className="opacity-80">{on ? 'New requests pop up on this computer even when the tab is in the background.' : 'Pop-ups on this computer for new requests, tasks and meetings.'}</p>
      {error && <p className="mt-1 text-red-600">{error}</p>}
    </div>
    <button
      type="button"
      disabled={busy}
      onClick={on ? turnOff : turnOn}
      className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 font-bold disabled:opacity-60 ${on ? 'border border-emerald-300 bg-white text-emerald-700' : 'bg-primary text-white'}`}
    >
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {on ? 'Turn off' : 'Turn on'}
    </button>
  </div>
}
