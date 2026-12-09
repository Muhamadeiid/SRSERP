// Shared look for the PRF list pages (Master List, My Purchase Requests).

// "3 days ago" style age, shown under a date.
export function ageLabel(d) {
  if (!d) return ''
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86400000)
  if (!Number.isFinite(days) || days < 0) return ''
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 30) return `${days} days ago`
  const months = Math.floor(days / 30)
  return months === 1 ? '1 month ago' : `${months} months ago`
}

export const initials = (name = '') =>
  name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?'

// Status dot colours, matching PRF_STATUS_STYLES.
export const STATUS_DOT = {
  pending_material: 'bg-indigo-500', pending_procurement: 'bg-amber-500', pending_ehs: 'bg-blue-500',
  pending_depot: 'bg-purple-500', approved: 'bg-green-500', completed: 'bg-teal-600', closed: 'bg-slate-500',
  rescheduled: 'bg-amber-600', rejected: 'bg-red-500', cancelled: 'bg-neutral-400', draft: 'bg-neutral-400',
}

export const isPending = p => String(p.status || '').startsWith('pending')
