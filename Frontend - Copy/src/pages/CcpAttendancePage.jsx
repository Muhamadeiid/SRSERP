import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarDays, Check, ClipboardList, Loader2, RefreshCw, Save, Search, Wallet } from 'lucide-react'
import { attendanceService } from '../services/Attendanceservice'

const today = () => new Date().toISOString().slice(0, 10)
const days = value => Number(value || 0).toLocaleString('en', { maximumFractionDigits: 2 })
const timeValue = value => value ? String(value).slice(0, 5) : ''
const weeklyOffDayOn = (employee, date) => {
  const history = Array.isArray(employee?.weekly_off_day_history)
    ? employee.weekly_off_day_history
      .filter(entry => entry?.effective_from && entry.effective_from <= date)
      .sort((a, b) => b.effective_from.localeCompare(a.effective_from))
    : []
  const value = history.length ? history[0].weekly_off_day : employee?.weekly_off_day
  return value === null || value === undefined || value === '' ? null : Number(value)
}

export default function CcpAttendancePage() {
  const [view, setView] = useState('attendance')
  const [balances, setBalances] = useState(null)
  const [balancesLoading, setBalancesLoading] = useState(false)
  const [date, setDate] = useState(today())
  const [employees, setEmployees] = useState([])
  const [drafts, setDrafts] = useState({})
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState(null)
  const [dirtyIds, setDirtyIds] = useState([])
  const [bulkSaving, setBulkSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await attendanceService.getCcpDaily(date)
      const rows = response.data ?? []
      const selectedDay = new Date(`${date}T00:00:00`).getDay()
      setEmployees(rows)
      setDirtyIds([])
      setDrafts(Object.fromEntries(rows.map(employee => {
        const record = employee.attendance
        const isWeeklyOff = weeklyOffDayOn(employee, date) === selectedDay
        return [employee.id, {
          check_in: timeValue(record?.check_in),
          check_out: timeValue(record?.check_out),
          status: record?.status || (isWeeklyOff ? 'off' : 'present'),
          notes: record?.notes || '',
        }]
      })))
    } catch (requestError) {
      setEmployees([])
      setError(requestError?.response?.data?.message || 'Unable to load CCP attendance.')
    } finally {
      setLoading(false)
    }
  }, [date])

  useEffect(() => { load() }, [load])

  const loadBalances = useCallback(async () => {
    setBalancesLoading(true)
    setError('')
    try {
      const response = await attendanceService.getCcpLeaveBalances()
      setBalances(response.data ?? [])
    } catch (requestError) {
      setBalances([])
      setError(requestError?.response?.data?.message || 'Unable to load leave balances.')
    } finally {
      setBalancesLoading(false)
    }
  }, [])

  useEffect(() => {
    if (view === 'balances' && balances === null) loadBalances()
  }, [view, balances, loadBalances])

  const filteredBalances = useMemo(() => {
    const query = search.trim().toLowerCase()
    const rows = balances ?? []
    if (!query) return rows
    return rows.filter(employee => [employee.name, employee.arabic_name, employee.ibs_code, employee.position, employee.department, employee.work_location]
      .some(value => String(value ?? '').toLowerCase().includes(query)))
  }, [balances, search])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return employees
    return employees.filter(employee => [
      employee.name,
      employee.arabic_name,
      employee.ibs_code,
      employee.position,
      employee.department,
      employee.work_location,
    ].some(value => String(value ?? '').toLowerCase().includes(query)))
  }, [employees, search])

  const updateDraft = (employeeId, key, value) => {
    setDrafts(current => ({
      ...current,
      [employeeId]: key === 'status' && value === 'off'
        ? { ...current[employeeId], status: value, check_in: '', check_out: '' }
        : { ...current[employeeId], [key]: value },
    }))
    setDirtyIds(current => current.includes(employeeId) ? current : [...current, employeeId])
  }

  const parseTime = value => {
    const raw = String(value ?? '').trim()
    if (!raw) return ''
    const serial = Number(raw)
    if (!Number.isNaN(serial) && serial >= 0 && serial < 1) {
      const minutes = Math.round(serial * 24 * 60) % (24 * 60)
      return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
    }
    const match = raw.match(/^(\d{1,2})[:.](\d{2})(?:\s*(AM|PM))?$/i)
    if (!match) return ''
    let hour = Number(match[1])
    const minute = Number(match[2])
    const period = match[3]?.toUpperCase()
    if (period === 'PM' && hour < 12) hour += 12
    if (period === 'AM' && hour === 12) hour = 0
    if (hour > 23 || minute > 59) return ''
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  }

  const parseStatus = value => {
    const raw = String(value ?? '').trim().toLowerCase().replace(/\s+/g, '_')
    const aliases = {
      present: 'present',
      absent: 'absent',
      late: 'late',
      permission: 'permission',
      permit: 'permission',
      permission_leave: 'permission',
      off: 'off',
      day_off: 'off',
      dayoff: 'off',
    }
    return aliases[raw] || 'present'
  }

  const handleGridPaste = (event, startRow, startColumn) => {
    event.preventDefault()
    const rows = event.clipboardData.getData('text')
      .split(/\r?\n/)
      .map(line => line.split('\t'))
      .filter((row, index, all) => index < all.length - 1 || row.some(Boolean))
    if (!rows.length) return

    const columns = ['check_in', 'check_out', 'status', 'notes']
    const changed = []
    const nextDrafts = { ...drafts }

    rows.forEach((cells, rowOffset) => {
      const employee = filtered[startRow + rowOffset]
      if (!employee || employee.on_leave) return
      const rowDraft = { ...(nextDrafts[employee.id] || {}) }
      cells.forEach((cell, columnOffset) => {
        const key = columns[startColumn + columnOffset]
        if (!key) return
        if (key === 'check_in' || key === 'check_out') rowDraft[key] = parseTime(cell)
        else if (key === 'status') rowDraft[key] = parseStatus(cell)
        else rowDraft[key] = String(cell ?? '').trim()
      })
      nextDrafts[employee.id] = rowDraft
      changed.push(employee.id)
    })

    setDrafts(nextDrafts)
    setDirtyIds(current => [...new Set([...current, ...changed])])
    setMessage(`${changed.length} rows pasted into the table. Review, then click Save All.`)
  }

  const save = async employee => {
    const draft = drafts[employee.id] || {}
    const status = parseStatus(draft.status)
    const checkIn = parseTime(draft.check_in)
    const checkOut = parseTime(draft.check_out)
    // During an active shift CCP may save only Check In, then add Check Out later.
    const needsTimes = ['present', 'late', 'permission'].includes(status)
    if (needsTimes && !checkIn && !checkOut) {
      setError(`${employee.name}: enter Check In or Check Out for ${status} status.`)
      setMessage('')
      return
    }
    setSavingId(employee.id)
    setError('')
    setMessage('')
    try {
      const response = await attendanceService.saveCcpDaily({
        employee_id: employee.id,
        date,
        ...draft,
        check_in: checkIn,
        check_out: checkOut,
        status,
      })
      const savedRecord = response?.data ?? null
      // Sync both employees + drafts from the persisted record so the row shows
      // the normalized values that hit the database (and does not blank out).
      if (savedRecord) {
        setEmployees(current => current.map(e =>
          e.id === employee.id ? { ...e, attendance: savedRecord } : e
        ))
        setDrafts(current => ({
          ...current,
          [employee.id]: {
            check_in: timeValue(savedRecord.check_in),
            check_out: timeValue(savedRecord.check_out),
            status: savedRecord.status || 'present',
            notes: savedRecord.notes || '',
          },
        }))
      }
      setMessage(`${employee.name} saved successfully.`)
      setDirtyIds(current => current.filter(id => id !== employee.id))
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'Unable to save attendance.')
    } finally {
      setSavingId(null)
    }
  }

  const saveAll = async () => {
    if (!dirtyIds.length) return
    const rows = dirtyIds.map(employeeId => {
      const draft = drafts[employeeId] || {}
      return {
        employee_id: employeeId,
        ...draft,
        check_in: parseTime(draft.check_in),
        check_out: parseTime(draft.check_out),
        status: parseStatus(draft.status),
      }
    })
    const incomplete = rows.filter(r =>
      ['present', 'late', 'permission'].includes(r.status) && !r.check_in && !r.check_out
    )
    if (incomplete.length) {
      const names = incomplete
        .map(r => employees.find(e => e.id === r.employee_id)?.name || `#${r.employee_id}`)
        .slice(0, 3)
        .join(', ')
      const extra = incomplete.length > 3 ? ` and ${incomplete.length - 3} more` : ''
      setError(`Enter Check In or Check Out for ${names}${extra}.`)
      setMessage('')
      return
    }
    setBulkSaving(true)
    setError('')
    setMessage('')
    try {
      const result = await attendanceService.saveCcpDailyBulk({ date, rows })
      setMessage(result.message || `${dirtyIds.length} attendance records saved.`)
      await load()
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'Unable to save attendance.')
    } finally {
      setBulkSaving(false)
    }
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-secondary-700">{view === 'attendance' ? 'CCP Daily Attendance' : 'Team Leave Balances'}</h1>
          <p className="mt-0.5 text-sm text-neutral-400">CM Intervention and Mainline employees only</p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-1">
          {[['attendance', 'Daily Attendance', ClipboardList], ['balances', 'Leave Balances', Wallet]].map(([key, label, Icon]) => (
            <button key={key} type="button" onClick={() => setView(key)} aria-pressed={view === key}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-bold ${view === key ? 'bg-primary text-white' : 'text-neutral-500 hover:bg-neutral-100'}`}>
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
        {view === 'balances' ? (
          <button type="button" onClick={loadBalances} disabled={balancesLoading} title="Refresh" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-600 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${balancesLoading ? 'animate-spin' : ''}`} />
          </button>
        ) : (
        <div className="flex items-center gap-2">
          <button type="button" onClick={saveAll} disabled={!dirtyIds.length || bulkSaving} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-bold text-white disabled:opacity-40">
            {bulkSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save All ({dirtyIds.length})
          </button>
          <button type="button" onClick={load} disabled={loading} title="Refresh" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-600 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-y border-neutral-200 bg-white px-4 py-3">
        {view === 'attendance' && <label className="flex items-center gap-2 text-sm font-bold text-secondary-700">
          <CalendarDays className="h-4 w-4 text-primary" />
          <input
            type="date"
            value={date}
            onChange={event => setDate(event.target.value)}
            className="h-9 rounded-lg border border-neutral-200 px-3 font-semibold outline-none focus:border-primary"
          />
        </label>}
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search employee..."
            className="h-9 w-full rounded-lg border border-neutral-200 pl-9 pr-3 text-sm outline-none focus:border-primary"
          />
        </div>
        <span className="text-xs font-bold text-neutral-400">{view === 'attendance' ? filtered.length : filteredBalances.length} employees</span>
      </div>

      {error && <div className="border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-600">{error}</div>}
      {message && <div className="flex items-center gap-2 border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-700"><Check className="h-4 w-4" />{message}</div>}

      {view === 'balances' ? (
        <div className="overflow-x-auto border border-neutral-300 bg-white">
          <table className="w-full min-w-[820px] table-fixed border-collapse text-sm">
            <thead className="bg-neutral-50 text-[11px] uppercase text-neutral-500">
              <tr>
                <th className="w-[290px] px-4 py-3 text-left">Employee</th>
                <th className="w-[140px] px-3 py-3 text-left">Location</th>
                <th className="px-3 py-3 text-center">Annual</th>
                <th className="px-3 py-3 text-center">Casual</th>
                <th className="px-3 py-3 text-center">Sick</th>
                <th className="w-[150px] px-3 py-3 text-center">Waiting approval</th>
              </tr>
            </thead>
            <tbody>
              {filteredBalances.map(employee => {
                const balance = employee.balance ?? {}
                const cell = (remaining, total) => (
                  <td className="border border-neutral-200 px-3 py-2 text-center">
                    <span className={`text-base font-extrabold ${remaining <= 0 ? 'text-red-600' : 'text-secondary-700'}`}>{days(remaining)}</span>
                    <span className="text-xs text-neutral-400"> / {days(total)}</span>
                  </td>
                )
                return (
                  <tr key={employee.id} className="hover:bg-blue-50/30">
                    <td className="border border-neutral-200 px-4 py-2">
                      <p className="truncate font-bold text-secondary-700">{employee.name}</p>
                      <p className="truncate text-xs text-neutral-400">{employee.position} · {employee.department}</p>
                    </td>
                    <td className="border border-neutral-200 px-3 py-2 font-semibold text-neutral-600">{employee.work_location || '-'}</td>
                    {cell(balance.annual_remaining, balance.annual_total)}
                    {cell(balance.casual_remaining, balance.casual_total)}
                    {cell(balance.sick_remaining, balance.sick_total)}
                    <td className="border border-neutral-200 px-3 py-2 text-center text-neutral-600">{balance.pending_days > 0 ? `${days(balance.pending_days)} day(s)` : '-'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!balancesLoading && balances !== null && filteredBalances.length === 0 && <div className="py-16 text-center text-sm font-semibold text-neutral-400">No eligible employees found.</div>}
          {balancesLoading && <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>}
          <p className="border-t border-neutral-200 px-4 py-2 text-[11px] text-neutral-400">Days each employee can still take. Casual leave also counts against the annual days; days in requests waiting for approval are already taken off.</p>
        </div>
      ) : (
      <div className="overflow-x-auto border border-neutral-300 bg-white">
        <table className="w-full min-w-[980px] table-fixed border-collapse text-sm">
          <thead className="bg-neutral-50 text-[11px] uppercase text-neutral-500">
            <tr>
              <th className="w-[270px] px-4 py-3 text-left">Employee</th>
              <th className="w-[150px] px-3 py-3 text-left">Location</th>
              <th className="w-[130px] px-3 py-3 text-left">Check In</th>
              <th className="w-[130px] px-3 py-3 text-left">Check Out</th>
              <th className="w-[160px] px-3 py-3 text-left">Status</th>
              <th className="px-3 py-3 text-left">Notes</th>
              <th className="w-[70px] px-3 py-3" />
            </tr>
          </thead>
          <tbody>
            {filtered.map((employee, rowIndex) => {
              const draft = drafts[employee.id] ?? {}
              const disabled = employee.on_leave || savingId === employee.id
              return (
                <tr key={employee.id} className={employee.on_leave ? 'bg-violet-50/60' : 'hover:bg-blue-50/30'}>
                  <td className="border border-neutral-200 px-4 py-2">
                    <p className="truncate font-bold text-secondary-700">{employee.name}</p>
                    <p className="truncate text-xs text-neutral-400">{employee.position} · {employee.department}</p>
                  </td>
                  <td className="border border-neutral-200 px-3 py-2 font-semibold text-neutral-600">{employee.work_location || '-'}</td>
                  <td className="border border-neutral-200 p-0" onPaste={event => handleGridPaste(event, rowIndex, 0)}>
                    <input type="text" inputMode="numeric" placeholder="08:00" value={draft.check_in || ''} disabled={disabled} onChange={e => updateDraft(employee.id, 'check_in', e.target.value)} onBlur={e => updateDraft(employee.id, 'check_in', parseTime(e.target.value))} className="h-10 w-full border-0 bg-transparent px-3 outline-none focus:bg-blue-50 disabled:bg-neutral-100" />
                  </td>
                  <td className="border border-neutral-200 p-0" onPaste={event => handleGridPaste(event, rowIndex, 1)}>
                    <input type="text" inputMode="numeric" placeholder="17:00" value={draft.check_out || ''} disabled={disabled} onChange={e => updateDraft(employee.id, 'check_out', e.target.value)} onBlur={e => updateDraft(employee.id, 'check_out', parseTime(e.target.value))} className="h-10 w-full border-0 bg-transparent px-3 outline-none focus:bg-blue-50 disabled:bg-neutral-100" />
                  </td>
                  <td className="border border-neutral-200 p-0" onPaste={event => handleGridPaste(event, rowIndex, 2)}>
                    {employee.on_leave ? (
                      <span className="mx-3 inline-flex rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-700">On Leave</span>
                    ) : (
                      <select value={draft.status || 'present'} onChange={e => updateDraft(employee.id, 'status', e.target.value)} className="h-10 w-full border-0 bg-transparent px-2 outline-none focus:bg-blue-50">
                        <option value="present">Present</option>
                        <option value="absent">Absent</option>
                        <option value="late">Late</option>
                        <option value="permission">Permission</option>
                        <option value="off">Day Off</option>
                      </select>
                    )}
                  </td>
                  <td className="border border-neutral-200 p-0" onPaste={event => handleGridPaste(event, rowIndex, 3)}><input value={draft.notes || ''} disabled={disabled} onChange={e => updateDraft(employee.id, 'notes', e.target.value)} placeholder="Optional" className="h-10 w-full border-0 bg-transparent px-3 outline-none focus:bg-blue-50 disabled:bg-neutral-100" /></td>
                  <td className="border border-neutral-200 px-3 py-2 text-center">
                    <button type="button" onClick={() => save(employee)} disabled={disabled} title="Save attendance" className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-white disabled:opacity-30">
                      {savingId === employee.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!loading && filtered.length === 0 && <div className="py-16 text-center text-sm font-semibold text-neutral-400">No eligible employees found.</div>}
        {loading && <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>}
      </div>
      )}
    </div>
  )
}
