// PRF (Purchase Request Form) — service module.
// Mirrors the auth + transport pattern from leaveService.js.

import { API_BASE_URL as BASE_URL } from '../config/api'

async function request(path, options = {}) {
  const token = localStorage.getItem('srs_token')
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
    ...options,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: res.statusText }))
    if (err.errors) throw new Error(Object.values(err.errors).flat()[0])
    throw new Error(err.message ?? 'Request failed')
  }
  return res.json()
}

// ── PRF endpoints ────────────────────────────────────────────────────────────
export const getPrfs = (params = {}) => {
  const qs = new URLSearchParams(
    Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined)),
  ).toString()
  return request(`/procurement/prfs${qs ? '?' + qs : ''}`)
}

export const getPrf       = (id)            => request(`/procurement/prfs/${id}`)
export const mergePrfs = (ids, primary_id) => request('/procurement/prfs/merge', { method: 'POST', body: JSON.stringify({ ids, primary_id }) })
export const createPrf    = (data)          => request('/procurement/prfs',                 { method: 'POST', body: JSON.stringify(data) })
export const updatePrf    = (id, data)      => request(`/procurement/prfs/${id}`,            { method: 'PUT', body: JSON.stringify(data) })
export const updatePrfEhsRequirements = (id, items) =>
  request(`/procurement/prfs/${id}/ehs-requirements`, { method: 'PATCH', body: JSON.stringify({ items }) })
export const cancelPrf    = (id)            => request(`/procurement/prfs/${id}/cancel`,     { method: 'POST' })
export const deletePrf    = (id)            => request(`/procurement/prfs/${id}`,             { method: 'DELETE' })
export const completePrf  = (id)            => request(`/procurement/prfs/${id}/complete`,   { method: 'POST' })
export const closePrf     = (id)            => request(`/procurement/prfs/${id}/close`,      { method: 'POST' })
export const setPrfIgiConfirmation = (id, confirmed) =>
  request(`/procurement/prfs/${id}/igi-confirmation`, { method: 'POST', body: JSON.stringify({ confirmed }) })
export const reopenPrf    = (id)            => request(`/procurement/prfs/${id}/reopen`,     { method: 'POST' })

// Roles that mark an approved PRF as Completed (PO approved) and then Closed (goods in the store)
export const PRF_COMPLETE_ROLES = ['admin', 'depot_manager', 'procurement']
export const approvePrf   = (id, comment)   => request(`/procurement/prfs/${id}/approve`,    { method: 'POST', body: JSON.stringify({ comment }) })
export const rejectPrf    = (id, comment)   => request(`/procurement/prfs/${id}/reject`,     { method: 'POST', body: JSON.stringify({ comment }) })
// Not now: the approver suggests a later date, the requester submits it again then
export const reschedulePrf = (id, date, comment) => request(`/procurement/prfs/${id}/reschedule`, { method: 'POST', body: JSON.stringify({ date, comment }) })

// Procurement-only — manually set PRF number before printing
export const updatePrfNumber = (id, prf_number) =>
  request(`/procurement/prfs/${id}/tracking-no`, { method: 'PUT', body: JSON.stringify({ prf_number }) })

// ── Display helpers (constants kept here so all PRF UIs share them) ─────────
export const PRF_STATUS_LABELS = {
  draft:                'Draft',
  pending_material:     'Pending Material Controller',
  pending_procurement:  'Pending Procurement',
  pending_ehs:          'Pending EHS Manager',
  pending_depot:        'Pending Depot Manager',
  approved:             'Approved',
  completed:            'Completed',
  closed:               'Closed',
  rescheduled:          'Rescheduled',
  rejected:             'Rejected',
  cancelled:            'Cancelled',
}

export const PRF_STATUS_STYLES = {
  draft:                'bg-neutral-100 text-neutral-600 border-neutral-200',
  pending_material:     'bg-indigo-50   text-indigo-700 border-indigo-200',
  pending_procurement:  'bg-amber-50    text-amber-700   border-amber-200',
  pending_ehs:          'bg-blue-50     text-blue-700    border-blue-200',
  pending_depot:        'bg-purple-50   text-purple-700  border-purple-200',
  approved:             'bg-green-50    text-green-700   border-green-200',
  completed:            'bg-teal-50     text-teal-800    border-teal-300',
  closed:               'bg-slate-100   text-slate-700   border-slate-300',
  rescheduled:          'bg-amber-50    text-amber-800   border-amber-300',
  rejected:             'bg-red-50      text-red-700     border-red-200',
  cancelled:            'bg-neutral-100 text-neutral-500 border-neutral-300',
}

// Strip the internal -VOID suffix before displaying a PRF number
export const cleanPrfNumber = (num) => (num ?? '').replace(/-VOID$/, '')

// 8 default categories — matches the official PRF.pdf layout exactly (2 columns × 4 rows)
export const MATERIAL_CATEGORIES = [
  'Components and Parts',
  'Safety Equipment',
  'Consumables',
  'Office Supply / Furniture',
  'Tools and Equipment',
  'IT Equipment',
  'Electronics',
  'Others',
]

// Map a current PRF status to the role allowed to act on it
export const STATUS_TO_ROLE = {
  pending_material:    'material_controller',
  pending_procurement: 'procurement',
  pending_ehs:         'ehs_manager',
  pending_depot:       'depot_manager',
}

// The Depot Manager can approve before the earlier stages; they then count as approved.
export function canApproveEarly(user, status) {
  return user?.role === 'depot_manager' && !!STATUS_TO_ROLE[status] && status !== 'pending_depot'
    && Array.isArray(user.permissions) && user.permissions.includes('prf.approve_depot')
}

// Whether the given user can approve/reject the current stage
export function canActOnStage(user, status) {
  if (!user || !STATUS_TO_ROLE[status]) return false
  if (user.role === 'admin') return true
  const permission = {
    pending_material: 'prf.approve_material',
    pending_procurement: 'prf.approve_procurement',
    pending_ehs: 'prf.approve_ehs',
    pending_depot: 'prf.approve_depot',
  }[status]
  return Array.isArray(user.permissions) && user.permissions.includes(permission)
}
