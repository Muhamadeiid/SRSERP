import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import {
  Boxes, Check, CheckCircle2, CircleDot, Package, ChevronLeft, ChevronRight, CircleDashed, ClipboardCheck, Download, Settings2,
  FileOutput, Inbox, Loader2, Plus, RotateCcw, Search, Send, Trash2, X, XCircle, Copy, Layers, Lock,
} from 'lucide-react'
import {
  actOnReleaseNote, actOnReleaseNoteBatch, addReleaseNoteBatch, closeReleaseNoteVisit, addReleaseNoteReceiver, createReleaseNote, deleteReleaseNote, deleteReleaseNoteReceiver, getInventorySpecialist,
  getReleaseNote, getReleaseNoteReceivers, getReleaseNotes, updateReleaseNote,
} from '../services/releaseNoteService'
import { searchEmployees } from '../services/employeeService'
import { errorText } from '../utils/errorText'
import ItemNamePicker from '../components/releaseNotes/ItemNamePicker'
import ItemsCatalog from '../components/releaseNotes/ItemsCatalog'

const UNITS = ['PCS', 'EA', 'Set', 'Meter', 'Liter', 'KG', 'Box', 'Roll', 'Pair', 'Drum']
const CHECK_TYPES = ['A', 'B', 'G']
const TRAINSETS = Array.from({ length: 20 }, (_, index) => `TS ${String(index + 1).padStart(2, '0')}`)
/** The unit list plus whatever unit the items list gave this row (e.g. Ltr). */
const unitOptions = unit => (unit && !UNITS.includes(unit) ? [...UNITS, unit] : UNITS)

const inputClass = 'w-full rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/10'
const gridInput = 'w-full min-w-0 rounded border border-transparent bg-transparent px-2 py-1.5 text-sm outline-none hover:border-neutral-200 focus:border-primary focus:bg-white'
const labelClass = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-neutral-500'
const day = value => (value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB') : '—')

const statusLabel = {
  pending: 'Waiting approval',
  ready_for_approval: 'Waiting approval',
  approved: 'Approved',
  released: 'Released',
  rejected: 'Rejected',
  closed: 'Closed',
}
const statusStyle = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  ready_for_approval: 'bg-amber-50 text-amber-700 border-amber-200',
  approved: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  released: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected: 'bg-red-50 text-red-700 border-red-200',
  closed: 'bg-neutral-100 text-neutral-600 border-neutral-200',
}

const stamp = value => (value
  ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : null)

/** Human labels for the fields stored in an activity's details.field. */
const FIELD_LABEL = {
  item_name: 'Item name', unit: 'Unit', qty_requested: 'Qty requested', code: 'Code',
  qty_released: 'Qty released', qty_returned: 'Qty returned', actual_qty: 'Actual Qty',
  check_type: 'Check type', receiver_name: 'Receiver', receiver_title: 'Receiver title',
  date: 'Date', trainset_asset_name: 'Trainset / Asset', work_order: 'Work order',
  type: 'Department', plan_status: 'Status', over_plan_reason: 'Over-plan reason',
  store_remark: 'Store note', serial_no: 'SN', rotable_release: 'Return / final release',
}

/** Additions move only while the note itself is approved and still open. */
const additionsOpen = note => ['approved', 'released'].includes(note.status) && Boolean(note.approved_at)
const hasAddition = (note, status) => additionsOpen(note) && (note.batches || []).some(batch => batch.status === status)
/** Lines that count on the note: everything except rejected additions. */
const activeItems = note => {
  const rejected = new Set((note.batches || []).filter(batch => batch.status === 'rejected').map(batch => batch.id))
  return (note.items || []).filter(item => !rejected.has(item.release_note_batch_id))
}

const val = v => (v === null || v === undefined || v === '' ? '—' : String(v))

/** One line describing what happened, given an activity row from the API. */
function describeActivity(activity) {
  const details = activity.details || {}
  switch (activity.kind) {
    case 'created':       return 'raised this request'
    case 'marked_ready':  return 'marked the note ready for approval'
    case 'approved':      return 'approved and signed the note'
    case 'released':      return 'issued the parts — released'
    case 'rejected':      return `rejected the request${details.remark ? `: ${details.remark}` : ''}`
    case 'reopened':      return 'reopened the note'
    case 'closed':        return 'closed the note'
    case 'batch_submitted': return `submitted addition ${details.batch_no} (${details.items} item${details.items === 1 ? '' : 's'})`
    case 'batch_approved': return `approved addition ${details.batch_no}`
    case 'batch_rejected': return `rejected addition ${details.batch_no}${details.remark ? `: ${details.remark}` : ''}`
    case 'batch_released': return `issued addition ${details.batch_no}`
    case 'item_added':    return `added item #${activity.item_no}`
    case 'item_removed':  return `removed item #${activity.item_no}`
    case 'edited': {
      const label = FIELD_LABEL[details.field] || details.field
      const scope = activity.item_no ? ` on item #${activity.item_no}` : ''
      return `changed ${label}${scope}: ${val(details.before)} → ${val(details.after)}`
    }
    default: return activity.kind
  }
}

/**
 * The engineer's tracking view — where the request has got to, and every
 * touch on the note so far: who edited what and when.
 */
function RequestTracker({ note }) {
  const activities = note.activities || []
  const findAt = kind => stamp(activities.find(a => a.kind === kind)?.created_at)

  const rejected = note.status === 'rejected'
  const issued = ['released', 'closed'].includes(note.status)
  const batchById = new Map((note.batches || []).map(batch => [batch.id, batch]))

  const steps = [
    { label: 'Request submitted and signed by you', at: stamp(note.created_at), done: true },
    rejected
      ? { label: 'Rejected', at: stamp(note.decided_at) || findAt('rejected'), done: true, failed: true }
      : {
        label: `Approved by the Material Controller${note.inventory_specialist_name ? ` — ${note.inventory_specialist_name}` : ''}`,
        at: stamp(note.approved_at),
        done: Boolean(note.approved_at),
        current: !note.approved_at,
        waiting: issued ? 'Parts already issued — the approval follows' : 'Waiting on the Material Controller',
      },
    ...(rejected ? [] : [{
      label: 'Parts issued by the store — released',
      at: stamp(note.released_at) || findAt('released'),
      done: issued,
      current: note.status === 'approved',
      waiting: 'Approved — the store can issue the parts',
    }]),
  ]

  return <div className="space-y-3">
    <div className="rounded-md border border-neutral-200 p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className={labelClass}>Progress</span>
        <span className={`rounded-full border px-2 py-1 text-xs font-semibold ${statusStyle[note.status]}`}>{statusLabel[note.status]}</span>
      </div>
      <ol className="space-y-3">
        {steps.map(step => <li key={step.label} className="flex gap-3">
          <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
            step.failed && step.done ? 'bg-red-500'
              : step.done ? 'bg-emerald-500'
                : step.current ? 'bg-amber-400' : 'bg-neutral-200'}`} />
          <div className="min-w-0">
            <p className={`text-sm ${step.done || step.current ? 'font-semibold text-secondary' : 'text-neutral-400'}`}>{step.label}</p>
            {step.at && <p className="text-xs text-neutral-500">{step.at}</p>}
            {step.current && !step.at && <p className="text-xs text-neutral-500">{step.waiting}</p>}
          </div>
        </li>)}
      </ol>
      {note.store_remark && <p className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
        <strong className="text-secondary">Store note:</strong> {note.store_remark}
      </p>}
    </div>

    {activities.length > 0 && <ActivityLog activities={activities} />}
    <div className="overflow-x-auto rounded-md border border-neutral-200">
      <table className="w-full min-w-[440px] text-sm">
        <thead className="bg-neutral-50 text-xs text-neutral-500"><tr>
          <th className="px-3 py-2 text-left">Item</th><th className="px-3 py-2 text-right">Requested</th><th className="px-3 py-2 text-right">Issued</th>
        </tr></thead>
        <tbody>{(note.items || []).map(item => {
          const batch = batchById.get(item.release_note_batch_id)
          const itemIssued = batch ? batch.status === 'released' : issued
          return <tr key={item.id} className="border-t border-neutral-100">
            <td className="px-3 py-2">
              <span className={batch?.status === 'rejected' ? 'text-neutral-400 line-through' : ''}>{item.item_name}</span>
              {batch && <span className={`ml-2 inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusStyle[batch.status]}`}>Addition {batch.batch_no} · {statusLabel[batch.status]}</span>}
            </td>
            <td className="px-3 py-2 text-right">{val(item.qty_requested)} {item.unit || ''}</td>
            <td className="px-3 py-2 text-right">{itemIssued ? `${val(item.qty_released)} ${item.unit || ''}` : 'Not issued'}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
  </div>
}

/**
 * Every change made to the note, with who did it and when. Consecutive
 * entries by the same person within the same second — the natural payload
 * of one save — collapse into a single block so the log stays readable
 * once there are dozens of edits.
 */
function groupActivities(activities) {
  const groups = []
  for (const activity of activities) {
    // Same user + same minute counts as one edit session.
    const bucket = `${activity.user_id}-${String(activity.created_at).slice(0, 16)}`
    const last = groups[groups.length - 1]
    if (last && last.bucket === bucket) {
      last.items.push(activity)
    } else {
      groups.push({
        bucket,
        user:  activity.user,
        at:    activity.created_at,
        items: [activity],
      })
    }
  }
  return groups
}

function ActivityLog({ activities }) {
  const groups = groupActivities(activities)

  return <div className="rounded-md border border-neutral-200 p-4">
    <div className="mb-3 flex items-center justify-between">
      <span className={labelClass}>Change log</span>
      <span className="text-xs text-neutral-400">{activities.length} entr{activities.length === 1 ? 'y' : 'ies'}</span>
    </div>
    <ol className="space-y-3">
      {groups.map((group, idx) => <li key={idx} className="flex gap-3 text-sm">
        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-neutral-300" />
        <div className="min-w-0 flex-1">
          <p className="text-secondary">
            <strong>{group.user?.name || 'Someone'}</strong>
            {group.user?.role && <span className="ml-1 text-[10px] uppercase tracking-wide text-neutral-400">({group.user.role.replace('_', ' ')})</span>}
            {group.items.length === 1 && <> {describeActivity(group.items[0])}</>}
          </p>
          {group.items.length > 1 && <ul className="mt-1 space-y-0.5 text-xs text-neutral-600">
            {group.items.map(activity => <li key={activity.id} className="flex gap-1.5">
              <span className="text-neutral-300">·</span>
              <span>{describeActivity(activity)}</span>
            </li>)}
          </ul>}
          <p className="mt-0.5 text-xs text-neutral-500">{stamp(group.at)}</p>
        </div>
      </li>)}
    </ol>
  </div>
}

/** The requester edits their own note until it is approved or the parts are issued. */
const requesterCanEdit = note => note.status === 'pending' && !note.approved_at

/** First two names — how the receiver is written on the note. */
const twoNames = name => String(name || '').trim().split(/\s+/).slice(0, 2).join(' ')

/**
 * ☐ / ☒ tick boxes styled after the paper form. Only one of PM/CM (and
 * Plan/Over plan) can be ticked at a time; clicking a ticked box unticks it.
 */
function TickBox({ checked, label, disabled, onClick }) {
  return <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    aria-pressed={checked}
    className="flex items-center gap-2 text-sm text-secondary hover:text-primary disabled:cursor-default disabled:hover:text-secondary"
  >
    <span className="flex h-4 w-4 items-center justify-center border border-black bg-white text-[11px] leading-none">
      {checked ? '✕' : ''}
    </span>
    {label}
  </button>
}

/** Trainset, work order, department and Plan/Over plan — shared by the requester and the store. */
function JobDetails({ form, set, disabled = false, lead = null, trail = null, rotable = false }) {
  const tick = (group, value, label) => <TickBox
    key={value}
    checked={form[group] === value}
    label={label}
    disabled={disabled}
    onClick={() => set(group, form[group] === value ? '' : value)}
  />

  return <div className="grid gap-4 rounded-md border border-neutral-200 p-4 md:grid-cols-4">
    {lead}
    <label><span className={labelClass}>Trainset / Asset</span>
      {rotable
        ? <input disabled={disabled} className={inputClass} maxLength={255} value={form.trainset_asset_name} onChange={e => set('trainset_asset_name', e.target.value)} />
        : <select disabled={disabled} className={inputClass} value={form.trainset_asset_name} onChange={e => set('trainset_asset_name', e.target.value)}>
          <option value="">Select trainset</option>
          {form.trainset_asset_name && !TRAINSETS.includes(form.trainset_asset_name) && <option value={form.trainset_asset_name}>{form.trainset_asset_name} (previous value)</option>}
          {TRAINSETS.map(trainset => <option key={trainset} value={trainset}>{trainset}</option>)}
        </select>}
    </label>
    <label><span className={labelClass}>Check type</span>
      <select disabled={disabled} className={inputClass} value={form.check_type || ''} onChange={e => set('check_type', e.target.value)}>
        <option value="">Select check type</option>
        {CHECK_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
      </select>
    </label>
    <label><span className={labelClass}>Work order</span><input disabled={disabled} className={inputClass} maxLength={255} value={form.work_order} onChange={e => set('work_order', e.target.value)} /></label>
    {trail}
    <div><span className={labelClass}>Department</span><div className="flex gap-4 pt-1">{tick('type', 'pm', 'PM')}{tick('type', 'cm', 'CM')}{tick('type', 'hm', 'HM')}</div></div>
    {rotable ? <>
      <div><span className={labelClass}>Status</span><div className="flex gap-4 pt-1"><TickBox checked label="Rotatable" disabled onClick={() => {}} /></div></div>
      <div className="md:col-span-2"><span className={labelClass}>Return or final release</span><div className="flex gap-4 pt-1">{tick('rotable_release', 'return', 'Return')}{tick('rotable_release', 'final', 'Final release')}</div></div>
    </> : <>
      <div><span className={labelClass}>Status</span><div className="flex gap-4 pt-1">{tick('plan_status', 'plan', 'Plan')}{tick('plan_status', 'over_plan', 'Over plan')}</div></div>
      <label className="md:col-span-2">
        <span className={labelClass}>Reason if not in plan</span>
        <input className={inputClass} maxLength={500} disabled={disabled || form.plan_status !== 'over_plan'} value={form.over_plan_reason} onChange={e => set('over_plan_reason', e.target.value)} />
      </label>
    </>}
  </div>
}

const jobDetailsOf = note => ({
  trainset_asset_name: note?.trainset_asset_name || '',
  check_type: note?.check_type || '',
  work_order: note?.work_order || '',
  type: note?.type || '',
  plan_status: note?.plan_status || '',
  over_plan_reason: note?.over_plan_reason || '',
  rotable_release: note?.rotable_release || '',
})

/** The two release note forms: parts (F06) and rotable units (F19). */
const KINDS = {
  new: { label: 'New parts', form: 'SRS-INV-P01-F06', title: 'Request parts' },
  rotable: { label: 'Rotable', form: 'SRS-INV-P01-F19', title: 'Request a rotable' },
}
const isRotable = note => note?.kind === 'rotable'

/** First step of "Request parts": which form? */
function KindChooser({ onPick, onClose }) {
  const option = (kind, Icon, text) => <button
    type="button"
    onClick={() => onPick(kind)}
    className="flex w-full items-start gap-4 rounded-lg border border-neutral-200 p-4 text-left transition hover:border-primary hover:bg-primary/5"
  >
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="h-6 w-6" /></span>
    <span>
      <strong className="block text-secondary">{KINDS[kind].label}</strong>
      <span className="block text-xs text-neutral-500">{text}</span>
      <span className="mt-1 block font-mono text-[11px] text-neutral-400">{KINDS[kind].form}</span>
    </span>
  </button>

  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-3" onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <div className="w-full max-w-md rounded-lg bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
        <h2 className="text-lg font-bold text-secondary">New release note</h2>
        <button type="button" onClick={onClose} className="rounded-md p-2 text-neutral-400 hover:bg-neutral-100" aria-label="Close"><X className="h-5 w-5" /></button>
      </div>
      <div className="space-y-3 p-5">
        {option('new', Package, 'Spare parts and consumables — Release Note')}
        {option('rotable', CircleDot, 'Rotable units with their serial number — Rotatable Release Note')}
      </div>
    </div>
  </div>
}

const emptyItem = () => ({
  item_name: '', inventory_item_id: '', qty_requested: '', unit: '', code: '', qty_released: '', serial_no: '', qty_returned: '',
  actual_qty: '', actual_touched: false, check_type: '',
  receiver_employee_id: '', receiver_name: '', receiver_title: '',
})

/** Employee lookup — captures id, name and position so the note keeps a snapshot. */
function ReceiverPicker({ value, onPick }) {
  const [query, setQuery] = useState(value || '')
  // Search only while the user is typing — not for a name already picked.
  const [typing, setTyping] = useState(false)
  const [results, setResults] = useState([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [box, setBox] = useState(null)
  const timer = useRef()
  const input = useRef()

  useEffect(() => { setQuery(value || '') }, [value])

  // Floats over the page so the items table cannot clip the list.
  useEffect(() => {
    if (!open) return undefined
    const place = () => {
      const rect = input.current?.getBoundingClientRect()
      if (rect) setBox({ top: rect.bottom + 4, left: rect.left, width: Math.max(rect.width, 256) })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [open, results])

  useEffect(() => {
    clearTimeout(timer.current)
    const term = query.trim()
    if (!typing || term.length < 2) { setResults([]); return }
    setLoading(true)
    timer.current = setTimeout(() => {
      searchEmployees(term)
        .then(data => { setResults(Array.isArray(data) ? data : []); setOpen(true) })
        .catch(() => setResults([]))
        .finally(() => setLoading(false))
    }, 300)
    return () => clearTimeout(timer.current)
  }, [query, typing])

  return <div className="relative">
    <input
      ref={input}
      className={gridInput}
      value={query}
      autoComplete="off"
      placeholder="Search employee…"
      onChange={event => { setTyping(true); setQuery(event.target.value); onPick({ id: '', name: event.target.value, title: null }) }}
      onFocus={() => results.length && setOpen(true)}
      onBlur={() => setTimeout(() => setOpen(false), 150)}
    />
    {loading && <Loader2 className="pointer-events-none absolute right-2 top-2 h-3.5 w-3.5 animate-spin text-neutral-400" />}
    {open && box && results.length > 0 && <div
      style={{ position: 'fixed', top: box.top, left: box.left, width: box.width }}
      className="z-[200] max-h-56 overflow-y-auto rounded-md border border-neutral-200 bg-white shadow-xl"
    >
      {results.map(employee => <button
        type="button"
        key={employee.id}
        onMouseDown={event => event.preventDefault()}
        onClick={() => { onPick({ id: employee.id, name: employee.name, title: employee.position || '' }); setQuery(employee.name); setTyping(false); setOpen(false) }}
        className="block w-full border-b border-neutral-100 px-3 py-2 text-left last:border-0 hover:bg-neutral-50"
      >
        <strong className="block text-sm text-secondary">{employee.name}</strong>
        <small className="text-xs text-neutral-500">{employee.position || 'No position'} · {employee.ibs_code || '—'}</small>
      </button>)}
    </div>}
  </div>
}

function ReceiverSelect({ department, item, receivers, disabled, onPick, className = gridInput }) {
  const options = receivers.filter(receiver => receiver.department === department)
  const selected = options.find(receiver => item.receiver_employee_id
    ? Number(receiver.employee_id) === Number(item.receiver_employee_id)
    : !receiver.employee_id && receiver.name === item.receiver_name)
  const legacy = item.receiver_name && !selected
  return <select
    className={className}
    aria-label="Receiver"
    disabled={disabled || !department}
    value={selected?.id ?? (legacy ? 'legacy' : '')}
    onChange={event => {
      const receiver = options.find(option => String(option.id) === event.target.value)
      onPick(receiver
        ? { receiver_employee_id: receiver.employee_id || '', receiver_name: receiver.name, receiver_title: receiver.title || '' }
        : { receiver_employee_id: '', receiver_name: '', receiver_title: '' })
    }}
  >
    <option value="">{department ? 'Select receiver' : 'Select CM, PM or HM first'}</option>
    {legacy && <option value="legacy">{item.receiver_name} (previous value)</option>}
    {options.map(receiver => <option key={receiver.id} value={receiver.id}>{receiver.name}</option>)}
  </select>
}

function ReceiverManager({ receivers, onChanged, onClose }) {
  const [department, setDepartment] = useState('cm')
  const [person, setPerson] = useState({ id: '', name: '', title: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const add = async event => {
    event.preventDefault()
    if (!person.name.trim()) return
    setBusy(true); setError('')
    try {
      await addReleaseNoteReceiver({ department, employee_id: person.id || null, name: person.name.trim(), title: person.title?.trim() || null })
      setPerson({ id: '', name: '', title: '' })
      await onChanged()
    } catch (err) {
      setError(Object.values(err.response?.data?.errors || {}).flat()[0] || err.response?.data?.message || 'Could not add receiver.')
    } finally { setBusy(false) }
  }
  const remove = async receiver => {
    setBusy(true); setError('')
    try { await deleteReleaseNoteReceiver(receiver.id); await onChanged() }
    catch (err) { setError(err.response?.data?.message || 'Could not remove receiver.') }
    finally { setBusy(false) }
  }

  return <div className="fixed inset-0 z-[110] flex items-start justify-center overflow-y-auto bg-black/40 p-3" onMouseDown={event => event.target === event.currentTarget && onClose()}>
    <div className="my-8 w-full max-w-xl rounded-md bg-white shadow-xl">
      <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
        <h2 className="text-lg font-bold text-secondary">Manage receivers</h2>
        <button onClick={onClose} aria-label="Close" className="rounded p-1.5 hover:bg-neutral-100"><X className="h-5 w-5" /></button>
      </div>
      <div className="space-y-4 p-5">
        <div className="flex gap-1 rounded-md border border-neutral-200 p-0.5">
          {['cm', 'pm', 'hm'].map(value => <button key={value} onClick={() => { setDepartment(value); setPerson({ id: '', name: '', title: '' }) }} className={`flex-1 rounded px-3 py-2 text-sm font-semibold ${department === value ? 'bg-secondary text-white' : 'text-neutral-500 hover:bg-neutral-50'}`}>{value.toUpperCase()}</button>)}
        </div>
        {error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <form onSubmit={add} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <label><span className={labelClass}>Employee or name</span><ReceiverPicker value={person.name} onPick={setPerson} /></label>
          <label><span className={labelClass}>Title (manual name)</span><input className={inputClass} value={person.title || ''} disabled={!!person.id} onChange={event => setPerson(current => ({ ...current, title: event.target.value }))} /></label>
          <button disabled={busy || !person.name.trim()} className="self-end rounded-md bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Add</button>
        </form>
        <div className="max-h-80 overflow-y-auto rounded-md border border-neutral-200">
          {receivers.filter(receiver => receiver.department === department).map(receiver => <div key={receiver.id} className="flex items-center gap-3 border-b border-neutral-100 px-3 py-2 last:border-0">
            <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-secondary">{receiver.name}</strong><small className="text-neutral-500">{receiver.title || 'No title'}{receiver.employee_id ? ' · Employee' : ' · Manual'}</small></span>
            <button onClick={() => remove(receiver)} disabled={busy} title="Remove receiver" aria-label={`Remove ${receiver.name}`} className="rounded p-2 text-red-600 hover:bg-red-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
          </div>)}
          {!receivers.some(receiver => receiver.department === department) && <p className="px-3 py-6 text-center text-sm text-neutral-400">No receivers in this department yet</p>}
        </div>
      </div>
    </div>
  </div>
}

/** Stage 1 — the requesting engineer lists what they need. */
function RequestModal({ note, duplicateFrom, kind: newKind = 'new', receivers, readOnly = false, onClose, onSaved }) {
  const kind = note?.kind || duplicateFrom?.kind || newKind
  const rotable = kind === 'rotable'
  const user = useSelector(state => state.auth.user)
  // Store staff open every request in read-only mode; the requester edits
  // their own note until it is approved.
  const locked = readOnly || (Boolean(note) && !requesterCanEdit(note))
  const [job, setJob] = useState(() => jobDetailsOf(note || duplicateFrom))
  const setJobField = (key, value) => {
    if (key === 'type' && value !== job.type) {
      setItems(current => current.map(item => ({ ...item, receiver_employee_id: '', receiver_name: '', receiver_title: '' })))
    }
    setJob(current => ({ ...current, [key]: value }))
  }
  const [items, setItems] = useState(() => ((note?.items || duplicateFrom?.items)?.length
    ? (note?.items || duplicateFrom.items).filter(item => !note || !item.release_note_batch_id).map(item => ({
        ...emptyItem(), item_name: item.item_name || '', inventory_item_id: '', code: item.code || '',
        qty_requested: item.qty_requested ?? '', unit: item.unit || '', serial_no: item.serial_no || '',
        receiver_employee_id: item.receiver_employee_id || '', receiver_name: item.receiver_name || '',
        receiver_title: item.receiver_title || '',
      }))
    : [emptyItem()]))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const setItem = (index, patch) => setItems(current => current.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  const addRow = () => setItems(current => [...current, emptyItem()])
  const removeRow = index => setItems(current => (current.length > 1 ? current.filter((_, i) => i !== index) : current))

  const submit = async event => {
    event.preventDefault()
    const rows = items.filter(item => item.item_name.trim())
    if (!rows.length) { setError('Add at least one item.'); return }
    setSaving(true); setError('')
    const blank = value => (value.trim() === '' ? null : value.trim())
    const payload = {
      kind,
      rotable_release: rotable ? (job.rotable_release || null) : null,
      trainset_asset_name: blank(job.trainset_asset_name),
      check_type: job.check_type || null,
      work_order: blank(job.work_order),
      type: job.type || null,
      plan_status: job.plan_status || null,
      over_plan_reason: job.plan_status === 'over_plan' ? blank(job.over_plan_reason) : null,
      items: rows.map(item => ({
        item_name: item.item_name.trim(),
        code: item.code || null,
        inventory_item_id: item.inventory_item_id || null,
        qty_requested: item.qty_requested === '' ? null : item.qty_requested,
        unit: item.unit || null,
        serial_no: rotable ? (item.serial_no?.trim() || null) : null,
        receiver_employee_id: item.receiver_employee_id || null,
        receiver_name: item.receiver_name?.trim() || null,
        receiver_title: item.receiver_employee_id ? null : (item.receiver_title || null),
      })),
    }
    try {
      onSaved(note ? await updateReleaseNote(note.id, payload) : await createReleaseNote(payload))
    } catch (err) {
      const errors = err.response?.data?.errors
      setError(errors ? Object.values(errors).flat()[0] : (err.response?.data?.message || 'Could not save the request.'))
    } finally {
      setSaving(false)
    }
  }

  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-3" onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <form onSubmit={submit} className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-lg bg-white shadow-2xl">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-neutral-200 bg-white px-5 py-4">
        <div>
          <h2 className="text-lg font-bold text-secondary">{note ? `${locked ? 'Request' : 'Edit request'} ${note.prn_number}` : duplicateFrom ? `New request from ${duplicateFrom.prn_number}` : KINDS[kind].title}</h2>
          <p className="text-xs text-neutral-400">{rotable ? 'Rotatable Release Note' : 'Release Note'} · {KINDS[kind].form}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md p-2 text-neutral-400 hover:bg-neutral-100" aria-label="Close"><X className="h-5 w-5" /></button>
      </div>

      <div className="space-y-4 p-5">
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</div>}

        <div className="rounded-md border border-neutral-200 bg-neutral-50 px-4 py-3">
          <span className={labelClass}>Requested by</span>
          <strong className="text-sm text-secondary">{note?.requested_by_name || user?.name}</strong>
          <p className="text-xs text-neutral-500">{note?.requested_by_title || user?.role} · taken from your account</p>
        </div>

        {note && <RequestTracker note={note} />}

        <div>
          <span className={labelClass}>Job details <span className="normal-case tracking-normal text-neutral-400">(optional)</span></span>
          <JobDetails form={job} set={setJobField} disabled={locked} rotable={rotable} />
        </div>


        <div>
          <span className={labelClass}>Items needed</span>
          <div className="overflow-hidden rounded-md border border-neutral-200">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-xs uppercase text-neutral-500">
                <tr>
                  <th className="w-10 px-3 py-2 text-left font-semibold">#</th>
                  <th className="w-28 px-3 py-2 text-left font-semibold">Code / الكود</th>
                  <th className="px-3 py-2 text-left font-semibold">Item name / اسم البند</th>
                  <th className="w-24 px-3 py-2 text-left font-semibold">Qty / كميه</th>
                  <th className="w-28 px-3 py-2 text-left font-semibold">Unit / وحده</th>
                  {rotable && <th className="w-36 px-3 py-2 text-left font-semibold">SN</th>}
                  <th className="w-56 px-3 py-2 text-left font-semibold">Receiver / المستلم</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {items.map((item, index) => <tr key={index} className="border-t border-neutral-100">
                  <td className="px-3 py-1 text-neutral-400">{index + 1}</td>
                  <td className="px-3 py-1">
                    <ItemNamePicker
                      searchBy="code"
                      disabled={locked}
                      className={gridInput}
                      placeholder="Search code"
                      value={item.code}
                      onType={code => setItem(index, { code, item_name: '', inventory_item_id: '' })}
                      onPick={picked => setItem(index, {
                        code: picked.item_code, item_name: picked.description, inventory_item_id: picked.id,
                        ...(picked.unit ? { unit: picked.unit } : {}),
                      })}
                    />
                  </td>
                  <td className="px-1 py-1">
                    <ItemNamePicker
                      autoFocus={index === 0 && !note}
                      disabled={locked}
                      className={gridInput}
                      placeholder="Name, code or part no."
                      value={item.item_name}
                      onType={name => setItem(index, { item_name: name, inventory_item_id: '', code: '' })}
                      onPick={picked => setItem(index, {
                        item_name: picked.description, inventory_item_id: picked.id, code: picked.item_code,
                        ...(picked.unit ? { unit: picked.unit } : {}),
                      })}
                    />
                  </td>
                  <td className="px-1 py-1">
                    <input type="number" min="0" step="any" disabled={locked} className={gridInput} placeholder="0" value={item.qty_requested} onChange={e => setItem(index, { qty_requested: e.target.value })} />
                  </td>
                  <td className="px-1 py-1">
                    <select className={gridInput} disabled={locked} value={item.unit} onChange={e => setItem(index, { unit: e.target.value })}>
                      <option value="">—</option>
                      {unitOptions(item.unit).map(unit => <option key={unit} value={unit}>{unit}</option>)}
                    </select>
                  </td>
                  {rotable && <td className="px-1 py-1">
                    <input disabled={locked} className={gridInput} maxLength={255} placeholder="Serial no." value={item.serial_no || ''} onChange={e => setItem(index, { serial_no: e.target.value })} />
                  </td>}
                  <td className="px-1 py-1">
                    {locked
                      ? <span className="px-2 text-sm">{twoNames(item.receiver_name) || '—'}</span>
                      : <ReceiverSelect department={job.type} item={item} receivers={receivers} onPick={picked => setItem(index, picked)} />}
                  </td>
                  <td className="px-1 py-1">
                    {!locked && <button type="button" onClick={() => removeRow(index)} title="Remove" className="rounded p-1.5 text-neutral-300 hover:bg-red-50 hover:text-red-500"><Trash2 className="h-4 w-4" /></button>}
                  </td>
                </tr>)}
              </tbody>
            </table>
          </div>
          {!locked && <button type="button" onClick={addRow} className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-neutral-200 px-3 py-1.5 text-xs font-semibold text-secondary hover:bg-neutral-50">
            <Plus className="h-3.5 w-3.5" />Add item
          </button>}
        </div>

        <p className="text-xs text-neutral-500">
          Search by item name, code or part number and pick from the suggestions — the code fills in. A name that is not in the list is saved without a code.
          Choose who receives each item. Your name and e-signature go on the note; the Material Controller signs when they approve.
        </p>
      </div>

      <div className="sticky bottom-0 flex justify-end gap-2 border-t border-neutral-200 bg-white px-5 py-4">
        <button type="button" onClick={onClose} className="rounded-md border border-neutral-200 px-4 py-2 text-sm font-semibold">{locked ? 'Close' : 'Cancel'}</button>
        {!locked && <button disabled={saving} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}{note ? 'Save changes' : 'Send request'}
        </button>}
      </div>
    </form>
  </div>
}

/** Stage 2 — the store keeper completes and issues the note. */
/**
 * Stage 2 (store staff prepare) and stage 3 (Material Controller approves).
 * The `canFulfil` prop decides which controls are shown — store staff cannot
 * release or reject, they can only mark the note ready for approval.
 */
function FulfilModal({ note, specialist, canFulfil, receivers, onClose, onSaved }) {
  const rotable = isRotable(note)
  const [form, setForm] = useState(() => ({
    date: String(note.date || '').slice(0, 10),
    ...jobDetailsOf(note),
    inventory_specialist_date: String(note.inventory_specialist_date || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
    status: note.status,
    store_remark: note.store_remark || '',
    items: (note.items || []).filter(item => !item.release_note_batch_id).map(item => ({
      ...emptyItem(), ...item,
      unit: item.unit || '',
      code: item.code || '',
      qty_requested: item.qty_requested ?? '',
      // Nothing issued yet? Start from what the engineer asked for.
      qty_released: item.qty_released ?? (item.qty_requested ?? ''),
      serial_no: item.serial_no || '',
      qty_returned: item.qty_returned ?? '',
      actual_qty: item.actual_qty ?? '',
      actual_touched: item.actual_qty !== null && item.actual_qty !== undefined,
      check_type: item.check_type || '',
      receiver_employee_id: item.receiver_employee_id || '',
      receiver_name: item.receiver_name || item.receiver?.name || '',
      receiver_title: item.receiver_title || item.receiver?.position || '',
    })),
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const set = (key, value) => setForm(current => ({ ...current, [key]: value,
    ...(key === 'type' && value !== current.type ? { items: current.items.map(item => ({ ...item, receiver_employee_id: '', receiver_name: '', receiver_title: '' })) } : {}),
  }))

  const setItem = (index, patch) => setForm(current => ({
    ...current,
    items: current.items.map((item, i) => {
      if (i !== index) return item
      const next = { ...item, ...patch }
      // Actual Qty defaults to released − returned until somebody types over it.
      if (!next.actual_touched && ('qty_released' in patch || 'qty_returned' in patch)) {
        const released = Number(next.qty_released)
        next.actual_qty = next.qty_released === '' || Number.isNaN(released)
          ? ''
          : String(released - Number(next.qty_returned || 0))
      }
      return next
    }),
  }))

  const addRow = () => setForm(current => ({ ...current, items: [...current.items, emptyItem()] }))
  /** Drops the row entirely — used when the store finds the item is not in stock. */
  const removeRow = index => setForm(current => ({
    ...current,
    items: current.items.length > 1 ? current.items.filter((_, i) => i !== index) : [emptyItem()],
  }))

  const notIssued = ['pending', 'approved'].includes(note.status)
  // Store staff edit while the parts are not issued yet; approvers also after
  // the issue (returned quantities). A closed or rejected note is read-only.
  const editable = notIssued || (note.status === 'released' && canFulfil)
  // Approved lines are fixed: new ones go in as an addition. Until the issue
  // the store may still drop a line that is not in stock.
  const linesLocked = !editable || Boolean(note.approved_at)
  const mayRemove = editable && (notIssued || !note.approved_at)

  /** Saves the edits, then takes the step (approve, reject, release…) if one is given. */
  const save = async action => {
    if (action === 'reject' && !form.store_remark.trim()) {
      setError('Write the reason in "Note to engineer" before rejecting.')
      return
    }
    if (action === 'release' && !note.approved_at
      && !window.confirm('The Material Controller has not approved this note yet. Issue the parts now? They can approve it afterwards.')) {
      return
    }
    setSaving(true); setError('')
    const blank = value => (value === '' ? null : value)
    const payload = {
      date: blank(form.date), type: blank(form.type), plan_status: blank(form.plan_status),
      over_plan_reason: blank(form.over_plan_reason),
      rotable_release: rotable ? blank(form.rotable_release) : null,
      trainset_asset_name: blank(form.trainset_asset_name), check_type: blank(form.check_type), work_order: blank(form.work_order),
      inventory_specialist_date: blank(form.inventory_specialist_date),
      store_remark: blank(form.store_remark),
      items: form.items.filter(item => item.item_name.trim()).map(item => ({
        item_name: item.item_name, unit: blank(item.unit),
        qty_requested: blank(item.qty_requested), code: blank(item.code),
        qty_released: blank(item.qty_released), serial_no: blank(item.serial_no), qty_returned: blank(item.qty_returned),
        actual_qty: blank(item.actual_qty),
        receiver_employee_id: blank(item.receiver_employee_id),
        receiver_name: blank(item.receiver_name), receiver_title: blank(item.receiver_title),
      })),
    }
    try {
      let saved = editable ? await updateReleaseNote(note.id, payload) : note
      if (action) saved = await actOnReleaseNote(note.id, action, blank(form.store_remark.trim()))
      onSaved(saved)
    } catch (err) {
      const errors = err.response?.data?.errors
      setError(errors ? Object.values(errors).flat()[0] : (err.response?.data?.message || 'Could not save the release note.'))
    } finally {
      setSaving(false)
    }
  }

  const submit = event => { event.preventDefault(); save() }
  const decision = (label, Icon, action, tone, title) => <button
    type="button"
    key={action}
    disabled={saving}
    title={title}
    onClick={() => save(action)}
    className={`inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-sm font-bold disabled:opacity-60 ${tone}`}
  >
    <Icon className="h-4 w-4" />{label}
  </button>

  return <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/40 p-3" onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <form onSubmit={submit} className="my-4 w-full max-w-6xl rounded-lg bg-white shadow-2xl">
      <div className="sticky top-0 z-20 flex items-center justify-between border-b border-neutral-200 bg-white px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-secondary">{note.prn_number}
            {rotable && <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">Rotable</span>}
          </h2>
          <p className="text-xs text-neutral-400">
            Requested by {note.requested_by_name || '—'} · {day(note.requested_by_date)}
            {' · '}
            {note.approved_at
              ? <span className="font-semibold text-emerald-700">Approved by {note.inventory_specialist_name || note.approver?.name} · {day(note.approved_at)}</span>
              : <span className="font-semibold text-amber-700">Not approved yet</span>}
            {note.released_at && <span className="font-semibold text-secondary"> · Issued {day(note.released_at)}</span>}
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md p-2 text-neutral-400 hover:bg-neutral-100" aria-label="Close"><X className="h-5 w-5" /></button>
      </div>

      <div className="space-y-4 p-5">
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</div>}

        <JobDetails
          form={form}
          set={set}
          disabled={!editable}
          rotable={rotable}
          lead={<label><span className={labelClass}>Date</span><input type="date" disabled={!editable} className={inputClass} value={form.date} onChange={e => set('date', e.target.value)} /></label>}
          trail={<label><span className={labelClass}>Issue date</span><input type="date" disabled={!editable} className={inputClass} value={form.inventory_specialist_date} onChange={e => set('inventory_specialist_date', e.target.value)} /></label>}
        />

        <div className="overflow-x-auto rounded-md border border-neutral-200">
          <table className={`w-full text-sm ${rotable ? 'min-w-[1150px]' : 'min-w-[1400px]'}`}>
            <thead className="bg-neutral-50 text-xs uppercase text-neutral-500">
              <tr>
                <th className="w-8 px-2 py-2 text-left font-semibold">#</th>
                <th className="w-32 px-2 py-2 text-left font-semibold">Code</th>
                <th className="min-w-[260px] px-2 py-2 text-left font-semibold">Item name</th>
                <th className="w-24 px-2 py-2 text-left font-semibold">Unit</th>
                <th className="w-20 px-2 py-2 text-left font-semibold">Requested</th>
                <th className="w-20 px-2 py-2 text-left font-semibold">Released</th>
                {rotable ? <th className="w-40 px-2 py-2 text-left font-semibold">SN</th> : <>
                  <th className="w-20 px-2 py-2 text-left font-semibold">Returned</th>
                  <th className="w-20 px-2 py-2 text-left font-semibold">Actual</th>
                  <th className="w-24 px-2 py-2 text-left font-semibold">Check type</th>
                </>}
                <th className="w-52 px-2 py-2 text-left font-semibold">Receiver</th>
                <th className="w-40 px-2 py-2 text-left font-semibold">Title</th>
                <th className="w-8" aria-label="Remove row" />
              </tr>
            </thead>
            <tbody>
              {form.items.map((item, index) => <tr key={index} className="group border-t border-neutral-100">
                <td className="px-2 py-1 text-neutral-400">{index + 1}</td>
                <td className="px-1 py-1"><ItemNamePicker searchBy="code" disabled={linesLocked} className={gridInput} placeholder="Search code" value={item.code} onType={code => setItem(index, { code, item_name: '' })} onPick={picked => setItem(index, {
                  code: picked.item_code, item_name: picked.description,
                  ...(picked.unit ? { unit: picked.unit } : {}),
                })} /></td>
                <td className="px-1 py-1">
                  <ItemNamePicker
                    disabled={linesLocked}
                    className={gridInput}
                    value={item.item_name}
                    onType={name => setItem(index, { item_name: name })}
                    onPick={picked => setItem(index, {
                      item_name: picked.description, code: picked.item_code,
                      ...(picked.unit ? { unit: picked.unit } : {}),
                    })}
                  />
                </td>
                <td className="px-1 py-1">
                  <select disabled={linesLocked} className={gridInput} value={item.unit} onChange={e => setItem(index, { unit: e.target.value })}>
                    <option value="">—</option>
                    {unitOptions(item.unit).map(unit => <option key={unit} value={unit}>{unit}</option>)}
                  </select>
                </td>
                <td className="px-2 py-1 text-neutral-500">{item.qty_requested === '' ? '—' : item.qty_requested}</td>
                <td className="px-1 py-1"><input type="number" min="0" step="any" disabled={!editable} className={gridInput} value={item.qty_released} onChange={e => setItem(index, { qty_released: e.target.value })} /></td>
                {rotable
                  ? <td className="px-1 py-1"><input disabled={!editable} className={gridInput} maxLength={255} placeholder="Serial no." value={item.serial_no} onChange={e => setItem(index, { serial_no: e.target.value })} /></td>
                  : <>
                    <td className="px-1 py-1"><input type="number" min="0" step="any" disabled={!editable} className={gridInput} value={item.qty_returned} onChange={e => setItem(index, { qty_returned: e.target.value })} /></td>
                    <td className="px-1 py-1"><input type="number" min="0" step="any" disabled={!editable} className={gridInput} value={item.actual_qty} onChange={e => setItem(index, { actual_qty: e.target.value, actual_touched: true })} /></td>
                    <td className="px-1 py-1 text-center">{form.check_type || item.check_type || '—'}</td>
                  </>}
                <td className="px-1 py-1">
                  <ReceiverSelect disabled={!editable} department={form.type} item={item} receivers={receivers} onPick={picked => setItem(index, picked)} />
                </td>
                <td className="px-1 py-1"><input disabled={!editable} className={gridInput} maxLength={255} value={item.receiver_title} onChange={e => setItem(index, { receiver_title: e.target.value })} /></td>
                <td className="px-1 py-1 text-right">
                  {mayRemove && form.items.length > 1 && <button
                    type="button"
                    onClick={() => removeRow(index)}
                    title="Remove this item — use when it isn't in stock"
                    className="rounded p-1.5 text-neutral-300 opacity-0 transition group-hover:opacity-100 hover:bg-red-50 hover:text-red-500 focus:opacity-100"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>}
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {linesLocked
            ? <p className="text-xs text-neutral-500">{editable ? 'Approved items are locked — new items are added from "Visit items".' : 'This note is read-only.'}</p>
            : <button type="button" onClick={addRow} className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 px-3 py-1.5 text-xs font-semibold text-secondary hover:bg-neutral-50">
            <Plus className="h-3.5 w-3.5" />Add item
          </button>}
          <p className="text-xs text-neutral-500">
            Inventory Responsibility: <strong className="text-secondary">{specialist?.name || note.inventory_specialist_name || 'Not configured'}</strong>
            {(specialist?.position || note.inventory_specialist_title) && ` · ${specialist?.position || note.inventory_specialist_title}`}
          </p>
        </div>

        {(note.activities?.length ?? 0) > 0 && <ActivityLog activities={note.activities} />}
      </div>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-neutral-200 bg-white px-5 py-4">
        <label className="mr-auto flex min-w-64 flex-1 items-center gap-2">
          <span className="shrink-0 text-xs font-semibold uppercase tracking-wide text-neutral-500">Note to engineer</span>
          <input
            className={inputClass}
            maxLength={500}
            disabled={!editable && note.status !== 'rejected'}
            placeholder={canFulfil && notIssued ? 'Optional · required when rejecting' : 'Optional'}
            value={form.store_remark}
            onChange={e => set('store_remark', e.target.value)}
          />
        </label>
        <button type="button" onClick={onClose} className="rounded-md border border-neutral-200 px-4 py-2 text-sm font-semibold">Cancel</button>
        {editable && <button disabled={saving} className="inline-flex items-center gap-2 rounded-md border border-primary/30 bg-white px-4 py-2 text-sm font-bold text-primary hover:bg-primary/5 disabled:opacity-60">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}Save
        </button>}
        {canFulfil && notIssued && decision('Reject', X, 'reject',
          'border border-red-200 bg-red-50 text-red-600 hover:bg-red-100', 'Reject — write the reason in Note to engineer')}
        {canFulfil && !note.approved_at && ['pending', 'released'].includes(note.status) && decision('Approve', Check, 'approve',
          'bg-green-600 text-white hover:bg-green-700', 'Approve — your name and e-signature go on the note')}
        {notIssued && decision('Issue parts · Released', Send, 'release',
          'bg-primary text-white hover:bg-primary/90', 'The parts were handed over — mark the note released')}
        {canFulfil && note.status === 'rejected' && decision('Reopen', RotateCcw, 'reopen',
          'border border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50', 'Reopen the note')}
      </div>
    </form>
  </div>
}

/** Additions to an approved note: each one is approved and issued on its own, then the visit is closed. */
function BatchesModal({ initialNote, canFulfil, canPrepare, user, receivers, onClose, onChanged }) {
  const [note, setNote] = useState(initialNote)
  const [rows, setRows] = useState([emptyItem()])
  const [department, setDepartment] = useState('')
  const [quantities, setQuantities] = useState({})
  const [returns, setReturns] = useState({})
  const [rejecting, setRejecting] = useState(null)   // { id, remark }
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const rotable = isRotable(note)
  const batches = note.batches || []
  const mine = Number(note.created_by) === Number(user?.id) || canFulfil
  const isOpen = additionsOpen(note)
  const settled = batches.every(batch => ['released', 'rejected'].includes(batch.status))
  const mayClose = mine && isOpen && note.status === 'released' && settled

  const apply = async (key, operation) => {
    setBusy(key); setError('')
    try {
      setNote(await operation())
      onChanged()
      return true
    } catch (err) {
      setError(errorText(err, 'Could not update this release note.'))
      return false
    } finally { setBusy('') }
  }
  const setRow = (index, patch) => setRows(current => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  const pickDepartment = value => {
    setDepartment(value)
    setRows(current => current.map(row => ({ ...row, receiver_employee_id: '', receiver_name: '', receiver_title: '' })))
  }
  const close = () => {
    const typed = rows.some(row => row.item_name.trim())
    if (!typed || window.confirm('The new items have not been submitted. Close anyway?')) onClose()
  }

  const submit = async event => {
    event.preventDefault()
    const items = rows.filter(row => row.item_name.trim()).map(row => ({
      item_name: row.item_name.trim(), inventory_item_id: row.inventory_item_id || null,
      qty_requested: row.qty_requested === '' ? null : row.qty_requested,
      unit: row.unit || null, serial_no: row.serial_no?.trim() || null,
      receiver_employee_id: row.receiver_employee_id || null,
      receiver_name: row.receiver_name || null, receiver_title: row.receiver_title || null,
    }))
    if (!items.length) { setError('Add at least one item.'); return }
    if (await apply('submit', () => addReleaseNoteBatch(note.id, items, note.type ? null : department))) setRows([emptyItem()])
  }
  const act = (batch, action, payload) => apply(`${action}-${batch.id}`, () => actOnReleaseNoteBatch(note.id, batch.id, action, payload))
  const issuedOf = item => quantities[item.id] ?? item.qty_requested ?? 0
  const returnedOf = item => returns[item.id] ?? item.qty_returned ?? 0
  const issue = batch => {
    const over = batch.items.filter(item => item.qty_requested !== null && Number(issuedOf(item)) > Number(item.qty_requested))
    if (over.length && !window.confirm(`Issuing more than requested: ${over.map(item => item.item_name).join(', ')}. Continue?`)) return
    act(batch, 'release', { items: batch.items.map(item => ({ id: item.id, qty_released: issuedOf(item) })) })
  }
  const saveReturns = batch => act(batch, 'return', { items: batch.items.map(item => ({ id: item.id, qty_returned: returnedOf(item) || 0 })) })
  const reject = async batch => {
    if (await act(batch, 'reject', { remark: rejecting.remark.trim() })) setRejecting(null)
  }

  const button = (key, label, Icon, tone, onClick, props = {}) => <button
    type="button" disabled={Boolean(busy)} onClick={onClick} {...props}
    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-bold disabled:opacity-50 ${tone}`}
  >
    {busy === key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}{label}
  </button>
  const pill = status => <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusStyle[status]}`}>
    <span className={`h-1.5 w-1.5 rounded-full ${statusDot[status]}`} />{statusLabel[status] || status}
  </span>
  const qtyInput = 'w-20 rounded-md border border-neutral-200 bg-white px-2 py-1 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/10'

  /** One item table; the fixed columns keep every section on the same grid. */
  const itemTable = (items, { issued = false, issuing = false, returning = false } = {}) => <div className="overflow-x-auto">
    <table className="w-full min-w-[640px] table-fixed text-sm">
      <thead className="bg-neutral-50 text-xs uppercase tracking-wide text-neutral-500"><tr>
        <th className="px-4 py-2 text-left font-semibold">Item</th>
        <th className="w-28 px-3 py-2 text-left font-semibold">Requested</th>
        <th className="w-28 px-3 py-2 text-left font-semibold">Issued</th>
        <th className="w-28 px-3 py-2 text-left font-semibold">{rotable ? 'SN' : 'Returned'}</th>
        <th className="w-40 px-3 py-2 text-left font-semibold">Receiver</th>
      </tr></thead>
      <tbody>{(items || []).map(item => <tr key={item.id} className="border-t border-neutral-100">
        <td className="break-words px-4 py-2 text-secondary">{item.item_name}</td>
        <td className="px-3 py-2">{val(item.qty_requested)} {item.unit || ''}</td>
        <td className="px-3 py-2">{issuing
          ? <input type="number" min="0" step="any" aria-label={`Issued quantity for ${item.item_name}`} className={qtyInput} value={issuedOf(item)} onChange={e => setQuantities(current => ({ ...current, [item.id]: e.target.value }))} />
          : issued ? val(item.qty_released) : '—'}</td>
        <td className="break-words px-3 py-2">{rotable ? val(item.serial_no)
          : returning
            ? <input type="number" min="0" max={item.qty_released ?? undefined} step="any" aria-label={`Returned quantity for ${item.item_name}`} className={qtyInput} value={returnedOf(item)} onChange={e => setReturns(current => ({ ...current, [item.id]: e.target.value }))} />
            : issued ? val(item.qty_returned) : '—'}</td>
        <td className="truncate px-3 py-2" title={item.receiver_name || ''}>{twoNames(item.receiver_name) || '—'}</td>
      </tr>)}</tbody>
    </table>
  </div>

  /** The inputs of one new line, each with its label. */
  const fields = (row, index) => [
    ['Code', <ItemNamePicker key="code" searchBy="code" className={inputClass} placeholder="Search code" value={row.code}
      onType={code => setRow(index, { code, item_name: '', inventory_item_id: '' })}
      onPick={picked => setRow(index, {
        code: picked.item_code, item_name: picked.description, inventory_item_id: picked.id || '',
        ...(picked.unit ? { unit: picked.unit } : {}),
      })} />],
    ['Item name', <ItemNamePicker key="item" className={inputClass} placeholder="Name, code or part no." value={row.item_name}
      onType={name => setRow(index, { item_name: name, inventory_item_id: '', code: '' })}
      onPick={picked => setRow(index, {
        item_name: picked.description, inventory_item_id: picked.id || '', code: picked.item_code || '',
        ...(picked.unit ? { unit: picked.unit } : {}),
      })} />],
    ['Qty', <input key="qty" type="number" min="0" step="any" placeholder="0" aria-label="Quantity" className={inputClass} value={row.qty_requested} onChange={e => setRow(index, { qty_requested: e.target.value })} />],
    ['Unit', <select key="unit" aria-label="Unit" className={inputClass} value={row.unit} onChange={e => setRow(index, { unit: e.target.value })}>
      <option value="">—</option>{unitOptions(row.unit).map(unit => <option key={unit} value={unit}>{unit}</option>)}
    </select>],
    ...(rotable ? [['SN', <input key="sn" maxLength={255} placeholder="Serial no." aria-label="Serial number" className={inputClass} value={row.serial_no} onChange={e => setRow(index, { serial_no: e.target.value })} />]] : []),
    ['Receiver', <ReceiverSelect key="receiver" className={inputClass} department={note.type || department} item={row} receivers={receivers} onPick={picked => setRow(index, picked)} />],
  ]

  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-3" onMouseDown={e => e.target === e.currentTarget && close()}>
    <div role="dialog" aria-modal="true" aria-label={`Visit items ${note.prn_number}`} className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-lg bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
        <div>
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-secondary">{note.prn_number} {pill(note.status)}</h2>
          <p className="text-xs text-neutral-400">Visit items · {note.trainset_asset_name || 'No trainset'}{note.check_type ? ` · ${note.check_type}` : ''}{note.work_order ? ` · ${note.work_order}` : ''}</p>
        </div>
        <button type="button" onClick={close} className="rounded-md p-2 text-neutral-400 hover:bg-neutral-100" aria-label="Close"><X className="h-5 w-5" /></button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</div>}
        {!note.approved_at && <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          The Material Controller has not approved this note yet. More items can be added once it is approved.
        </div>}

        <section className="overflow-hidden rounded-md border border-neutral-200">
          <div className="border-b border-neutral-200 px-4 py-3">
            <h3 className="text-sm font-bold text-secondary">Original request</h3>
            <p className="text-xs text-neutral-500">Submitted {stamp(note.created_at)}{note.approved_at ? ` · Approved ${stamp(note.approved_at)}` : ''}{note.released_at ? ` · Issued ${stamp(note.released_at)}` : ''}</p>
          </div>
          {itemTable(note.items?.filter(item => !item.release_note_batch_id), { issued: ['released', 'closed'].includes(note.status) })}
        </section>

        {batches.map(batch => {
          const issuing = isOpen && batch.status === 'approved' && canPrepare
          const returning = isOpen && batch.status === 'released' && canFulfil && !rotable
          const returnsChanged = returning && batch.items.some(item => Number(returnedOf(item)) !== Number(item.qty_returned ?? 0))
          const asking = rejecting?.id === batch.id
          return <section key={batch.id} className="overflow-hidden rounded-md border border-neutral-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-4 py-3">
              <div>
                <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold text-secondary">Addition {batch.batch_no} {pill(batch.status)}</h3>
                <p className="mt-0.5 text-xs text-neutral-500">Submitted {stamp(batch.created_at)}{batch.approved_at ? ` · Approved by ${batch.approver?.name || 'Material Controller'} ${stamp(batch.approved_at)}` : ''}{batch.released_at ? ` · Issued ${stamp(batch.released_at)}` : ''}</p>
              </div>
              <div className="flex gap-2">
                {isOpen && batch.status === 'pending' && canFulfil && !asking && <>
                  {button('ask', 'Reject', X, 'border border-red-200 bg-red-50 text-red-600 hover:bg-red-100', () => setRejecting({ id: batch.id, remark: '' }))}
                  {button(`approve-${batch.id}`, 'Approve', Check, 'bg-green-600 text-white hover:bg-green-700', () => act(batch, 'approve'))}
                </>}
                {issuing && button(`release-${batch.id}`, 'Issue items', Send, 'bg-primary text-white hover:bg-primary/90', () => issue(batch))}
                {returnsChanged && button(`return-${batch.id}`, 'Save returns', Check, 'border border-primary/30 bg-white text-primary hover:bg-primary/5', () => saveReturns(batch))}
              </div>
            </div>
            {asking && <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 bg-red-50/50 px-4 py-3">
              <div className="min-w-48 flex-1"><input
                autoFocus maxLength={500} className={inputClass} aria-label="Reason for rejection" placeholder="Reason for rejection — the engineer will see it"
                value={rejecting.remark} onChange={e => setRejecting({ id: batch.id, remark: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter' && rejecting.remark.trim() && !busy) reject(batch) }}
              /></div>
              <button type="button" disabled={Boolean(busy)} onClick={() => setRejecting(null)} className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold">Cancel</button>
              {button(`reject-${batch.id}`, 'Reject addition', X, 'bg-red-600 text-white hover:bg-red-700', () => reject(batch), { disabled: Boolean(busy) || !rejecting.remark.trim() })}
            </div>}
            {batch.remark && <p className="border-b border-neutral-200 bg-red-50/50 px-4 py-2 text-xs text-red-700"><strong>Reason:</strong> {batch.remark}</p>}
            {itemTable(batch.items, { issued: batch.status === 'released', issuing, returning })}
          </section>
        })}

        {mine && isOpen && <form onSubmit={submit} className="rounded-md border border-neutral-200">
          <div className="border-b border-neutral-200 px-4 py-3">
            <h3 className="text-sm font-bold text-secondary">New addition</h3>
            <p className="text-xs text-neutral-500">Goes to the Material Controller for approval, then the store issues it.</p>
          </div>
          <div className="space-y-3 p-4">
            {!note.type && <div><span className={labelClass}>Department</span><div className="flex gap-4 pt-1">
              {['pm', 'cm', 'hm'].map(value => <TickBox key={value} checked={department === value} label={value.toUpperCase()} onClick={() => pickDepartment(department === value ? '' : value)} />)}
            </div></div>}
            {rows.map((row, index) => <div key={index} className={`grid items-end gap-2 ${rotable ? 'sm:grid-cols-[1fr_2fr_70px_90px_110px_1.3fr_36px]' : 'sm:grid-cols-[1fr_2fr_80px_100px_1.3fr_36px]'} ${index ? 'max-sm:border-t max-sm:border-neutral-200 max-sm:pt-3' : ''}`}>
              {fields(row, index).map(([label, field]) => <div key={label} className="min-w-0">
                <span className={`${labelClass} ${index ? 'sm:hidden' : ''}`}>{label}</span>{field}
              </div>)}
              <button type="button" title="Remove row" aria-label="Remove row" onClick={() => setRows(current => (current.length > 1 ? current.filter((_, i) => i !== index) : [emptyItem()]))}
                className="mb-0.5 justify-self-end rounded p-2 text-neutral-400 hover:bg-red-50 hover:text-red-500"><Trash2 className="h-4 w-4" /></button>
            </div>)}
            <div className="flex flex-wrap justify-between gap-2">
              <button type="button" onClick={() => setRows(current => [...current, emptyItem()])} className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 px-3 py-1.5 text-xs font-semibold text-secondary hover:bg-neutral-50"><Plus className="h-3.5 w-3.5" />Add item</button>
              {button('submit', 'Submit addition', Send, 'bg-primary text-white hover:bg-primary/90', undefined, { type: 'submit' })}
            </div>
          </div>
        </form>}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-200 px-5 py-4">
        {mine && isOpen && note.status === 'released' && !settled && <p className="mr-auto text-xs text-neutral-500">The visit can be closed once every addition is issued or rejected.</p>}
        <button type="button" onClick={close} className="rounded-md border border-neutral-200 px-4 py-2 text-sm font-semibold">Done</button>
        {mayClose && <button
          type="button" disabled={Boolean(busy)}
          onClick={() => window.confirm(`Close the visit${note.trainset_asset_name ? ` of ${note.trainset_asset_name}` : ''}? No more items or returns can be recorded.`)
            && apply('close', () => closeReleaseNoteVisit(note.id))}
          className="inline-flex items-center gap-2 rounded-md bg-secondary px-4 py-2 text-sm font-bold text-white hover:bg-secondary/90 disabled:opacity-60"
        >
          {busy === 'close' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}Close visit
        </button>}
      </div>
    </div>
  </div>
}

const PAGE_SIZE = 20

/** Status cards across the top of the list — each one is also a filter. */
const STATUS_CARDS = [
  { key: 'all', label: 'All notes', Icon: FileOutput, tone: 'text-secondary bg-secondary/10' },
  { key: 'pending', label: 'Waiting approval', Icon: CircleDashed, tone: 'text-amber-700 bg-amber-50' },
  { key: 'approved', label: 'Approved · to issue', Icon: ClipboardCheck, tone: 'text-indigo-700 bg-indigo-50' },
  { key: 'released', label: 'Released', Icon: CheckCircle2, tone: 'text-emerald-700 bg-emerald-50' },
  { key: 'closed', label: 'Closed visits', Icon: Package, tone: 'text-neutral-700 bg-neutral-100' },
  { key: 'rejected', label: 'Rejected', Icon: XCircle, tone: 'text-red-700 bg-red-50' },
]
const statusDot = {
  pending: 'bg-amber-500', ready_for_approval: 'bg-amber-500', approved: 'bg-indigo-500', released: 'bg-emerald-500',
  rejected: 'bg-red-500', closed: 'bg-neutral-400',
}

const initials = name => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase()

/** "5 min ago", "3 h ago", "2 d ago", then the date. */
const ago = value => {
  if (!value) return '—'
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`
  if (minutes < 10080) return `${Math.round(minutes / 1440)} d ago`
  return day(value)
}

export default function ReleaseNotesPage() {
  const user = useSelector(state => state.auth.user)
  const [notes, setNotes] = useState([])
  const [canFulfil, setCanFulfil]  = useState(false)
  const [canPrepare, setCanPrepare] = useState(false)
  const [canView, setCanView]       = useState(false)
  const [canViewTeam, setCanViewTeam] = useState(false)
  const [canManageItems, setCanManageItems] = useState(false)
  const [tab, setTab] = useState('notes')
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [type, setType] = useState('')
  const [page, setPage] = useState(1)
  const [requesting, setRequesting] = useState(undefined)
  const [duplicating, setDuplicating] = useState(null)
  const [choosing, setChoosing] = useState(false)
  const [newKind, setNewKind] = useState('new')
  const [kindFilter, setKindFilter] = useState('')
  const [scope, setScope] = useState('all')
  const [fulfilling, setFulfilling] = useState(null)
  const [batchNote, setBatchNote] = useState(null)
  const [specialist, setSpecialist] = useState(null)
  const [receivers, setReceivers] = useState([])
  const [managingReceivers, setManagingReceivers] = useState(false)
  const [receiversError, setReceiversError] = useState('')
  const [acting, setActing] = useState('')
  const [actionError, setActionError] = useState('')

  const load = useCallback(() => {
    let cancelled = false
    setLoading(true)
    const getHistory = async () => {
      const rows = []
      let pageNumber = 1
      let result
      do {
        result = await getReleaseNotes({ ...(scope === 'mine' ? { mine: 1 } : {}), page: pageNumber })
        rows.push(...result.data)
        pageNumber += 1
      } while (result.hasMore && !cancelled)
      return { ...result, data: rows }
    }
    getHistory()
      .then(result => {
        if (cancelled) return
        setNotes(result.data)
        setCanFulfil(result.canFulfil)
        setCanPrepare(result.canPrepare)
        setCanView(result.canView)
        setCanViewTeam(result.canViewTeam)
        setCanManageItems(result.canManageItems)
      })
      .catch(() => { if (!cancelled) setNotes([]) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [scope])

  useEffect(load, [load])
  useEffect(() => { getInventorySpecialist().then(setSpecialist).catch(() => setSpecialist(null)) }, [])
  const loadReceivers = useCallback(() => getReleaseNoteReceivers().then(data => { setReceivers(data); setReceiversError('') }), [])
  useEffect(() => { loadReceivers().catch(() => setReceiversError('Could not load the receiver lists. Please refresh the page.')) }, [loadReceivers])

  const counts = useMemo(() => notes.reduce((acc, note) => {
    acc[note.status] = (acc[note.status] || 0) + 1
    if (hasAddition(note, 'pending')) acc.pending = (acc.pending || 0) + 1
    if (note.status !== 'approved' && hasAddition(note, 'approved')) acc.approved = (acc.approved || 0) + 1
    return acc
  }, { all: notes.length }), [notes])

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase()
    return notes.filter(note =>
      (status === 'all' || note.status === status || (['pending', 'approved'].includes(status) && hasAddition(note, status)))
      && (!type || note.type === type)
      && (!kindFilter || (note.kind || 'new') === kindFilter)
      && (!term || [note.prn_number, note.trainset_asset_name, note.work_order, note.requested_by_name,
        ...(note.items || []).flatMap(item => [item.item_name, item.code])]
        .filter(Boolean).join(' ').toLowerCase().includes(term)))
  }, [notes, search, status, type, kindFilter])

  useEffect(() => setPage(1), [search, status, type, kindFilter])
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  const visible = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  /** Runs one row action, with a spinner on its button and any error shown above the list. */
  const run = async (key, fallback, task) => {
    if (acting) return
    setActing(key); setActionError('')
    try { await task() } catch (err) { setActionError(errorText(err, fallback)) } finally { setActing('') }
  }
  const open = note => run(`open-${note.id}`, 'Could not open the release note.', async () => {
    const { note: full } = await getReleaseNote(note.id)
    if (Number(full.created_by) === Number(user?.id) && (additionsOpen(full) || full.status === 'closed')) {
      setBatchNote(full)
      return
    }
    // Store staff and the Material Controller both work in the fulfilment
    // modal; store staff just see fewer status controls. Engineers get the
    // tracker view of their own note.
    if (canPrepare && !(scope === 'mine' && full.created_by === user?.id)) setFulfilling(full)
    else setRequesting(full)
  })
  const download = note => run(`download-${note.id}`, 'Could not create the Word file.',
    async () => {
      const { generateReleaseNote } = await import('../utils/generateReleaseNote')
      return generateReleaseNote((await getReleaseNote(note.id)).note)
    })
  const duplicate = note => run(`duplicate-${note.id}`, 'Could not duplicate the release note.', async () => {
    const { note: full } = await getReleaseNote(note.id)
    setDuplicating({ ...full, items: activeItems(full) })
  })
  const openBatches = note => run(`batches-${note.id}`, 'Could not open the visit items.',
    async () => setBatchNote((await getReleaseNote(note.id)).note))
  const remove = note => {
    if (!window.confirm(`Delete release note ${note.prn_number}? This cannot be undone.`)) return
    run(`delete-${note.id}`, 'Could not delete the release note.', async () => {
      await deleteReleaseNote(note.id)
      setNotes(current => current.filter(item => item.id !== note.id))
    })
  }
  const rowIcon = (key, Icon) => (acting === key ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />)

  const tabButton = (key, label, Icon) => <button
    onClick={() => setTab(key)}
    className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${tab === key ? 'border-primary text-primary' : 'border-transparent text-neutral-500 hover:text-secondary'}`}
  >
    <Icon className="h-4 w-4" />{label}
  </button>

  return <div className="min-h-full bg-neutral-50 p-4 sm:p-6">
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-secondary"><FileOutput className="h-6 w-6 text-primary" />Release Notes</h1>
        <p className="text-sm text-neutral-500">
          {canFulfil
            ? 'All part requests across the depot · you approve and sign'
            : canPrepare
              ? 'Every part request across the depot · you issue the parts'
              : canView
                ? 'Every part request across the depot — read only'
                : canViewTeam ? 'HM part requests and where they stand' : 'Your part requests and where they stand'} · SRS-INV-P01-F06
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {user?.role === 'admin' && <button onClick={() => setManagingReceivers(true)} className="inline-flex items-center gap-2 rounded-md border border-neutral-200 bg-white px-3 py-2.5 text-sm font-semibold text-secondary hover:bg-neutral-50"><Settings2 className="h-4 w-4" />Manage receivers</button>}
        {(!canView || canFulfil) && tab === 'notes' && <button onClick={() => setChoosing(true)} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-primary/90">
          <Plus className="h-4 w-4" />Request parts
        </button>}
      </div>
    </div>

    {receiversError && <p className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{receiversError}</p>}
    {actionError && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{actionError}</p>}
    {canManageItems && <div className="mb-5 flex gap-1 border-b border-neutral-200">
      {tabButton('notes', 'Release notes', FileOutput)}
      {tabButton('items', 'Items list', Boxes)}
    </div>}

    {tab === 'items' && canManageItems ? <ItemsCatalog /> : <>
      {(canView || canViewTeam) && <div className="mb-4 inline-flex rounded-md border border-neutral-200 bg-white p-0.5 text-sm font-semibold">
        {[['all', canViewTeam ? 'HM requests' : 'All requests'], ['mine', 'My requests']].map(([key, label]) => <button key={key} onClick={() => { setScope(key); setStatus('all'); setPage(1) }} className={`rounded px-4 py-2 ${scope === key ? 'bg-secondary text-white' : 'text-neutral-600 hover:bg-neutral-50'}`}>{label}</button>)}
      </div>}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {STATUS_CARDS.map(({ key, label, Icon, tone }) => <button
          key={key}
          onClick={() => setStatus(key)}
          className={`flex items-center gap-3 rounded-lg border bg-white p-3 text-left transition ${status === key ? 'border-primary shadow-sm ring-2 ring-primary/10' : 'border-neutral-200 hover:border-neutral-300'}`}
        >
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${tone}`}><Icon className="h-5 w-5" /></span>
          <span className="min-w-0">
            <strong className="block text-xl leading-tight text-secondary">{counts[key] || 0}</strong>
            <span className="block truncate text-xs text-neutral-500">{label}</span>
          </span>
        </button>)}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-64 flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-neutral-400" />
          <input className={`${inputClass} pl-9`} placeholder="Search PRN, trainset, work order, engineer, item or code…" value={search} onChange={e => setSearch(e.target.value)} />
        </label>
        <div className="flex rounded-md border border-neutral-200 bg-white p-0.5 text-xs font-semibold">
          {[['', 'All forms'], ['new', 'New parts'], ['rotable', 'Rotable']].map(([key, label]) => <button
            key={label}
            onClick={() => setKindFilter(key)}
            className={`rounded px-3 py-1.5 ${kindFilter === key ? 'bg-secondary text-white' : 'text-neutral-500 hover:text-secondary'}`}
          >{label}</button>)}
        </div>
        <div className="flex rounded-md border border-neutral-200 bg-white p-0.5 text-xs font-semibold">
          {[['', 'All departments'], ['pm', 'PM'], ['cm', 'CM'], ['hm', 'HM']].map(([key, label]) => <button
            key={label}
            onClick={() => setType(key)}
            className={`rounded px-3 py-1.5 ${type === key ? 'bg-secondary text-white' : 'text-neutral-500 hover:text-secondary'}`}
          >{label}</button>)}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-sm">
        <div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] uppercase tracking-wider text-neutral-500"><tr>
            {['Release note', 'Requested by', 'Job', 'Items', 'Status', 'Last update', ''].map(header =>
              <th key={header} className="px-3 py-3 text-left font-semibold">{header}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-neutral-100">
            {loading ? <tr><td colSpan="7" className="py-16 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" /></td></tr>
              : visible.length === 0 ? <tr><td colSpan="7" className="py-16 text-center text-neutral-400">
                <Inbox className="mx-auto mb-2 h-8 w-8 text-neutral-300" />
                {notes.length ? 'No release notes match these filters' : 'No release notes yet'}
              </td></tr>
                : visible.map(note => {
                  const items = activeItems(note)
                  return <tr key={note.id} onClick={() => open(note)} className="cursor-pointer transition hover:bg-primary/[0.03]">
                    <td className="px-3 py-3">
                      <strong className="block whitespace-nowrap font-mono text-sm text-primary">{note.prn_number}</strong>
                      <span className="text-xs text-neutral-500">{day(note.date)}</span>
                      {isRotable(note) && <span className="ml-1.5 rounded-full bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">Rotable</span>}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary/10 text-xs font-bold text-secondary">{initials(note.requested_by_name)}</span>
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-secondary">{note.requested_by_name || '—'}</span>
                          <span className="block max-w-[180px] truncate text-xs text-neutral-500">{note.requested_by_title || ''}</span>
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span className="block whitespace-nowrap font-medium text-secondary">{note.trainset_asset_name || <span className="text-neutral-300">No trainset</span>}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-neutral-500">
                        {note.work_order && <span className="whitespace-nowrap">{/^w\.?o\b/i.test(note.work_order) ? '' : 'WO '}{note.work_order}</span>}
                        {note.type && <span className="rounded bg-sky-50 px-1.5 py-0.5 font-bold uppercase text-sky-700">{note.type}</span>}
                        {note.plan_status && <span className={`rounded px-1.5 py-0.5 font-semibold ${note.plan_status === 'over_plan' ? 'bg-orange-50 text-orange-700' : 'bg-neutral-100 text-neutral-600'}`}>
                          {note.plan_status === 'over_plan' ? 'Over plan' : 'Plan'}
                        </span>}
                      </span>
                    </td>
                    <td className="max-w-[190px] px-3 py-3">
                      <span className="font-semibold text-secondary">{items.length} item{items.length === 1 ? '' : 's'}</span>
                      <span className="block truncate text-xs text-neutral-500" title={items.map(item => item.item_name).join(', ')}>
                        {items.slice(0, 2).map(item => item.item_name).join(', ')}{items.length > 2 ? ` +${items.length - 2}` : ''}
                      </span>
                      {[['pending', 'New items to approve'], ['approved', 'New items to issue']].map(([key, label]) => hasAddition(note, key)
                        && <span key={key} className={`mr-1 mt-1 inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusStyle[key]}`}>{label}</span>)}
                    </td>
                    <td className="px-3 py-3">
                      <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold ${statusStyle[note.status]}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${statusDot[note.status]}`} />{statusLabel[note.status]}
                      </span>
                      {['released', 'closed'].includes(note.status) && !note.approved_at && <span className="mt-1 block text-[11px] font-semibold text-amber-700">Approval pending</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs text-neutral-500" title={stamp(note.updated_at) || ''}>{ago(note.updated_at)}</td>
                    <td className="px-3 py-3" onClick={event => event.stopPropagation()}><div className="flex justify-end gap-1">
                      <button onClick={() => open(note)} className="rounded-md border border-neutral-200 px-2 py-1.5 text-xs font-semibold text-secondary hover:bg-neutral-100">
                        {scope === 'mine' || !canPrepare ? 'Track' : canFulfil ? 'Review' : 'Issue'}
                      </button>
                      {['approved', 'released', 'closed'].includes(note.status) && <button onClick={() => openBatches(note)} className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-neutral-200 px-2 py-1.5 text-xs font-semibold text-secondary hover:bg-neutral-100">{acting === `batches-${note.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5" />}{Number(note.created_by) === Number(user?.id) && additionsOpen(note) ? 'Add items' : 'Visit items'}</button>}
                      <button onClick={() => download(note)} title="Download Word" className="rounded-md border border-neutral-200 p-1.5 text-blue-700 hover:bg-blue-50">{rowIcon(`download-${note.id}`, Download)}</button>
                      <button onClick={() => duplicate(note)} title="Duplicate as a new request" aria-label={`Duplicate ${note.prn_number}`} className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-neutral-200 px-2 py-1.5 text-xs font-semibold text-primary hover:bg-blue-50">{acting === `duplicate-${note.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}Duplicate</button>
                      {note.status !== 'closed' && (canFulfil || note.created_by === user?.id) && <button onClick={() => remove(note)} title="Delete" className="rounded-md border border-neutral-200 p-1.5 text-red-600 hover:bg-red-50">{rowIcon(`delete-${note.id}`, Trash2)}</button>}
                    </div></td>
                  </tr>
                })}
          </tbody>
        </table></div>
        {shown.length > 0 && <div className="flex items-center justify-between border-t border-neutral-100 bg-neutral-50/60 px-4 py-2 text-xs text-neutral-500">
          <span>Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, shown.length)} of {shown.length}</span>
          {pages > 1 && <div className="flex items-center gap-1">
            <button disabled={page === 1} onClick={() => setPage(p => p - 1)} className="rounded border border-neutral-200 bg-white p-1 disabled:opacity-40" aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
            <span className="px-2">Page {page} of {pages}</span>
            <button disabled={page === pages} onClick={() => setPage(p => p + 1)} className="rounded border border-neutral-200 bg-white p-1 disabled:opacity-40" aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
          </div>}
        </div>}
      </div>
    </>}

    {choosing && <KindChooser
      onClose={() => setChoosing(false)}
      onPick={kind => { setChoosing(false); setNewKind(kind); setRequesting(null) }}
    />}
    {managingReceivers && <ReceiverManager receivers={receivers} onChanged={loadReceivers} onClose={() => setManagingReceivers(false)} />}
    {requesting !== undefined && <RequestModal
      note={requesting}
      kind={newKind}
      receivers={receivers}
      readOnly={(canView || canViewTeam) && !!requesting && requesting.created_by !== user?.id}
      onClose={() => setRequesting(undefined)}
      onSaved={() => { setRequesting(undefined); load() }}
    />}
    {duplicating && <RequestModal
      duplicateFrom={duplicating}
      receivers={receivers}
      onClose={() => setDuplicating(null)}
      onSaved={() => { setDuplicating(null); load() }}
    />}
    {batchNote && <BatchesModal initialNote={batchNote} canFulfil={canFulfil} canPrepare={canPrepare} user={user} receivers={receivers} onClose={() => setBatchNote(null)} onChanged={load} />}
    {fulfilling && <FulfilModal
      note={fulfilling}
      specialist={specialist}
      canFulfil={canFulfil}
      receivers={receivers}
      onClose={() => setFulfilling(null)}
      onSaved={() => { setFulfilling(null); load() }}
    />}
  </div>
}
