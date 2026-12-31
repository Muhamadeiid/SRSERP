import { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useSelector } from 'react-redux'
import {
  Printer, CheckCircle, XCircle, AlertCircle, Ban,
  Loader2, Search, Bell, X, Eye, Clock, Calendar, RefreshCw, CalendarClock, Download, ArchiveRestore,
  UploadCloud, Trash2, Paperclip, FileText, ChevronDown, ArrowUpDown, ArrowUp, ArrowDown
} from 'lucide-react'
import { getEmployees, getEmployeeFormProfile, searchEmployees, getDepotManager } from '../services/employeeService'
import { useLookups } from '../hooks/useLookups'
import {
  getLeaveRequests, getLeaveRequest, createLeaveRequest,
  managerApproveLeave, hrApproveLeave, approveLeave, rejectLeave, cancelLeave, rescheduleLeave,
  approveLeaveCancellation, cancelApprovedLeave, rejectLeaveCancellation, getLeaveMedicalAttachment,
  requestLeaveAmendment, approveLeaveAmendment, rejectLeaveAmendment,
  updateLeaveTrackingNo, archiveLeaveRequest, unarchiveLeaveRequest, updateLeaveDetails,
} from '../services/leaveService'
import { getSettings } from '../services/settingsService'
import UserAvatar from '../components/profile/UserAvatar'

// ── constants ─────────────────────────────────────────────────
const HR_OFFICER = 'Hazem Khaled'
const DEPOT_MGR  = 'Mohamed Awaad'

const DEPT_LABEL = {
  cm:              'CM',
  hm:              'HM',
  pm:              'PM',
  warranty:        'Warranty',
  cm_intervention: 'CM (Intervention)',
  admin:           'Admin',
}

const unwrapData = (res) => res?.data ?? res
const deptValue = (emp) => {
  const dept = emp?.department
  if (typeof dept === 'object' && dept !== null) {
    return dept.name ?? dept.label ?? dept.title ?? dept.value ?? ''
  }
  return emp?.department_label ?? emp?.department_name ?? dept ?? ''
}
const deptLabel = (emp) => {
  const value = deptValue(emp)
  return DEPT_LABEL[value] ?? value
}

async function generateRequestWord(req, options) {
  if (req.type === 'lrf') {
    const { generateLRF } = await import('../utils/generateLRF')
    return generateLRF(req, options)
  }

  const { generateOTR } = await import('../utils/generateOTR')
  return generateOTR(req, options)
}

async function fetchRequestDetails(req) {
  if (!req?.id) return req
  const response = await getLeaveRequest(req.id)
  return response?.data ?? req
}

async function downloadRequestWord(req) {
  return generateRequestWord(await fetchRequestDetails(req))
}

// docx-preview lays the form out with browser rules, which differ from Word's in
// three ways that made the printed form taller than the downloaded file:
//  - tables auto-size their columns instead of using the widths in the file
//  - a paragraph's line box uses the page's 16px font instead of its runs' size
//  - a row's "at least" height excludes the cell's top/bottom margins in Word
//    (an "exact" row only adds the top margin), but docx-preview treats every
//    row height as the full box, so the height rule is read from the file itself
async function readRowHeightRules(blob) {
  try {
    const { default: JSZip } = await import('jszip')
    const xml = await (await JSZip.loadAsync(blob)).file('word/document.xml').async('string')
    const rules = []
    const rowStart = /<w:tr[\s>]/g
    let match
    while ((match = rowStart.exec(xml))) {
      const firstCell = xml.indexOf('<w:tc', match.index)
      const rowProps = xml.slice(match.index, firstCell === -1 ? undefined : firstCell)
      rules.push(rowProps.match(/<w:trHeight[^>]*w:hRule="(\w+)"/)?.[1] ?? 'atLeast')
    }
    return rules
  } catch {
    return []
  }
}

function matchWordLayout(section, rowRules = []) {
  section.querySelectorAll('table').forEach((table) => {
    table.style.tableLayout = 'fixed'
  })
  section.querySelectorAll('p').forEach((paragraph) => {
    const sizes = Array.from(paragraph.querySelectorAll('span'))
      .map((span) => parseFloat(span.style.fontSize))
      .filter(Boolean)
    const size = sizes.length ? Math.max(...sizes) : 10
    paragraph.style.fontSize = `${size}pt`
    // Absolute line height, like Word's single spacing for Arial (1.15 em). A
    // relative value grows when Arabic text falls back to a taller font.
    paragraph.style.lineHeight = `${(size * 1.15).toFixed(2)}pt`
    // The forms use one right-aligned tab stop (Arabic heading 100 twips before
    // the right margin). docx-preview prints the tab as a plain space instead.
    const tab = Array.from(paragraph.children).find((child) => child.textContent === '\t')
    if (tab) {
      Object.assign(paragraph.style, { display: 'flex', alignItems: 'flex-start', paddingRight: '5pt' })
      tab.textContent = ''
      tab.style.flex = '1'
    }
  })
  // Arabic runs fall back to a font with a different baseline, which makes a
  // one-line paragraph taller than its line height. Pin such lines to one line
  // height (text keeps its baseline; glyphs may overhang, as they do in Word).
  section.querySelectorAll('p').forEach((paragraph) => {
    const lineHeightPx = parseFloat(paragraph.style.lineHeight) / 0.75
    const actual = paragraph.getBoundingClientRect().height
    if (actual > lineHeightPx && actual < lineHeightPx * 1.5) {
      paragraph.style.height = `${paragraph.style.lineHeight}`
      paragraph.style.overflow = 'visible'
    }
  })

  // The browser draws a 0.5pt cell border as a whole pixel (0.75pt), so every row
  // grows a little and the drift adds up down the page. Take it back from the
  // cell's bottom margin.
  section.querySelectorAll('td').forEach((cell) => {
    const specified = parseFloat(cell.style.borderTopWidth) || parseFloat(cell.style.borderBottomWidth)
    if (!specified || !/pt$/.test(cell.style.borderTopWidth || cell.style.borderBottomWidth)) return
    const view = cell.ownerDocument.defaultView
    const style = view.getComputedStyle(cell)
    const drawnPt = parseFloat(style.borderBottomWidth) * 0.75
    const excess = drawnPt - specified
    const padding = parseFloat(style.paddingBottom) * 0.75
    if (excess > 0 && padding > excess) cell.style.paddingBottom = `${(padding - excess).toFixed(2)}pt`
  })

  // Height rules are read from document.xml, which holds the body rows only; the
  // header and footer tables live in their own parts and are all "at least" rows
  const bodyRows = Array.from((section.querySelector(':scope > article') ?? section).querySelectorAll('tr'))
  const rulesMatch = rowRules.length === bodyRows.length
  section.querySelectorAll('tr').forEach((row) => {
    const index = bodyRows.indexOf(row)
    const height = parseFloat(row.style.height)
    if (!height || !row.cells.length) return
    const view = row.ownerDocument.defaultView
    // Use the largest cell margins: docx-preview's placeholder cells for merged
    // rows carry none
    const margins = Array.from(row.cells).map((cell) => {
      const style = view.getComputedStyle(cell)
      return { top: parseFloat(style.paddingTop), bottom: parseFloat(style.paddingBottom), border: parseFloat(style.borderTopWidth) }
    })
    const top = Math.max(...margins.map((m) => m.top))
    const bottom = Math.max(...margins.map((m) => m.bottom))
    const border = Math.max(...margins.map((m) => m.border))
    const exact = rulesMatch && index !== -1 && rowRules[index] === 'exact'
    const extraPx = exact ? top : top + bottom + border
    row.style.height = `${height + extraPx * 0.75}pt`
  })
}

async function printRequestWord(req) {
  // The form is rendered in a hidden frame, laid out to match Word, and that frame
  // is printed directly: text stays vector and nothing is re-drawn as an image.
  // (Printing a pop-up on a timer used to catch the page before layout finished
  // and spill it onto two pages; html2canvas also shifted text onto cell borders.)
  document.querySelectorAll('iframe[data-request-print]').forEach((old) => old.remove())
  const printFrame = document.createElement('iframe')
  printFrame.setAttribute('data-request-print', '')
  printFrame.setAttribute('aria-hidden', 'true')
  Object.assign(printFrame.style, {
    position: 'fixed', left: '-10000px', top: '0', width: '210mm', height: '297mm', border: '0',
  })
  document.body.appendChild(printFrame)
  const printDocument = printFrame.contentDocument
  printDocument.open()
  printDocument.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>')
  printDocument.close()

  try {
    const [fullRequest, { renderAsync: renderWordDocument }] = await Promise.all([
      fetchRequestDetails(req),
      import('docx-preview'),
    ])
    const blob = await generateRequestWord(fullRequest, { download: false })

    printDocument.title = req.tracking_no || (req.type === 'lrf' ? 'Leave Request' : 'Overtime Request')
    printDocument.body.innerHTML = '<div id="word-print-root"></div>'
    const style = printDocument.createElement('style')
    style.textContent = `
      @page { size: A4 portrait; margin: 0; }
      html, body {
        margin: 0;
        padding: 0;
        background: #fff;
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
      }
      .docx-wrapper { background: #fff !important; padding: 0 !important; }
      .docx-wrapper > section.docx { margin: 0 !important; box-shadow: none !important; }
      @media print {
        /* exactly one sheet: never let rounding start a blank second page */
        html, body, #word-print-root { width: 210mm; height: 297mm; overflow: hidden; }
      }
    `

    await renderWordDocument(
      blob,
      printDocument.getElementById('word-print-root'),
      printDocument.head,
      {
        inWrapper: true,
        breakPages: false,
        renderHeaders: true,
        renderFooters: true,
        useBase64URL: true,
      },
    )
    // docx-preview empties the style container before rendering, so the page
    // rules must be added afterwards or the printer falls back to Letter/margins
    printDocument.head.appendChild(style)

    await printDocument.fonts?.ready
    await Promise.all(
      Array.from(printDocument.images)
        .filter((image) => !image.complete)
        .map((image) => new Promise((resolve) => {
          image.addEventListener('load', resolve, { once: true })
          image.addEventListener('error', resolve, { once: true })
        })),
    )
    const nextFrame = () => new Promise((resolve) => printFrame.contentWindow.requestAnimationFrame(() => printFrame.contentWindow.requestAnimationFrame(resolve)))
    await nextFrame()

    const section = printDocument.querySelector('.docx-wrapper > section.docx')
    if (!section) throw new Error('Unable to render the form for printing.')

    matchWordLayout(section, await readRowHeightRules(blob))
    await nextFrame()

    // A form with unusually long text can still exceed one sheet: shrink it to fit
    const sheetHeightPx = (297 / 25.4) * 96
    if (section.scrollHeight > sheetHeightPx + 1) {
      section.style.zoom = String(sheetHeightPx / section.scrollHeight)
      await nextFrame()
    }

    const cleanup = () => printFrame.remove()
    printFrame.contentWindow.addEventListener('afterprint', () => setTimeout(cleanup, 500), { once: true })
    setTimeout(cleanup, 10 * 60 * 1000)
    printFrame.contentWindow.focus()
    printFrame.contentWindow.print()
  } catch (error) {
    printFrame.remove()
    alert(error?.message || 'Unable to prepare the form for printing.')
  }
}

const INP = 'w-full px-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/10 transition-all'
const LBL = 'block text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1'

// ── helpers ───────────────────────────────────────────────────
const diffDays  = (s, e) => (!s || !e) ? 0 : Math.max(0, Math.round((new Date(e) - new Date(s)) / 86400000) + 1)
// OTR: 30 minutes or more counts as a full hour.
const diffHours = (s, e) => {
  if (!s || !e) return 0
  const [sh, sm] = s.split(':').map(Number)
  const [eh, em] = e.split(':').map(Number)
  let m = (eh * 60 + em) - (sh * 60 + sm)
  if (m < 0) m += 24 * 60   // crosses midnight (e.g. 23:00 → 02:00)
  return m === 0 ? 0 : Math.round(m / 60)
}
const displayOvertimeHours = value => {
  const hours = Number(value)
  return Number.isFinite(hours) ? Math.round(hours) : 0
}
// Early leave uses fixed company bands, not proportional fractions.
const normalizeTime = (value) => {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  const m = raw.match(/^(\d{1,2})(?::?(\d{2}))?(?::\d{2})?$/)
  if (!m) return raw
  const h = Math.min(23, Math.max(0, parseInt(m[1], 10)))
  const min = Math.min(59, Math.max(0, parseInt(m[2] ?? '0', 10)))
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}
const earlyDays = (from, to) => {
  const start = normalizeTime(from)
  const end = normalizeTime(to)
  if (!start || !end) return ''
  const [fh, fm] = start.split(':').map(Number)
  const [th, tm] = end.split(':').map(Number)
  let mins = (th * 60 + tm) - (fh * 60 + fm)
  if (mins <= 0) mins += 24 * 60
  if (mins <= 0) return ''
  if (mins <= 120) return '0.25'
  if (mins <= 240) return '0.5'
  if (mins <= 360) return '0.75'
  return ''
}
const isoWeek = date => {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7))
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7)
}
const isEmployeeWorkingDay = (date, form, policy = {}) => {
  const day = date.getDay()
  const department = String(form.department || '').toLowerCase()
  const intervention = ['intervention', 'cm_intervention'].includes(department)
  if (intervention) {
    return form.weekly_off_day === null || form.weekly_off_day === undefined || form.weekly_off_day === ''
      ? true
      : day !== Number(form.weekly_off_day)
  }

  const regularOffDay = Number(policy.attendance_regular_weekly_off_day ?? 5)
  if (day === regularOffDay) return false
  if (day === 6 && String(policy.attendance_saturday_rotation_enabled ?? '1') === '1') {
    const evenWeek = isoWeek(date) % 2 === 0
    const groupAOffEven = String(policy.attendance_group_a_off_even_week ?? '1') === '1'
    if (form.saturday_group === 'A') return !(evenWeek === groupAOffEven)
    if (form.saturday_group === 'B') return evenWeek === groupAOffEven
    return false
  }
  return true
}
const workingDays = (start, end, form, policy) => {
  if (!start || !end) return 0
  const cursor = new Date(`${start}T00:00:00`)
  const last = new Date(`${end}T00:00:00`)
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(last.getTime()) || last < cursor) return 0
  let count = 0
  while (cursor <= last) {
    if (isEmployeeWorkingDay(cursor, form, policy)) count++
    cursor.setDate(cursor.getDate() + 1)
  }
  return count
}
const lrfDays = (form, policy = {}) => form.leave_type === 'early'
  ? parseFloat(earlyDays(form.early_from, form.early_to) || 0)
  : workingDays(form.start_date, form.end_date, form, policy)
const formatBalance = (value) => {
  if (value === null || value === undefined || value === '') return ''
  const n = parseFloat(value)
  return Number.isFinite(n) ? n.toFixed(2).replace(/\.?0+$/, '') : value
}
const formatBalanceDisplay = (data = {}) => {
  const total = formatBalance(data.available_balance)
  const casual = formatBalance(data.casual_available_balance)
  if (!total) return ''
  return casual ? `${total} (${casual} Casual)` : total
}
const formatDocumentBalance = (data = {}) => formatBalance(
  data.document_available_balance ?? data.available_balance
)
const twoName = (n) => n?.trim().split(/\s+/).slice(0, 2).join(' ') ?? ''
const lrfTwoNameData = (d = {}) => ({
  ...d,
  // Company-paid is intentionally rendered using the existing Word choices:
  // Annual Leave + Paid. The original company_paid flag remains in storage.
  leave_type: d.company_paid ? 'annual' : d.leave_type,
  paid: d.company_paid ? true : d.paid,
  employee_name: twoName(d.employee_name),
  alternate_employee_name: twoName(d.alternate_employee_name),
  direct_manager_name: twoName(d.direct_manager_name),
  manager_approver: d.manager_approver ? { ...d.manager_approver, name: twoName(d.manager_approver.name) } : d.manager_approver,
  hr_approver: d.hr_approver ? { ...d.hr_approver, name: twoName(d.hr_approver.name) } : d.hr_approver,
  approver: d.approver ? { ...d.approver, name: twoName(d.approver.name) } : d.approver,
})
const depotManagerNameFor = (request) => {
  const parties = request?.signature_parties || request?.signatureParties || {}
  const depotParty = parties.depot_manager || parties.depotManager
  const approvedDepotName = request?.approver?.role === 'depot_manager' ? request.approver.name : ''
  return twoName(depotParty?.name || request?.depot_manager_name || approvedDepotName || DEPOT_MGR)
}
const fmtDate   = d => d ? new Date(d).toLocaleDateString('en-GB', { weekday:'long', day:'numeric', month:'long', year:'numeric' }) : ''
const fmtShort  = d => d ? new Date(d).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }) : '—'
const fmtDateTime = d => d ? new Date(d).toLocaleString('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
}) : '—'
const fmtDays   = d => d != null ? +parseFloat(d) : d
const DEFAULT_OTR_RESULT_OPTIONS = ['Task is done', 'Task is still pending']
const DEFAULT_LEAVE_PURPOSE_OPTIONS = ['Sick | مرضي', 'Personal matter | أمر شخصي']
const parseConfiguredOptions = (value, fallback) => {
  if (!value) return fallback
  try {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed)) {
      const options = parsed.map(v => String(v).trim()).filter(Boolean)
      return options.length ? options : fallback
    }
  } catch { /* settings are normally saved one option per line */ }
  const options = String(value).split(/\r?\n/).map(v => v.trim()).filter(Boolean)
  return options.length ? options : fallback
}
const splitPurposeOption = (option) => {
  const [value, ...arabic] = String(option).split('|')
  return { value: value.trim(), ar: arabic.join('|').trim() }
}
function useConfiguredOptions(key, fallback) {
  const [options, setOptions] = useState(fallback)
  useEffect(() => {
    getSettings()
      .then(r => setOptions(parseConfiguredOptions(r.data?.[key], fallback)))
      .catch(() => setOptions(fallback))
  }, [key, fallback])
  return options
}
const today     = () => new Date().toISOString().slice(0, 10)
const pad2      = n => String(n).padStart(2, '0')
const dateString = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
const currentMonthRange = () => {
  const d = new Date()
  const first = new Date(d.getFullYear(), d.getMonth(), 1)
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0)
  return { from: dateString(first), to: dateString(last) }
}
const historyRange = (period) => {
  if (period === 'all') return {}
  if (period === 'current_month') return currentMonthRange()
  const days = { last_30: 30, last_90: 90, last_year: 365 }[period] ?? 30
  const from = new Date()
  from.setDate(from.getDate() - days)
  return { from: dateString(from), to: today() }
}

// ── status badge ──────────────────────────────────────────────
function StatusBadge({ status }) {
  const cfg = {
    pending:          { label: 'Pending',          cls: 'bg-amber-50 text-amber-600 border-amber-200',     Icon: AlertCircle  },
    manager_approved: { label: 'Manager Approved', cls: 'bg-blue-50 text-blue-600 border-blue-200',        Icon: CheckCircle  },
    hr_approved:      { label: 'HR Approved',      cls: 'bg-purple-50 text-purple-600 border-purple-200',  Icon: CheckCircle  },
    approved:         { label: 'Approved',         cls: 'bg-green-50 text-green-600 border-green-200',     Icon: CheckCircle  },
    rejected:         { label: 'Rejected',         cls: 'bg-red-50 text-red-600 border-red-200',           Icon: XCircle      },
    cancelled:        { label: 'Cancelled',        cls: 'bg-neutral-100 text-neutral-500 border-neutral-200', Icon: Ban       },
    cancellation_pending: { label: 'Cancellation Pending', cls: 'bg-amber-50 text-amber-700 border-amber-200', Icon: Clock },
    amendment_pending: { label: 'Amendment Pending', cls: 'bg-blue-50 text-blue-700 border-blue-200', Icon: Clock },
    rescheduled:      { label: 'Reschedule',       cls: 'bg-amber-50 text-amber-600 border-amber-200',     Icon: CalendarClock},
  }[status] ?? { label: status, cls: 'bg-neutral-100 text-neutral-500 border-neutral-200', Icon: Clock }
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${cfg.cls}`}>
      <cfg.Icon className="w-3 h-3" />{cfg.label}
    </span>
  )
}

const REQUEST_GRID = 'grid w-full min-w-[1140px] grid-cols-[minmax(170px,1.3fr)_minmax(170px,1.3fr)_130px_90px_150px_270px] items-center gap-3'

const REQUEST_COLUMNS = [
  ['employee', 'Employee'], ['request', 'Request Type'], ['date', 'Date'],
  ['amount', 'Days / Hours'], ['status', 'Status'],
]

function requestSortValue(request, key) {
  switch (key) {
    case 'employee': return request.employee_name || ''
    case 'request': return request.type === 'lrf' ? `${request.leave_type || ''} Leave` : 'Overtime Request'
    case 'date': return request.type === 'lrf' ? request.start_date || '' : request.ot_date || ''
    case 'amount': return Number(request.type === 'lrf' ? request.days : request.hours) || 0
    case 'status': return request.status || ''
    default: return ''
  }
}

function sortRequests(requests, sort) {
  if (!sort.key) return requests
  return [...requests].sort((left, right) => {
    const a = requestSortValue(left, sort.key)
    const b = requestSortValue(right, sort.key)
    const comparison = typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
    return (sort.direction === 'desc' ? -1 : 1) * comparison
  })
}

function RequestTableHeader({ sort, onSort }) {
  return (
    <div className="border-b border-neutral-200 bg-primary/5">
      <div className={`${REQUEST_GRID} px-4 py-2.5 text-[10px] font-bold uppercase tracking-wide text-neutral-500 sm:px-6`}>
        {REQUEST_COLUMNS.map(([key, label]) => {
          const active = sort?.key === key
          const SortIcon = active ? (sort.direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
          return <span key={key} role="columnheader" aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
            <button type="button" onClick={() => onSort(key)} className="flex items-center gap-1.5 text-left hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" title={`Sort by ${label}`}>
              {label}<SortIcon className="h-3 w-3 shrink-0" />
            </button>
          </span>
        })}
        <span className="text-center">Actions</span>
      </div>
    </div>
  )
}

function RequestSummaryCard({ label, value, total, tone }) {
  const percent = total ? Math.round((value / total) * 100) : 0
  const colors = {
    total: ['text-violet-600', 'stroke-violet-500'],
    pending: ['text-amber-600', 'stroke-amber-500'],
    approved: ['text-emerald-600', 'stroke-emerald-500'],
    rejected: ['text-red-600', 'stroke-red-500'],
  }[tone]
  const circumference = 100
  return (
    <div className="flex min-h-[88px] items-center gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-3 shadow-sm">
      <div className="relative grid h-12 w-12 shrink-0 place-items-center">
        <svg viewBox="0 0 36 36" className="h-12 w-12 -rotate-90" aria-hidden="true">
          <circle cx="18" cy="18" r="15.9" fill="none" strokeWidth="3" className="stroke-neutral-100" />
          <circle cx="18" cy="18" r="15.9" fill="none" strokeWidth="3" strokeDasharray={`${percent} ${circumference - percent}`} strokeLinecap="round" className={colors[1]} />
        </svg>
        <span className="absolute text-[10px] font-bold text-secondary-700">{percent}%</span>
      </div>
      <div className="min-w-0"><p className="text-xs font-bold text-secondary-700">{label}</p><p className={`mt-1 text-xl font-extrabold ${colors[0]}`}>{value}</p></div>
    </div>
  )
}

// ── employee autocomplete ─────────────────────────────────────
function EmployeeSearch({ onSelect, initialName = '', onInputChange }) {
  const [q, setQ]           = useState(initialName)
  const [results, setResults] = useState([])
  const [open, setOpen]     = useState(false)
  const [busy, setBusy]     = useState(false)
  const ref = useRef()

  useEffect(() => {
    const handler = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  useEffect(() => {
    if (!q || q.length < 2) { setResults([]); return }
    setBusy(true)
    searchEmployees(q)
      .then(r => setResults(Array.isArray(r) ? r : (r.data ?? [])))
      .catch(() => setResults([]))
      .finally(() => setBusy(false))
  }, [q])

  return (
    <div className="relative" ref={ref}>
      <div className="relative">
        <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-neutral-300 pointer-events-none" />
        <input
          value={q}
          onChange={e => { setQ(e.target.value); onInputChange?.(e.target.value); setOpen(true) }}
          onFocus={() => q.length >= 2 && setOpen(true)}
          placeholder="Search employee name…"
          className={INP + ' pl-8'}
        />
        {busy && <Loader2 className="absolute right-3 top-2.5 w-4 h-4 animate-spin text-neutral-300" />}
      </div>
      {open && results.length > 0 && (
        <div className="absolute z-[90] w-full mt-1 bg-white rounded-xl border border-neutral-200 shadow-2xl max-h-64 overflow-y-auto">
          {results.map(emp => (
            <button key={emp.id} type="button"
              onClick={() => { onSelect(emp); setQ(emp.name); setOpen(false) }}
              className="w-full flex items-start gap-3 px-4 py-2.5 hover:bg-primary-50 transition-colors text-left border-b border-neutral-50 last:border-0">
              <div className="w-7 h-7 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">
                {emp.name?.[0]?.toUpperCase()}
              </div>
              <div>
                <p className="text-sm font-semibold text-secondary-700">{emp.name}</p>
                <p className="text-xs text-neutral-400">{emp.position} · {deptLabel(emp)}</p>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── print: LRF ────────────────────────────────────────────────
function printLRF(d) {
  const ck = v => v
    ? '<span style="font-size:9pt;font-weight:normal;font-family:Arial;">X</span>'
    : '<span style="font-size:9pt;">&#9744;</span>'

  const logoSrc = `${window.location.origin}/logo.svg`

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>LRF - ${d.tracking_no}</title>
<style>
  /* ── Remove browser print headers & footers ── */
  @page { size: A4 portrait; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }

  html, body {
    width: 210mm; height: 297mm;
    font-family: Arial, sans-serif; font-size: 10pt; color: #000; background: #fff;
  }

  /* Flex column so content fills the page */
  .page {
    width: 210mm; height: 297mm;
    padding: 10mm 12mm 8mm 12mm;
    display: flex; flex-direction: column;
  }

  /* ═══ HEADER TABLE ═══ */
  .hdr-table { width: 100%; border-collapse: collapse; border: 2px solid #000; }
  .hdr-logo  { width: 140px; border-right: 2px solid #000; padding: 6px 10px; vertical-align: middle; text-align:center; }
  .hdr-logo img { height: 50px; width: auto; object-fit: contain; display:block; margin:0 auto; }
  .hdr-title { text-align: center; padding: 6px 10px; vertical-align: middle; }
  .logo-rotem { font-size: 20pt; font-weight: 900; color: #1b5e38; font-style: italic; line-height: 1; }
  .logo-srs   { display: inline-block; background: #1b5e38; color: #fff; font-size: 8pt; font-weight: 900; padding: 1px 4px; letter-spacing: 2px; margin-left: 2px; vertical-align: middle; }
  .logo-egypt { display: block; font-size: 7pt; color: #1b5e38; font-weight: bold; letter-spacing: 2px; text-align: right; margin-top: 1px; }
  .title-en   { font-size: 17pt; font-weight: 900; }
  .title-ar   { font-size: 12pt; font-weight: bold; direction: rtl; margin-top: 2px; }

  /* ═══ SECTION LABELS ═══ */
  .tracking    { font-size: 10pt; font-weight: 900; margin: 4px 0 3px; }
  .sec-head    { font-size: 9.5pt; font-weight: 900; margin-bottom: 2px; display: flex; justify-content: space-between; }
  .purpose-en  { font-size: 8.5pt; margin-bottom: 1px; line-height: 1.4; }
  .purpose-ar  { font-size: 8.5pt; font-weight: bold; direction: rtl; text-align: right; line-height: 1.4; margin-bottom: 3px; }
  .details-lbl { font-size: 9.5pt; font-weight: 900; margin-bottom: 2px; }

  /* ═══ MAIN TABLE — grows to fill remaining space ═══ */
  .main-wrap { flex: 1; display: flex; flex-direction: column; }
  .main { width: 100%; border-collapse: collapse; height: 100%; }
  .main td { border: 1px solid #000; vertical-align: middle; font-size: 9pt; }

  .lbl { width: 36%; padding: 3px 6px; background: #fafafa; }
  .l-en { font-weight: bold; font-size: 9pt; display: block; }
  .l-ar { font-size: 8pt; color: #222; direction: rtl; text-align: right; display: block; }
  .val { padding: 4px 7px; font-size: 9pt; }

  /* Row 4 inner — borders go edge to edge */
  .lt-inner { width: 100%; border-collapse: collapse; table-layout: auto; height: 100%; }
  .lt-inner tr { height: 50%; }
  .lt-inner td { border: none; border-bottom: 1px solid #000; padding: 4px 6px; font-size: 8.5pt; vertical-align: middle; }
  .lt-inner tr:last-child td { border-bottom: none; }
  /* vertical separators */
  .lt-cb   { width: 20px; text-align: center; border-right: 1px solid #aaa !important; }
  .lt-lbl  { border-right: 2px solid #000 !important; }
  .lt-from { border-right: 1px solid #aaa !important; white-space: nowrap; width: 90px; }
  .lt-to   { border-right: 2px solid #000 !important; white-space: nowrap; width: 90px; }
  .lt-par  { width: 38px; text-align: center; border-right: 1px solid #aaa !important; }
  .lt-day  { width: 28px; text-align: center; }

  /* Row 5 inner — borders go edge to edge */
  .pu-inner { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .pu-inner td { border: none; padding: 5px 8px; font-size: 9pt; vertical-align: middle; }
  .pu-cb  { width: 24px; text-align: center; }
  .pu-sep { border-right: 2px solid #000 !important; }

  /* Signature rows */
  .sig-lbl { width: 36%; padding: 3px 6px; vertical-align: middle; background: #fafafa; }
  .sig-top { height: 28px; padding: 2px 7px; border-bottom: 1px solid #000; }
  .sig-bot { height: 18px; padding: 2px 7px; font-size: 8.5pt; color: #444; font-style: italic; }

  /* ── FOOTER (pinned to bottom via flex) ── */
  .footer {
    margin-top: 5px;
    border-top: 2px solid #000;
    padding-top: 3px;
    display: flex;
    justify-content: space-between;
    font-size: 7.5pt;
    font-weight: bold;
  }
  .footer .doc-id { color: #cc0000; }
</style>
</head>
<body>
<div class="page">

<!-- ══ HEADER ══ -->
<table class="hdr-table">
  <tr>
    <td class="hdr-logo">
      <img src="${logoSrc}" alt="Rotem SRS Egypt"
        onerror="this.style.display='none';this.nextSibling.style.display='inline';" />
      <span style="display:none;">
        <span class="logo-rotem">Rotem</span><span class="logo-srs">SRS</span><span class="logo-egypt">EGYPT</span>
      </span>
    </td>
    <td class="hdr-title">
      <div class="title-en">Leave Request Form (LRF)</div>
      <div class="title-ar">نموذج طلب اجازة</div>
    </td>
  </tr>
</table>

<!-- ══ TRACKING + PURPOSE ══ -->
<p class="tracking">Tracking No: ${d.tracking_no}</p>
<div class="sec-head"><span>&#9646; Document purpose:</span><span style="direction:rtl;font-weight:900;">:الغرض من النموذج</span></div>
<p class="purpose-en">This form is for employees to use to take a leave of annual, Casual, sick leaves and Early leave</p>
<p class="purpose-ar">هذا النموذج خاص برصيد الأجازات السنويه, الاجازات العارضه و الاجازات المرضي والأذونات</p>
<p class="details-lbl">&#9646; Details:</p>

<!-- ══ MAIN TABLE (stretches to fill remaining space) ══ -->
<div class="main-wrap">
<table class="main">

  <tr>
    <td class="lbl"><span class="l-en">Employee Name:</span><span class="l-ar">إسم الموظف</span></td>
    <td class="val">${d.employee_name || ''}</td>
  </tr>
  <tr>
    <td class="lbl"><span class="l-en">Job Title:</span><span class="l-ar">المسمى الوظيفى</span></td>
    <td class="val">${d.job_title || ''}</td>
  </tr>
  <tr>
    <td class="lbl"><span class="l-en">Department:</span><span class="l-ar">الإداره</span></td>
    <td class="val">${d.department_label || d.department || ''}</td>
  </tr>

  <!-- Row 4: Leave Type -->
  <tr style="height:56px;">
    <td class="lbl"><span class="l-en">Leave Type:</span><span class="l-ar">نوع الاذن</span></td>
    <td style="padding:0; height:56px;">
      <table class="lt-inner" style="height:100%;">
        <tr>
          <td class="lt-cb">${ck(d.leave_type==='annual')}</td>
          <td class="lt-lbl">Annual Leave</td>
          <td class="lt-cb">${ck(d.leave_type==='casual')}</td>
          <td class="lt-lbl">Casual Leave</td>
          <td class="lt-cb">${ck(d.leave_type==='sick')}</td>
          <td>Sick Leave</td>
        </tr>
        <tr>
          <td class="lt-cb">${ck(d.leave_type==='early')}</td>
          <td class="lt-lbl">Early Leave</td>
          <td class="lt-from">From:&nbsp;${d.leave_type==='early'&&d.early_from?`<strong>${d.early_from}</strong>`:'&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;'}</td>
          <td class="lt-to">To:&nbsp;${d.leave_type==='early'&&d.early_to?`<strong>${d.early_to}</strong>`:'&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;'}</td>
          <td class="lt-par">( ${d.leave_type==='early'?earlyDays(d.early_from,d.early_to):'&nbsp;'} )</td>
          <td class="lt-day">Day</td>
        </tr>
      </table>
    </td>
  </tr>

  <!-- Row 5: Paid/Unpaid -->
  <tr style="height:28px;">
    <td class="lbl"><span class="l-en">Paid/Unpaid:</span><span class="l-ar">مدفوع الاجر/ غير مدفوع الاجر</span></td>
    <td style="padding:0; height:28px;">
      <table class="pu-inner" style="height:100%;">
        <tr style="height:100%;">
          <td class="pu-cb">${ck(d.paid===true)}</td>
          <td class="pu-sep" style="padding:4px 10px;">Paid</td>
          <td class="pu-cb">${ck(d.paid===false)}</td>
          <td style="padding:4px 10px;">Unpaid</td>
        </tr>
      </table>
    </td>
  </tr>

  <tr>
    <td class="lbl"><span class="l-en">Available Balance</span><span class="l-ar">الرصيد المتاح</span></td>
    <td class="val">${formatDocumentBalance(d)}</td>
  </tr>
  <tr>
    <td class="lbl"><span class="l-en">Annual Leave Request Date:</span><span class="l-ar">تاريخ طلب الاجازة</span></td>
    <td class="val">${fmtDate(d.request_date)}</td>
  </tr>
  <tr>
    <td class="lbl"><span class="l-en">Annual Leave Start Date:</span><span class="l-ar">بداية تاريخ الأجازه</span></td>
    <td class="val">${fmtDate(d.start_date)}</td>
  </tr>
  <tr>
    <td class="lbl"><span class="l-en">Annual Leave End Date:</span><span class="l-ar">تاريخ انتهاء الأجازه</span></td>
    <td class="val">${fmtDate(d.end_date)}</td>
  </tr>
  <tr>
    <td class="lbl"><span class="l-en">The purpose:</span><span class="l-ar">الغرض</span></td>
    <td class="val" style="vertical-align:top;padding-top:4px;">${d.purpose || ''}</td>
  </tr>

  <!-- Rows 11-14: Signatures -->
  <tr>
    <td class="sig-lbl" rowspan="2"><span class="l-en">Employee Name / signature:</span><span class="l-ar">إسم الموظف/توقيعه</span></td>
    <td class="sig-top">${d.employee?.e_signature ? `<img src="${d.employee.e_signature}" style="max-height:48px;max-width:160px;object-fit:contain;" />` : ''}</td>
  </tr>
  <tr><td class="sig-bot">${d.employee_name || ''}</td></tr>

  ${(() => {
    // When the direct manager is the same person as the depot manager they only
    // sign the depot slot below — the direct-manager row stays blank.
    const managerIsDepot = d.manager_approver?.id && d.approver?.id
                            ? d.manager_approver.id === d.approver.id
                            : false;
    const directName = managerIsDepot ? '' : (d.manager_approver?.name || d.direct_manager_name || '');
    const directSig  = managerIsDepot ? '' : (d.manager_signature ? `<img src="${d.manager_signature}" style="max-height:48px;max-width:160px;object-fit:contain;" />` : '');
    return `
  <tr>
    <td class="sig-lbl" rowspan="2"><span class="l-en">Direct Manager Name / signature</span><span class="l-ar">المدير المباشر / التوقيع</span></td>
    <td class="sig-top">${directSig}</td>
  </tr>
  <tr><td class="sig-bot">${directName}</td></tr>`;
  })()}

  <tr>
    <td class="sig-lbl" rowspan="2"><span class="l-en">Human Resource</span><span class="l-ar">موظف الموارد البشريه</span></td>
    <td class="sig-top">${d.hr_signature ? `<img src="${d.hr_signature}" style="max-height:48px;max-width:160px;object-fit:contain;" />` : ''}</td>
  </tr>
  <tr><td class="sig-bot">${HR_OFFICER}</td></tr>

  <tr>
    <td class="sig-lbl" rowspan="2"><span class="l-en">Depot Manager Signature</span><span class="l-ar">توقيع مدير الموقع</span></td>
    <td class="sig-top">${d.depot_signature ? `<img src="${d.depot_signature}" style="max-height:48px;max-width:160px;object-fit:contain;" />` : ''}</td>
  </tr>
  <tr><td class="sig-bot">${d.approver?.name || DEPOT_MGR}</td></tr>

</table>
</div>

<!-- ══ FOOTER (pinned at bottom) ══ -->
<div class="footer">
  <span>Document No: <span class="doc-id">SRS-HR-P02-F01</span>&nbsp;&nbsp;|&nbsp;&nbsp;<span class="doc-id">Rev.: 02</span>&nbsp;&nbsp;|&nbsp;&nbsp;Rev. Date: 04/05/2025</span>
  <span>|&nbsp;&nbsp;Page 1 of 1</span>
</div>

</div>
</body>
</html>`

  const w = window.open('', '_blank', 'width=860,height=1200')
  w.document.write(html)
  w.document.close()
  w.focus()
  setTimeout(() => { w.print() }, 600)
}

// ── print: OTR ─────────────────────────────────────────────────
function printOTR(d) {
  const fmt = dt => dt ? new Date(dt).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }) : ''
  const fmtApproval = dt => {
    if (!dt) return ''
    const date = new Date(dt)
    return Number.isNaN(date.getTime()) ? dt : `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
  }
  const logo = window.location.origin + '/logo.svg'

  const s_lb  = 'border:1px solid #000;padding:4px 7px;vertical-align:middle;background:#f9f9f9;'
  const s_vl  = 'border:1px solid #000;padding:4px 8px;vertical-align:middle;font-size:9.5pt;'
  const s_en  = 'font-size:9pt;font-weight:700;display:block;'
  const s_ar  = 'font-size:7pt;direction:rtl;text-align:right;display:block;color:#333;margin-top:1px;'

  const empSig  = d.employee?.e_signature ? '<img src="' + d.employee.e_signature + '" style="max-height:24px;max-width:110px;object-fit:contain;margin-top:3px;display:block;"/>' : ''
  const managerIsDepot = d.manager_approver?.role === 'depot_manager'
    || (d.manager_approver?.id && d.approver?.id && d.manager_approver.id === d.approver.id)
  const manSig  = !managerIsDepot && d.manager_signature ? '<img src="' + d.manager_signature + '" style="max-height:24px;max-width:110px;object-fit:contain;margin-top:3px;display:block;"/>' : ''
  const hrSig   = d.hr_signature       ? '<img src="' + d.hr_signature       + '" style="max-height:24px;max-width:110px;object-fit:contain;margin-top:3px;display:block;"/>' : ''
  const depSig  = d.depot_signature    ? '<img src="' + d.depot_signature    + '" style="max-height:24px;max-width:110px;object-fit:contain;margin-top:3px;display:block;"/>' : ''
  const manDate = !managerIsDepot && d.manager_approved_at ? fmtApproval(d.manager_approved_at) : ''
  const hrDate  = d.hr_approved_at ? fmtApproval(d.hr_approved_at) : ''
  const appDate = d.approved_at ? fmtApproval(d.approved_at) : ''
  const expl    = (d.explanation || '').replace(/\n/g, '<br/>')
  const resultOptionsHtml = d.overtime_results || ''

  const html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>OTR - ' + (d.tracking_no||'') + '</title>'
    + '<style>'
    + '@page{size:A4 portrait;margin:12mm 14mm 12mm 14mm;}'
    + '*{margin:0;padding:0;box-sizing:border-box;}'
    + 'body{font-family:Arial,sans-serif;font-size:10pt;color:#000;background:#fff;}'
    + '</style></head><body>'

    // ── HEADER ──
    + '<table style="width:100%;border-collapse:collapse;border-bottom:2.5px solid #000;margin-bottom:7px;">'
    + '<tr>'
    + '<td style="width:145px;padding:6px 10px;vertical-align:middle;text-align:center;border-right:1px solid #ccc;">'
    + '<img src="' + logo + '" style="height:52px;width:auto;object-fit:contain;display:block;margin:0 auto;" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'block\';"/>'
    + '<div style="display:none;text-align:center;">'
    + '<span style="font-size:13pt;font-weight:900;color:#1a3a6e;font-style:italic;">Rotem</span>'
    + '<span style="background:#c00;color:#fff;font-size:8pt;font-weight:900;padding:1px 4px;letter-spacing:2px;margin-left:2px;">SRS</span>'
    + '<span style="display:block;font-size:7pt;color:#c00;font-weight:900;letter-spacing:1px;">EGYPT</span>'
    + '</div></td>'
    + '<td style="text-align:center;padding:8px 12px;vertical-align:middle;">'
    + '<span style="font-size:18pt;font-weight:900;display:block;">Overtime Request Form</span>'
    + '<span style="font-size:13pt;font-weight:700;direction:rtl;display:block;margin-top:4px;">&#x625;&#x630;&#x646; &#x639;&#x645;&#x644; &#x633;&#x627;&#x639;&#x627;&#x62A; &#x625;&#x636;&#x627;&#x641;&#x64A;&#x647;</span>'
    + '</td></tr></table>'

    // ── TRACKING ──
    + '<p style="font-size:11pt;font-weight:900;margin:4px 0 8px;">Tracking No: ' + (d.tracking_no||'') + '</p>'

    // ── MAIN TABLE ──
    + '<table style="width:100%;border-collapse:collapse;">'

    // Green header
    + '<tr><td colspan="4" style="background:#C6E0B4;text-align:center;padding:5px 8px;border:1px solid #000;">'
    + '<span style="font-size:10pt;font-weight:900;display:block;">Overtime Request</span>'
    + '<span style="font-size:8.5pt;font-weight:700;direction:rtl;display:block;margin-top:1px;">&#x637;&#x644;&#x628; &#x633;&#x627;&#x639;&#x627;&#x62A; &#x627;&#x636;&#x627;&#x641;&#x64A;&#x647;</span>'
    + '</td></tr>'

    // Employee | Date
    + '<tr>'
    + '<td style="' + s_lb + 'width:26%;"><span style="' + s_en + '">Employee Name</span><span style="' + s_ar + '">&#x625;&#x633;&#x645; &#x627;&#x644;&#x645;&#x648;&#x638;&#x641;</span></td>'
    + '<td style="' + s_vl + 'width:24%;">' + (d.employee_name||'') + '</td>'
    + '<td style="' + s_lb + 'width:26%;"><span style="' + s_en + '">Date</span><span style="' + s_ar + '">&#x627;&#x644;&#x62A;&#x627;&#x631;&#x64A;&#x62E;</span></td>'
    + '<td style="' + s_vl + 'width:24%;">' + fmt(d.ot_date) + '</td>'
    + '</tr>'

    // Title | Department
    + '<tr>'
    + '<td style="' + s_lb + '"><span style="' + s_en + '">Title</span><span style="' + s_ar + '">&#x627;&#x644;&#x645;&#x633;&#x645;&#x649; &#x627;&#x644;&#x648;&#x638;&#x64A;&#x641;&#x64A;</span></td>'
    + '<td style="' + s_vl + '">' + (d.job_title||'') + '</td>'
    + '<td style="' + s_lb + '"><span style="' + s_en + '">Department</span><span style="' + s_ar + '">&#x627;&#x644;&#x625;&#x62F;&#x627;&#x631;&#x647;</span></td>'
    + '<td style="' + s_vl + '">' + (d.department_label||d.department||'') + '</td>'
    + '</tr>'

    // Timing
    + '<tr><td colspan="4" style="border:1px solid #000;padding:0;">'
    + '<table style="width:100%;border-collapse:collapse;">'
    + '<tr>'
    + '<td style="width:30%;padding:4px 7px;border-right:1px solid #000;vertical-align:top;"><span style="' + s_en + '">Overtime needed from</span><span style="' + s_ar + '">&#x627;&#x644;&#x639;&#x645;&#x644; &#x627;&#x644;&#x625;&#x636;&#x627;&#x641;&#x64A; &#x645;&#x646; :</span><span style="font-size:10.5pt;font-weight:700;display:block;margin-top:3px;">' + (d.start_time||'') + '</span></td>'
    + '<td style="width:14%;padding:4px 7px;border-right:1px solid #000;vertical-align:top;"><span style="' + s_en + '">To &nbsp;<span style="font-weight:400;font-size:7.5pt;">&#x625;&#x644;&#x64A;</span></span><span style="font-size:10.5pt;font-weight:700;display:block;margin-top:3px;">' + (d.end_time||'') + '</span></td>'
    + '<td style="width:38%;padding:4px 7px;border-right:1px solid #000;vertical-align:top;"><span style="' + s_en + '">Total overtime not to exceed</span><span style="' + s_ar + '">&#x625;&#x62C;&#x645;&#x627;&#x644;&#x64A; &#x633;&#x627;&#x639;&#x627;&#x62A; &#x627;&#x644;&#x639;&#x645;&#x644; &#x644;&#x627; &#x64A;&#x62A;&#x62E;&#x637;&#x649;</span></td>'
    + '<td style="width:18%;padding:4px 7px;vertical-align:top;text-align:center;"><span style="font-size:9pt;font-weight:700;display:block;">Hours &nbsp;<span style="font-weight:400;font-size:7.5pt;">&#x633;&#x627;&#x639;&#x647;</span></span><span style="font-size:15pt;font-weight:900;display:block;margin-top:2px;text-align:center;">' + (d.hours!=null?displayOvertimeHours(d.hours):'') + '</span></td>'
    + '</tr></table></td></tr>'

    // Explanation label
    + '<tr><td colspan="4" style="border:1px solid #000;padding:4px 8px;">'
    + '<table style="width:100%;border-collapse:collapse;"><tr>'
    + '<td style="font-size:9pt;font-weight:700;">Detailed Explanation why over time is required:</td>'
    + '<td style="font-size:7.5pt;font-weight:700;direction:rtl;text-align:right;color:#333;">&#x62A;&#x641;&#x633;&#x64A;&#x631; &#x633;&#x628;&#x628; &#x625;&#x62D;&#x62A;&#x64A;&#x627;&#x62C; &#x627;&#x644;&#x639;&#x645;&#x644; &#x644;&#x633;&#x627;&#x639;&#x627;&#x62A; &#x625;&#x636;&#x627;&#x641;&#x64A;&#x647;</td>'
    + '</tr></table></td></tr>'
    + '<tr><td colspan="4" style="border:1px solid #000;padding:6px 9px;height:58px;font-size:9.5pt;"><div style="min-height:46px;display:flex;align-items:center;justify-content:center;text-align:center;">' + expl + '</div></td></tr>'

    // Results label
    + '<tr><td colspan="4" style="border:1px solid #000;padding:4px 8px;">'
    + '<table style="width:100%;border-collapse:collapse;"><tr>'
    + '<td style="font-size:9pt;font-weight:700;">Overtime Results</td>'
    + '<td style="font-size:7.5pt;font-weight:700;direction:rtl;text-align:right;color:#333;">&#x646;&#x62A;&#x627;&#x626;&#x62C; &#x627;&#x644;&#x639;&#x645;&#x644; &#x644;&#x633;&#x627;&#x639;&#x627;&#x62A; &#x625;&#x636;&#x627;&#x641;&#x64A;&#x647;</td>'
    + '</tr></table></td></tr>'
    + '<tr><td colspan="4" style="border:1px solid #000;padding:6px 9px;vertical-align:middle;text-align:center;height:48px;font-size:9pt;">' + resultOptionsHtml + '</td></tr>'

    // Sig: Employee
    + '<tr>'
    + '<td colspan="2" style="' + s_lb + 'width:50%;vertical-align:middle;"><span style="' + s_en + '">Employee Signature</span><span style="' + s_ar + '">&#x62A;&#x648;&#x642;&#x64A;&#x639; &#x627;&#x644;&#x645;&#x648;&#x638;&#x641;</span>' + empSig + '</td>'
    + '<td style="' + s_lb + 'width:26%;"><span style="' + s_en + '">Date</span><span style="' + s_ar + '">&#x627;&#x644;&#x62A;&#x627;&#x631;&#x64A;&#x62E;</span></td>'
    + '<td style="' + s_vl + 'width:24%;"></td>'
    + '</tr>'

    // Sig: Direct Manager
    + '<tr>'
    + '<td colspan="2" style="' + s_lb + 'width:50%;vertical-align:middle;"><span style="' + s_en + '">Direct Manager Signature</span><span style="' + s_ar + '">&#x62A;&#x648;&#x642;&#x64A;&#x639; &#x645;&#x62F;&#x64A;&#x631; &#x627;&#x644;&#x645;&#x628;&#x627;&#x634;&#x631;</span>' + manSig + '</td>'
    + '<td style="' + s_lb + 'width:26%;"><span style="' + s_en + '">Date</span><span style="' + s_ar + '">&#x627;&#x644;&#x62A;&#x627;&#x631;&#x64A;&#x62E;</span></td>'
    + '<td style="' + s_vl + 'width:24%;">' + manDate + '</td>'
    + '</tr>'

    // Sig: HR
    + '<tr>'
    + '<td colspan="2" style="' + s_lb + 'vertical-align:middle;"><span style="' + s_en + '">HR Signature</span><span style="' + s_ar + '">&#x62A;&#x648;&#x642;&#x64A;&#x639; &#x627;&#x644;&#x645;&#x648;&#x627;&#x631;&#x62F; &#x627;&#x644;&#x628;&#x634;&#x631;&#x64A;&#x629;</span>' + hrSig + '</td>'
    + '<td style="' + s_lb + '"><span style="' + s_en + '">Date</span><span style="' + s_ar + '">&#x627;&#x644;&#x62A;&#x627;&#x631;&#x64A;&#x62E;</span></td>'
    + '<td style="' + s_vl + '">' + hrDate + '</td>'
    + '</tr>'

    // Sig: Depot Manager
    + '<tr>'
    + '<td colspan="2" style="' + s_lb + 'vertical-align:middle;"><span style="' + s_en + '">Depot Manager Signature</span><span style="' + s_ar + '">&#x62A;&#x648;&#x642;&#x64A;&#x639; &#x645;&#x62F;&#x64A;&#x631; &#x627;&#x644;&#x645;&#x648;&#x642;&#x639;</span>' + depSig + '</td>'
    + '<td style="' + s_lb + '"><span style="' + s_en + '">Date</span><span style="' + s_ar + '">&#x627;&#x644;&#x62A;&#x627;&#x631;&#x64A;&#x62E;</span></td>'
    + '<td style="' + s_vl + '">' + appDate + '</td>'
    + '</tr>'

    + '</table>'

    // ── FOOTER ──
    + '<table style="width:100%;border-collapse:collapse;border:1px solid #000;margin-top:9px;">'
    + '<tr>'
    + '<td style="padding:4px 8px;font-size:8pt;font-weight:700;border-right:1px solid #000;">'
    + 'Document No: <span style="color:#cc0000;">SRS-HR-P02-F03</span> | <span style="color:#cc0000;">Rev.: 02</span> | Rev. Date: 04-May-2025'
    + '</td>'
    + '<td style="padding:4px 8px;font-size:8pt;font-weight:700;text-align:right;width:95px;">| Page 1 of 1</td>'
    + '</tr></table>'

    + '</body></html>'

  const w = window.open('', '_blank', 'width=860,height=1200')
  w.document.write(html)
  w.document.close()
  w.focus()
  setTimeout(() => { w.print() }, 600)
}


// ── LRF form card ─────────────────────────────────────────────
const LRF_EMPTY = {
  employee_id: null, employee_name: '', job_title: '', department: '', department_label: '',
  leave_type: 'annual', early_from: '', early_to: '',
  paid: true, company_paid: false, company_paid_purpose: '', saturday_group: null, weekly_off_day: null,
  alternate_employee_id: null, alternate_employee_name: '',
  request_date: today(), start_date: '', end_date: '', purpose: 'Personal matter',
}
const COMPANY_PAID_PURPOSES = [
  ['business_trip', 'Business Trip', 'مهمة عمل'],
  ['company_premises', 'Company Premises', 'مقر الشركة'],
  ['marriage', 'Marriage', 'زواج'],
  ['exam', 'Exam', 'امتحان'],
  ['paternity', 'Paternity', 'أبوة'],
  ['other', 'Other', 'أخرى'],
]

// shared cell styles
const TD_LBL = 'border border-neutral-300 bg-neutral-50 px-3 py-2 w-[220px] align-middle'
const TD_VAL = 'border border-neutral-300 px-3 py-2 align-middle'
const L_EN   = 'block text-[11px] font-bold text-secondary-700'
const L_AR   = 'block text-[10px] text-neutral-400 text-right'
const FINP   = 'w-full px-2 py-1 text-sm border border-neutral-200 rounded outline-none focus:border-primary/50 bg-white'

// Square checkbox that shows ✗ when selected
function RadioBox({ name, value, checked, onChange }) {
  return (
    <label className="inline-flex items-center justify-center w-4 h-4 border-2 border-neutral-500 cursor-pointer shrink-0 select-none"
      style={{ minWidth: '16px' }}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="sr-only" />
      {checked && <span className="text-[12px] font-normal leading-none text-neutral-800" style={{lineHeight:1}}>✗</span>}
    </label>
  )
}

function LRFForm({ onSubmit, saving }) {
  const [form, setForm]         = useState({ ...LRF_EMPTY })
  const set  = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const days = lrfDays(form)

  const handleEmployeeSelect = (emp) => {
    const selectedDept = deptValue(emp)
    const selectedManager = emp?.form_direct_manager || emp?.direct_manager || emp?.directManager
    const selectedManagerRole = selectedManager?.role || selectedManager?.user_role || selectedManager?.user?.role
    setForm(f => ({
      ...f,
      employee_id:      emp.id ?? null,
      employee_name:    twoName(emp.name),
      job_title:        emp.position ?? '',
      department:       selectedDept,
      department_label: deptLabel(emp),
      direct_manager_name: selectedManager?.name && selectedManagerRole !== 'depot_manager'
        ? twoName(selectedManager.name)
        : '',
      tracking_no:      null,
    }))
    if (emp.id) {
      // fetch direct manager
      getEmployeeFormProfile(emp.id)
        .then(res => {
          const full = unwrapData(res)
          const fullDept = deptValue(full) || selectedDept
          setForm(f => ({
            ...f,
            job_title: full?.position ?? f.job_title,
            department: fullDept,
            department_label: fullDept ? (DEPT_LABEL[fullDept] ?? deptLabel(full) ?? fullDept) : f.department_label,
          }))
          const mgr = full?.direct_manager || full?.directManager
          if (mgr?.name && (mgr?.role || mgr?.user_role) !== 'depot_manager') {
            setForm(f => ({ ...f, direct_manager_name: twoName(mgr.name) }))
          }
        })
        .catch(() => {})
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden" style={{fontFamily:'Arial, sans-serif'}}>

      {/* ══ PAGE HEADER — matches PDF ══ */}
      <table className="w-full border-collapse border-2 border-neutral-800">
        <tbody>
          <tr>
            {/* Logo */}
            <td className="border-r-2 border-neutral-800 w-[160px] px-3 py-2 align-middle">
              <img src="/logo.svg" alt="Rotem SRS Egypt" className="h-14 w-auto object-contain"
                onError={e => { e.target.style.display='none'; e.target.nextSibling.style.display='flex' }} />
              <div style={{display:'none'}} className="items-center gap-1">
                <span className="text-2xl font-black text-[#1b5e38] italic leading-none">Rotem</span>
                <div className="flex flex-col">
                  <span className="bg-[#1b5e38] text-white text-[8px] font-black px-1.5 py-px tracking-widest">SRS</span>
                  <span className="text-[7px] text-[#1b5e38] font-bold tracking-widest text-right mt-0.5">EGYPT</span>
                </div>
              </div>
            </td>
            {/* Title */}
            <td className="text-center px-4 py-3 align-middle">
              <p className="text-xl font-black text-secondary-800 tracking-wide">Leave Request Form (LRF)</p>
              <p className="text-sm font-bold text-secondary-700 mt-1">نموذج طلب اجازة</p>
            </td>
          </tr>
        </tbody>
      </table>

      <div className="px-4 pt-3 pb-1 space-y-1">
        <p className="text-xs font-bold text-secondary-700">Tracking No: Assigned after final approval</p>

        {/* Purpose block */}
        <div className="flex justify-between items-start">
          <p className="text-[11px] font-black text-secondary-700">■ Document purpose:</p>
          <p className="text-[11px] font-black text-secondary-700 text-right">:الغرض من النموذج</p>
        </div>
        <p className="text-[11px] text-neutral-600">This form is for employees to use to take a leave of annual, Casual, sick leaves and Early leave</p>
        <p className="text-[11px] font-bold text-neutral-600 text-right">هذا النموذج خاص برصيد الأجازات السنويه, الاجازات العارضه و الاجازات المرضي والأذونات</p>
        <p className="text-[11px] font-black text-secondary-700 pt-1">■ Details:</p>
      </div>

      <form onSubmit={e => {
        e.preventDefault()
        onSubmit({ ...form, employee_name: twoName(form.employee_name), alternate_employee_name: twoName(form.alternate_employee_name), direct_manager_name: twoName(form.direct_manager_name), early_from: form.leave_type === 'early' ? normalizeTime(form.early_from) : '', early_to: form.leave_type === 'early' ? normalizeTime(form.early_to) : '', days, tracking_no: null, status: 'pending', type: 'lrf', created_at: new Date().toISOString() })
      }}>
        {/* ══ MAIN TABLE ══ */}
        <table className="w-full border-collapse border-2 border-neutral-800 mx-[1px]" style={{width:'calc(100% - 2px)'}}>
          <tbody>

            {/* Row 1 — Employee Name */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>Employee Name:</span>
                <span className={L_AR}>إسم الموظف</span>
              </td>
              <td className={TD_VAL}>
                <EmployeeSearch onSelect={handleEmployeeSelect} initialName={form.employee_name} />
              </td>
            </tr>

            {/* Row 2 — Job Title */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>Job Title:</span>
                <span className={L_AR}>المسمى الوظيفى</span>
              </td>
              <td className={TD_VAL}>
                <input value={form.job_title} onChange={e => set('job_title', e.target.value)} className={FINP} placeholder="Auto-filled" />
              </td>
            </tr>

            {/* Row 3 — Department */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>Department:</span>
                <span className={L_AR}>الإداره</span>
              </td>
              <td className={TD_VAL}>
                <input value={form.department_label || form.department} readOnly className={FINP + ' bg-neutral-50 cursor-default'} placeholder="Auto-filled" />
              </td>
            </tr>

            {/* Row 4 — Leave Type: nested 2 sub-rows */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>Leave Type:</span>
                <span className={L_AR}>نوع الاذن</span>
              </td>
              <td className="border border-neutral-300 p-0 align-middle">
                <table className="w-full border-collapse">
                  <tbody>
                    {/* Sub-row 1: 6 columns — ☐ Annual | ☐ Casual | ☐ Sick */}
                    <tr className="border-b border-neutral-200">
                      <td className="px-2 py-2 border-r border-neutral-200 w-6 text-center">
                        <RadioBox name="leave_type" value="annual" checked={form.leave_type==='annual'} onChange={() => set('leave_type','annual')} />
                      </td>
                      <td className="px-2 py-2 border-r border-neutral-300 text-[11px] font-medium text-secondary-700 whitespace-nowrap">Annual Leave</td>
                      <td className="px-2 py-2 border-r border-neutral-200 w-6 text-center">
                        <RadioBox name="leave_type" value="casual" checked={form.leave_type==='casual'} onChange={() => set('leave_type','casual')} />
                      </td>
                      <td className="px-2 py-2 border-r border-neutral-300 text-[11px] font-medium text-secondary-700 whitespace-nowrap">Casual Leave</td>
                      <td className="px-2 py-2 border-r border-neutral-200 w-6 text-center">
                        <RadioBox name="leave_type" value="sick" checked={form.leave_type==='sick'} onChange={() => set('leave_type','sick')} />
                      </td>
                      <td className="px-2 py-2 text-[11px] font-medium text-secondary-700 whitespace-nowrap">Sick Leave</td>
                    </tr>
                    {/* Sub-row 2: 5 columns — ☐ Early | From: | To: | ( ) | Day */}
                    <tr>
                      <td className="px-2 py-2 border-r border-neutral-200 w-6 text-center">
                        <RadioBox name="leave_type" value="early" checked={form.leave_type==='early'} onChange={() => set('leave_type','early')} />
                      </td>
                      <td className="px-2 py-2 border-r border-neutral-300 text-[11px] font-medium text-secondary-700 whitespace-nowrap">Early Leave</td>
                      <td className="px-2 py-2 border-r border-neutral-300" colSpan={2}>
                        <div className="flex items-center gap-2 text-[11px] text-secondary-700">
                          <span>From:</span>
                          <PickerInput type="time" value={form.early_from} onChange={v => set('early_from', v)} onBlur={e => set('early_from', normalizeTime(e.target.value))}
                            disabled={form.leave_type !== 'early'}
                            placeholder="08:00" className="w-[86px]" inputClassName="w-full border border-neutral-200 rounded px-1 py-0.5 text-xs outline-none focus:border-primary/50 disabled:opacity-40" />
                          <span>To:</span>
                          <PickerInput type="time" value={form.early_to} onChange={v => set('early_to', v)} onBlur={e => set('early_to', normalizeTime(e.target.value))}
                            disabled={form.leave_type !== 'early'}
                            placeholder="10:00" className="w-[86px]" inputClassName="w-full border border-neutral-200 rounded px-1 py-0.5 text-xs outline-none focus:border-primary/50 disabled:opacity-40" />
                        </div>
                      </td>
                      <td className="px-2 py-2 border-r border-neutral-200 text-[11px] text-center whitespace-nowrap text-secondary-700">
                        ( {form.leave_type==='early' ? (earlyDays(form.early_from, form.early_to) || '\u00a0') : '\u00a0'} )
                      </td>
                      <td className="px-2 py-2 text-[11px] text-secondary-700">Day</td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>

            {/* Row 5 — Paid/Unpaid: 4 columns */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>Paid/Unpaid:</span>
                <span className={L_AR}>مدفوع الاجر/ غير مدفوع الاجر</span>
              </td>
              <td className="border border-neutral-300 p-0">
                <table className="w-full border-collapse">
                  <tbody>
                    <tr>
                      <td className="px-2 py-2 border-r border-neutral-200 w-6 text-center">
                        <RadioBox name="paid" value="paid" checked={form.paid===true} onChange={() => set('paid', true)} />
                      </td>
                      <td className="px-3 py-2 border-r border-neutral-300 text-[11px] font-medium text-secondary-700">Paid</td>
                      <td className="px-2 py-2 border-r border-neutral-200 w-6 text-center">
                        <RadioBox name="paid" value="unpaid" checked={form.paid===false} onChange={() => set('paid', false)} />
                      </td>
                      <td className="px-3 py-2 text-[11px] font-medium text-secondary-700">Unpaid</td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>

            {/* Row 6 — Available Balance */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>Available Balance</span>
                <span className={L_AR}>الرصيد المتاح</span>
              </td>
              <td className={TD_VAL}>
                <span className="text-xs font-semibold text-neutral-400 italic">
                  Confidential — available to approvers after submission
                </span>
              </td>
            </tr>

            {/* Row 7 — Request Date */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>Annual Leave Request Date:</span>
                <span className={L_AR}>تاريخ طلب الاجازة</span>
              </td>
              <td className={TD_VAL}><PickerInput type="date" placeholder="YYYY-MM-DD" value={form.request_date} onChange={v => set('request_date', v)} /></td>
            </tr>

            {/* Row 8 — Start Date */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>Annual Leave start Date:</span>
                <span className={L_AR}>بداية تاريخ الأجازه</span>
              </td>
              <td className={TD_VAL}>
                <PickerInput type="date" required value={form.start_date} placeholder="YYYY-MM-DD"
                  onChange={v => set('start_date', v)} />
              </td>
            </tr>

            {/* Row 9 — End Date */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>Annual Leave End Date:</span>
                <span className={L_AR}>تاريخ انتهاء الأجازه</span>
              </td>
              <td className={TD_VAL}>
                <PickerInput type="date" required value={form.end_date} placeholder="YYYY-MM-DD"
                  onChange={v => set('end_date', v)} />
              </td>
            </tr>

            {/* Row 10 — Purpose */}
            <tr>
              <td className={TD_LBL}>
                <span className={L_EN}>The purpose:</span>
                <span className={L_AR}>الغرض</span>
              </td>
              <td className={TD_VAL}>
                <div className="flex flex-wrap gap-3">
                  {[
                    { value: 'Sick',            ar: 'مرضي'         },
                    { value: 'Personal matter', ar: 'أمر شخصي'     },
                  ].map(opt => (
                    <label key={opt.value}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-all select-none
                        ${form.purpose === opt.value
                          ? 'border-primary bg-primary/5 text-primary'
                          : 'border-neutral-200 hover:border-primary/40 text-neutral-600'}`}>
                      <div className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center shrink-0
                        ${form.purpose === opt.value ? 'border-primary' : 'border-neutral-300'}`}>
                        {form.purpose === opt.value && <div className="w-1.5 h-1.5 rounded-full bg-primary" />}
                      </div>
                      <input type="radio" name="purpose" value={opt.value}
                        checked={form.purpose === opt.value}
                        onChange={() => set('purpose', opt.value)}
                        className="sr-only" />
                      <span className="text-[11px] font-semibold">{opt.value}</span>
                      <span className="text-[10px] text-neutral-400 font-normal">{opt.ar}</span>
                    </label>
                  ))}
                </div>
              </td>
            </tr>

            {/* Rows 11-14 — Signatures: label rowspan=2, value split into 2 sub-rows */}
            {/* Row 11 — Employee */}
            <tr>
              <td className={TD_LBL} rowSpan={2}>
                <span className={L_EN}>Employee Name / signature:</span>
                <span className={L_AR}>إسم الموظف/توقيعه</span>
              </td>
              <td className="border border-neutral-300 h-8 px-3 py-1" />
            </tr>
            <tr>
              <td className="border border-neutral-300 px-3 py-1 text-xs text-neutral-400 italic">{form.employee_name}</td>
            </tr>

            {/* Row 12 — Direct Manager */}
            <tr>
              <td className={TD_LBL} rowSpan={2}>
                <span className={L_EN}>Direct manager Name / signature</span>
                <span className={L_AR}>المدير المباشر / التوقيع</span>
              </td>
              <td className="border border-neutral-300 h-8 px-3 py-1" />
            </tr>
            <tr><td className="border border-neutral-300 px-3 py-1 text-xs text-neutral-400 italic">{form.direct_manager_name || ''}</td></tr>

            {/* Row 13 — Human Resource */}
            <tr>
              <td className={TD_LBL} rowSpan={2}>
                <span className={L_EN}>Human Resource</span>
                <span className={L_AR}>موظف الموارد البشريه</span>
              </td>
              <td className="border border-neutral-300 h-8 px-3 py-1" />
            </tr>
            <tr>
              <td className="border border-neutral-300 px-3 py-1 text-xs text-neutral-400 italic">{HR_OFFICER}</td>
            </tr>

            {/* Row 14 — Depot Manager */}
            <tr>
              <td className={TD_LBL} rowSpan={2}>
                <span className={L_EN}>Depot Manager Signature</span>
                <span className={L_AR}>توقيع مدير الموقع</span>
              </td>
              <td className="border border-neutral-300 h-8 px-3 py-1" />
            </tr>
            <tr>
              <td className="border border-neutral-300 px-3 py-1 text-xs text-neutral-400 italic">{DEPOT_MGR}</td>
            </tr>

          </tbody>
        </table>

        {/* Submit button */}
        <div className="px-4 py-4 flex justify-end border-t border-neutral-100 mt-1">
          <button type="submit" disabled={saving || !form.employee_name}
            className="flex items-center gap-2 px-6 py-2.5 bg-primary hover:bg-primary/90 text-white text-sm font-bold rounded-xl transition-all disabled:opacity-60">
            {saving ? <><Loader2 className="w-4 h-4 animate-spin" />Submitting…</> : 'Submit Leave Request'}
          </button>
        </div>
      </form>

      {/* ══ FOOTER — Doc number bar at bottom like PDF ══ */}
      <div className="border-t-2 border-neutral-800 text-center text-[10px] font-bold py-1.5 px-2 bg-neutral-50 tracking-wide text-neutral-800">
        Document No:&nbsp;<span style={{color:'#c00'}}>SRS-HR-P02-F01</span>&nbsp;&nbsp;|&nbsp;&nbsp;<span style={{color:'#c00'}}>Rev.: 02</span>&nbsp;&nbsp;|&nbsp;&nbsp;Rev. Date: 04/05/2025&nbsp;&nbsp;|&nbsp;&nbsp;Page 1 of 1
      </div>
    </div>
  )
}

// ── OTR form card ─────────────────────────────────────────────
function CheckMark({ checked }) {
  return (
    <span className="inline-flex h-4 w-4 items-center justify-center border border-neutral-700 text-[10px] font-bold leading-none">
      {checked ? 'X' : ''}
    </span>
  )
}

function PickerInput({
  type,
  value,
  onChange,
  onBlur,
  placeholder,
  disabled = false,
  className = '',
  inputClassName = FINP,
  required = false,
}) {
  const pickerRef = useRef(null)
  const Icon = type === 'date' ? Calendar : Clock
  const pickerValue = (() => {
    if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? value : ''
    const normalized = normalizeTime(value)
    return /^\d{2}:\d{2}$/.test(normalized) ? normalized : ''
  })()

  const openPicker = () => {
    if (disabled || !pickerRef.current) return
    if (pickerRef.current.showPicker) pickerRef.current.showPicker()
    else pickerRef.current.click()
  }

  return (
    <div className={`relative flex items-center ${className}`}>
      <input
        type="text"
        inputMode="numeric"
        required={required}
        disabled={disabled}
        value={value ?? ''}
        placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        onBlur={onBlur}
        className={`${inputClassName} pr-8`}
      />
      <button
        type="button"
        onClick={openPicker}
        disabled={disabled}
        className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 disabled:opacity-30"
        title={type === 'date' ? 'Pick date' : 'Pick time'}
      >
        <Icon className="h-3.5 w-3.5" />
      </button>
      <input
        ref={pickerRef}
        type={type}
        value={pickerValue}
        onChange={e => onChange(e.target.value)}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
    </div>
  )
}

function MedicalAttachmentInput({ file, onFile }) {
  const inputRef = useRef(null)
  const [preview, setPreview] = useState('')

  useEffect(() => {
    if (!file) { setPreview(''); return undefined }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const acceptFile = (candidate) => {
    if (!candidate) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(candidate.type)) {
      alert('Please attach a JPG, PNG, or WebP image.')
      return
    }
    if (candidate.size > 5 * 1024 * 1024) {
      alert('Medical attachment must be 5MB or smaller.')
      return
    }
    onFile(candidate)
  }

  const handlePaste = (event) => {
    const imageItem = [...(event.clipboardData?.items || [])].find(item => item.type.startsWith('image/'))
    if (!imageItem) return
    event.preventDefault()
    acceptFile(imageItem.getAsFile())
  }

  return (
    <div tabIndex={0} onPaste={handlePaste} onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); acceptFile(event.dataTransfer.files?.[0]) }}
      className="rounded-xl border border-dashed border-violet-300 bg-violet-50/50 p-3 outline-none focus:ring-2 focus:ring-violet-300">
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={event => acceptFile(event.target.files?.[0])} />
      {file ? (
        <div className="flex items-center gap-3">
          <img src={preview} alt="Medical attachment preview" className="h-16 w-20 shrink-0 rounded-lg border border-violet-200 bg-white object-cover" />
          <div className="min-w-0 flex-1"><p className="truncate text-xs font-bold text-secondary-700">{file.name}</p><p className="mt-1 text-[11px] text-neutral-500">{(file.size / 1024 / 1024).toFixed(2)} MB</p></div>
          <button type="button" onClick={() => onFile(null)} title="Remove attachment" className="rounded-lg p-2 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
        </div>
      ) : (
        <button type="button" onClick={() => inputRef.current?.click()} className="flex w-full items-center justify-center gap-3 py-2 text-left">
          <UploadCloud className="h-6 w-6 text-violet-600" />
          <span><span className="block text-xs font-bold text-violet-700">Upload medical insurance image</span><span className="block text-[11px] text-neutral-500">Click, drag and drop, or paste an image here (max 5MB)</span></span>
        </button>
      )}
    </div>
  )
}

function OfficialLRFForm({ onSubmit, saving, prefill, onPrefillDone }) {
  const buildInitial = () => {
    if (!prefill) return { ...LRF_EMPTY }
    return {
      ...LRF_EMPTY,
      employee_id:         prefill.employee_id ?? null,
      employee_name:       prefill.employee_name ?? '',
      job_title:           prefill.job_title ?? '',
      department:          prefill.department ?? '',
      department_label:    prefill.department_label ?? '',
      direct_manager_name: prefill.direct_manager_name ?? '',
      alternate_employee_id: prefill.alternate_employee_id ?? null,
      alternate_employee_name: prefill.alternate_employee_name ?? '',
      leave_type:          prefill.leave_type ?? 'annual',
      paid:                prefill.paid ?? true,
      company_paid:        prefill.company_paid ?? false,
      company_paid_purpose: prefill.company_paid_purpose ?? '',
      start_date:          prefill.start_date ? String(prefill.start_date).slice(0, 10) : '',
      end_date:            prefill.end_date   ? String(prefill.end_date).slice(0, 10)   : '',
      early_from:          prefill.early_from ?? '',
      early_to:            prefill.early_to ?? '',
      purpose:             prefill.purpose ?? 'Personal matter',
      request_date:        new Date().toISOString().slice(0, 10),
    }
  }
  const [form, setForm] = useState(buildInitial)
  const [medicalAttachment, setMedicalAttachment] = useState(null)
  const [depotManagerName, setDepotManagerName] = useState(DEPOT_MGR)
  const [workSchedulePolicy, setWorkSchedulePolicy] = useState({})
  const [showResubmitBanner, setShowResubmitBanner] = useState(!!prefill)
  const leavePurposeOptions = useConfiguredOptions('leave_purpose_options', DEFAULT_LEAVE_PURPOSE_OPTIONS)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const setLeaveType = (leaveType) => setForm(f => ({
    ...f,
    leave_type: leaveType,
    // A sick request should not silently keep the default "Personal matter"
    // purpose. The employee can still choose another configured purpose after.
    purpose: leaveType === 'sick' ? 'Sick' : f.purpose,
  }))
  const setPayment = (companyPaid, paid = true) => setForm(f => ({
    ...f,
    paid: companyPaid ? true : paid,
    company_paid: companyPaid,
    company_paid_purpose: companyPaid ? f.company_paid_purpose : '',
    purpose: companyPaid ? '' : 'Personal matter',
  }))
  const setCompanyPurpose = (value) => {
    const match = COMPANY_PAID_PURPOSES.find(([key]) => key === value)
    setForm(f => ({ ...f, company_paid_purpose: value, purpose: value === 'other' ? '' : (match?.[1] ?? '') }))
  }
  const days = lrfDays(form, workSchedulePolicy)

  useEffect(() => {
    if (form.leave_type !== 'sick') setMedicalAttachment(null)
  }, [form.leave_type])

  useEffect(() => {
    getDepotManager()
      .then(dm => {
        if (dm?.name) setDepotManagerName(twoName(dm.name))
      })
      .catch(() => {})
    getSettings().then(r => setWorkSchedulePolicy(r.data ?? {})).catch(() => {})
    if (prefill && onPrefillDone) onPrefillDone()
  }, [])

  const handleEmployeeSelect = (emp) => {
    const selectedDept = deptValue(emp)
    const selectedManager = emp?.form_direct_manager || emp?.direct_manager || emp?.directManager
    const selectedManagerRole = selectedManager?.role || selectedManager?.user_role || selectedManager?.user?.role
    setForm(f => ({
      ...f,
      employee_id: emp.id ?? null,
      employee_name: twoName(emp.name),
      job_title: emp.position ?? '',
      department: selectedDept,
      department_label: deptLabel(emp),
      direct_manager_name: selectedManager?.name && selectedManagerRole !== 'depot_manager'
        ? twoName(selectedManager.name)
        : '',
      saturday_group: emp.saturday_group ?? null,
      weekly_off_day: emp.weekly_off_day ?? null,
    }))
    if (!emp.id) return
    getEmployeeFormProfile(emp.id).then(res => {
      const full = unwrapData(res)
      const fullDept = deptValue(full) || selectedDept
      setForm(f => ({
        ...f,
        job_title: full?.position ?? f.job_title,
        department: fullDept,
        department_label: fullDept ? (DEPT_LABEL[fullDept] ?? deptLabel(full) ?? fullDept) : f.department_label,
        saturday_group: full?.saturday_group ?? f.saturday_group,
        weekly_off_day: full?.weekly_off_day ?? f.weekly_off_day,
        direct_manager_name: (((full?.direct_manager || full?.directManager)?.role || (full?.direct_manager || full?.directManager)?.user_role) !== 'depot_manager' ? twoName((full?.direct_manager || full?.directManager)?.name) : null) ?? f.direct_manager_name,
      }))
    }).catch(() => {})
  }

  const labelCell = (en, ar) => (
    <td className="w-[34%] border border-neutral-900 bg-white px-3 py-2 align-middle">
      <span className="block text-[11px] font-bold text-neutral-950">{en}</span>
      <span className="block text-right text-[10px] font-semibold text-neutral-700" dir="rtl">{ar}</span>
    </td>
  )

  const sigRows = (en, ar, name, editableKey) => (
    <>
      <tr>{labelCell(en, ar)}<td className="h-10 border border-neutral-900 px-3 py-1" /></tr>
      <tr>
        <td className="border border-neutral-900 px-3 py-1 text-xs italic text-neutral-500">
          {editableKey === 'alternate_employee_name'
            ? <EmployeeSearch
                onSelect={emp => set(editableKey, twoName(emp.name))}
                initialName={form[editableKey]}
                onInputChange={value => set(editableKey, value)}
              />
            : editableKey
              ? <input value={form[editableKey] ?? ''} onChange={e => set(editableKey, e.target.value)} className="w-full bg-transparent outline-none" placeholder="Name" />
              : name}
        </td>
      </tr>
    </>
  )

  const submit = (e) => {
    e.preventDefault()
    if (form.leave_type === 'sick' && !medicalAttachment) {
      alert('Please attach the medical insurance image before submitting a sick leave request.')
      return
    }
    if (form.company_paid && !form.company_paid_purpose) {
      alert('Please choose the company-paid leave purpose.')
      return
    }
    if (form.company_paid && form.company_paid_purpose === 'other' && !form.purpose.trim()) {
      alert('Please enter the reason for Other company-paid leave.')
      return
    }
    onSubmit({ ...form, medical_attachment: form.leave_type === 'sick' ? medicalAttachment : null, employee_name: twoName(form.employee_name), alternate_employee_name: twoName(form.alternate_employee_name), direct_manager_name: twoName(form.direct_manager_name), early_from: form.leave_type === 'early' ? normalizeTime(form.early_from) : '', early_to: form.leave_type === 'early' ? normalizeTime(form.early_to) : '', days, tracking_no: null, status: 'pending', type: 'lrf', created_at: new Date().toISOString() })
  }

  return (
    <form onSubmit={submit} className="bg-white border border-neutral-200 shadow-sm overflow-hidden" style={{ fontFamily: 'Arial, sans-serif' }}>
      {showResubmitBanner && prefill && (
        <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex items-center gap-3">
          <CalendarClock className="w-4 h-4 text-amber-600 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold text-amber-800">Resubmitting rescheduled request {prefill.tracking_no}</p>
            {prefill.reschedule_reason && (
              <p className="text-[11px] text-amber-700 mt-0.5">Reason: {prefill.reschedule_reason}</p>
            )}
            <p className="text-[11px] text-neutral-500 mt-0.5">Adjust the details below and submit as a new request.</p>
          </div>
          <button type="button" onClick={() => setShowResubmitBanner(false)}
            className="p-1 text-amber-600 hover:bg-amber-100 rounded"><X className="w-4 h-4" /></button>
        </div>
      )}
      {/* ── MOBILE-FRIENDLY STACKED FORM (< sm) ─────────────────── */}
      <div className="sm:hidden">
        <div className="border-b-2 border-neutral-950 px-4 py-3 text-center">
          <img src="/logo.svg" alt="Rotem SRS Egypt" className="mx-auto mb-2 h-8 w-auto object-contain" />
          <p className="text-sm font-black text-neutral-950 leading-tight">Leave Request Form (LRF)</p>
          <p className="text-xs font-bold text-neutral-800 mt-0.5" dir="rtl">نموذج طلب اجازة</p>
        </div>

        <div className="divide-y divide-neutral-100 text-sm">
          <div className="p-3">
            <div className={LBL}>Employee <span className="text-neutral-400 font-normal" dir="rtl">— إسم الموظف</span></div>
            <EmployeeSearch onSelect={handleEmployeeSelect} initialName={form.employee_name} />
          </div>
          <div className="p-3">
            <div className={LBL}>Job Title <span className="text-neutral-400 font-normal" dir="rtl">— المسمى الوظيفي</span></div>
            <input value={form.job_title} onChange={e => set('job_title', e.target.value)} className={INP} placeholder="Auto-filled" />
          </div>
          <div className="p-3">
            <div className={LBL}>Department <span className="text-neutral-400 font-normal" dir="rtl">— الإداره</span></div>
            <input value={form.department_label || form.department} readOnly className={INP + ' bg-neutral-50'} placeholder="Auto-filled" />
          </div>

          <div className="p-3">
            <div className={LBL}>Leave Type <span className="text-neutral-400 font-normal" dir="rtl">— نوع الاذن</span></div>
            <div className="grid grid-cols-2 gap-2">
              {[['annual', 'Annual'], ['casual', 'Casual'], ['sick', 'Sick'], ['early', 'Early Leave']].map(([key, label]) => (
                <button key={key} type="button" onClick={() => setLeaveType(key)}
                  className={`min-h-[44px] flex items-center justify-center gap-2 px-3 rounded-xl border text-sm font-semibold transition-all ${
                    form.leave_type === key
                      ? 'bg-primary text-white border-primary shadow-sm'
                      : 'bg-white text-neutral-600 border-neutral-200 hover:border-primary/40'
                  }`}>
                  <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                    form.leave_type === key ? 'border-white bg-white' : 'border-neutral-300'
                  }`}>
                    {form.leave_type === key && <span className="w-2 h-2 rounded-full bg-primary" />}
                  </span>
                  {label}
                </button>
              ))}
            </div>
            {form.leave_type === 'early' && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="block">
                  <span className={LBL}>From</span>
                  <PickerInput type="time" value={form.early_from} onChange={v => set('early_from', v)} onBlur={e => set('early_from', normalizeTime(e.target.value))} placeholder="08:00" inputClassName={INP} />
                </label>
                <label className="block">
                  <span className={LBL}>To</span>
                  <PickerInput type="time" value={form.early_to} onChange={v => set('early_to', v)} onBlur={e => set('early_to', normalizeTime(e.target.value))} placeholder="10:00" inputClassName={INP} />
                </label>
                <p className="col-span-2 text-xs text-neutral-500">Duration: <span className="font-bold text-primary">{earlyDays(form.early_from, form.early_to)}</span> day(s)</p>
              </div>
            )}
          </div>

          {form.leave_type === 'sick' && (
            <div className="p-3">
              <div className={LBL}>Medical Attachment <span className="text-red-600">*</span></div>
              <MedicalAttachmentInput file={medicalAttachment} onFile={setMedicalAttachment} />
            </div>
          )}

          <div className="p-3">
            <div className={LBL}>Payment <span className="text-neutral-400 font-normal" dir="rtl">— مدفوع / غير مدفوع</span></div>
            <div className="grid grid-cols-1 gap-2">
              {[[false, true, 'Paid'], [false, false, 'Unpaid'], [true, true, 'Company Paid — على حساب الشركة']].map(([companyPaid, val, label]) => (
                <button key={label} type="button" onClick={() => setPayment(companyPaid, val)}
                  className={`min-h-[44px] flex items-center justify-center gap-2 px-3 rounded-xl border text-sm font-semibold transition-all ${
                    form.company_paid === companyPaid && form.paid === val
                      ? 'bg-primary text-white border-primary shadow-sm'
                      : 'bg-white text-neutral-600 border-neutral-200 hover:border-primary/40'
                  }`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-3 grid grid-cols-1 gap-3">
            <label className="block">
              <span className={LBL}>Request Date <span className="text-neutral-400 font-normal" dir="rtl">— تاريخ الطلب</span></span>
              <PickerInput type="date" value={form.request_date} onChange={v => set('request_date', v)} placeholder="YYYY-MM-DD" inputClassName={INP} />
            </label>
            <label className="block">
              <span className={LBL}>Start Date <span className="text-neutral-400 font-normal" dir="rtl">— تاريخ البداية</span></span>
              <PickerInput type="date" required value={form.start_date} placeholder="YYYY-MM-DD" onChange={v => set('start_date', v)} inputClassName={INP} />
            </label>
            <label className="block">
              <span className={LBL}>End Date <span className="text-neutral-400 font-normal" dir="rtl">— تاريخ الانتهاء</span></span>
              <PickerInput type="date" required value={form.end_date} placeholder="YYYY-MM-DD" onChange={v => set('end_date', v)} inputClassName={INP} />
            </label>
            {days > 0 && (
              <p className="text-xs text-neutral-500">Total: <span className="font-bold text-primary">{fmtDays(days)}</span> day(s)</p>
            )}
          </div>

          <div className="p-3">
            <div className={LBL}>Purpose <span className="text-neutral-400 font-normal" dir="rtl">— الغرض</span></div>
            {form.company_paid ? (
              <>
                <select required value={form.company_paid_purpose} onChange={e => setCompanyPurpose(e.target.value)} className={INP}>
                  <option value="">Select purpose</option>
                  {COMPANY_PAID_PURPOSES.map(([value, label, ar]) => <option key={value} value={value}>{label} — {ar}</option>)}
                </select>
                {form.company_paid_purpose === 'other' && <input required value={form.purpose} onChange={e => set('purpose', e.target.value)} className={`${INP} mt-2`} placeholder="Enter the reason" />}
              </>
            ) : (
              <div className="flex flex-wrap gap-2">
                {leavePurposeOptions.map(option => {
                  const { value, ar } = splitPurposeOption(option)
                  return (
                    <button key={value} type="button" onClick={() => set('purpose', value)}
                      className={`min-h-[40px] px-3 rounded-xl border text-sm font-semibold transition-all ${
                        form.purpose === value
                          ? 'bg-primary text-white border-primary shadow-sm'
                          : 'bg-white text-neutral-600 border-neutral-200 hover:border-primary/40'
                      }`}>
                      {value}{ar && <span className="ml-1 opacity-80" dir="rtl">{ar}</span>}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="p-3">
            <div className={LBL}>Alternate Employee <span className="text-neutral-400 font-normal" dir="rtl">— الموظف البديل</span></div>
            <EmployeeSearch
              onSelect={emp => setForm(current => ({
                ...current,
                alternate_employee_id: emp.id ?? null,
                alternate_employee_name: twoName(emp.name),
              }))}
              initialName={form.alternate_employee_name}
              onInputChange={value => setForm(current => ({
                ...current,
                alternate_employee_id: null,
                alternate_employee_name: value,
              }))}
            />
          </div>

          <div className="p-3 bg-neutral-50">
            <div className={LBL}>Approval Signatures</div>
            <div className="space-y-1.5 text-xs">
              <p className="flex justify-between"><span className="text-neutral-500">Direct Manager</span><span className="font-semibold text-secondary-700">{form.direct_manager_name || '—'}</span></p>
              <p className="flex justify-between"><span className="text-neutral-500">Human Resource</span><span className="font-semibold text-secondary-700">{HR_OFFICER}</span></p>
              <p className="flex justify-between"><span className="text-neutral-500">Depot Manager</span><span className="font-semibold text-secondary-700">{depotManagerName}</span></p>
              <p className="text-[11px] text-neutral-400 pt-1 italic">Available balance is confidential and shown to approvers after submission.</p>
            </div>
          </div>

          <div className="border-t-2 border-neutral-950 text-center text-[10px] font-bold py-1.5 px-2 text-neutral-800 bg-neutral-50">
            Document No: <span className="text-red-600">SRS-HR-P02-F01</span> · <span className="text-red-600">Rev.: 03</span> · Page 1 of 1
          </div>
        </div>
      </div>

      {/* ── DESKTOP PAPER-FORM (sm+) ────────────────────────────── */}
      <div className="hidden sm:block overflow-x-auto">
        <div className="min-w-[760px] p-4">
          <table className="w-full border-collapse border-2 border-neutral-950">
            <tbody><tr>
              <td className="w-[160px] border-r-2 border-neutral-950 px-4 py-3 align-middle text-center"><img src="/logo.svg" alt="Rotem SRS Egypt" className="mx-auto h-14 w-auto object-contain" /></td>
              <td className="px-4 py-4 text-center align-middle"><p className="text-xl font-black text-neutral-950">Leave Request Form (LRF)</p><p className="mt-1 text-sm font-bold text-neutral-800" dir="rtl">نموذج طلب اجازة</p></td>
            </tr></tbody>
          </table>

          <div className="py-3 text-[11px] leading-relaxed text-neutral-900">
            <div className="flex justify-between font-black"><span>■ Document purpose:</span><span dir="rtl">الغرض من النموذج:</span></div>
            <p>This form is for employees to use to take a leave of annual, casual, sick leaves and early leave</p>
            <p className="text-right font-semibold" dir="rtl">هذا النموذج خاص برصيد الأجازات السنويه، الاجازات العارضه و الاجازات المرضي والأذونات</p>
            <p className="mt-1 font-black">■ Details:</p>
          </div>

          <table className="w-full border-collapse border-2 border-neutral-950 text-sm"><tbody>
            <tr>{labelCell('Employee Name:', 'إسم الموظف')}<td className="border border-neutral-900 px-3 py-2"><EmployeeSearch onSelect={handleEmployeeSelect} initialName={form.employee_name} /></td></tr>
            <tr>{labelCell('Job Title:', 'المسمى الوظيفى')}<td className="border border-neutral-900 px-3 py-2"><input value={form.job_title} onChange={e => set('job_title', e.target.value)} className={FINP} /></td></tr>
            <tr>{labelCell('Department:', 'الإداره')}<td className="border border-neutral-900 px-3 py-2"><input value={form.department_label || form.department} readOnly className={FINP + ' bg-neutral-50'} /></td></tr>
            <tr>{labelCell('Leave Type:', 'نوع الاذن')}<td className="border border-neutral-900 p-0">
              <div className="grid grid-cols-[24px_1fr_24px_1fr_24px_1fr] border-b border-neutral-900">
                {[['annual', 'Annual Leave'], ['casual', 'Casual Leave'], ['sick', 'Sick Leave']].map(([key, text]) => (
                  <div key={key} className="contents"><button type="button" onClick={() => setLeaveType(key)} className="flex items-center justify-center border-r border-neutral-400 py-2"><CheckMark checked={form.leave_type === key} /></button><button type="button" onClick={() => setLeaveType(key)} className="border-r border-neutral-900 px-2 py-2 text-left text-[12px] font-semibold">{text}</button></div>
                ))}
              </div>
              <div className="grid grid-cols-[24px_1fr_132px_132px_60px_44px]">
                <button type="button" onClick={() => setLeaveType('early')} className="flex items-center justify-center border-r border-neutral-400 py-2"><CheckMark checked={form.leave_type === 'early'} /></button>
                <button type="button" onClick={() => setLeaveType('early')} className="border-r border-neutral-900 px-2 py-2 text-left text-[12px] font-semibold">Early Leave</button>
                <div className="flex items-center gap-1 border-r border-neutral-400 px-2 py-2 text-[12px]">From:<PickerInput type="time" value={form.early_from} onChange={v => set('early_from', v)} onBlur={e => set('early_from', normalizeTime(e.target.value))} disabled={form.leave_type !== 'early'} placeholder="08:00" className="w-[112px]" inputClassName="w-full bg-transparent outline-none text-xs font-semibold disabled:opacity-30" /></div>
                <div className="flex items-center gap-1 border-r border-neutral-900 px-2 py-2 text-[12px]">To:<PickerInput type="time" value={form.early_to} onChange={v => set('early_to', v)} onBlur={e => set('early_to', normalizeTime(e.target.value))} disabled={form.leave_type !== 'early'} placeholder="10:00" className="w-[112px]" inputClassName="w-full bg-transparent outline-none text-xs font-semibold disabled:opacity-30" /></div>
                <div className="border-r border-neutral-400 px-2 py-2 text-center text-[12px]">( {form.leave_type === 'early' ? earlyDays(form.early_from, form.early_to) : ''} )</div><div className="px-2 py-2 text-[12px]">Day</div>
              </div>
            </td></tr>
            {form.leave_type === 'sick' && <tr>{labelCell('Medical Attachment:', 'مرفق الإجازة المرضية')}<td className="border border-neutral-900 p-3"><MedicalAttachmentInput file={medicalAttachment} onFile={setMedicalAttachment} /></td></tr>}
            <tr>{labelCell('Payment:', 'مدفوع الاجر / غير مدفوع الاجر / على حساب الشركة')}<td className="border border-neutral-900 p-0"><div className="grid grid-cols-[24px_1fr_24px_1fr_24px_1.4fr]"><button type="button" onClick={() => setPayment(false, true)} className="flex items-center justify-center border-r border-neutral-400 py-2"><CheckMark checked={!form.company_paid && form.paid === true} /></button><button type="button" onClick={() => setPayment(false, true)} className="border-r border-neutral-900 px-3 py-2 text-left text-[12px] font-semibold">Paid</button><button type="button" onClick={() => setPayment(false, false)} className="flex items-center justify-center border-r border-neutral-400 py-2"><CheckMark checked={!form.company_paid && form.paid === false} /></button><button type="button" onClick={() => setPayment(false, false)} className="border-r border-neutral-900 px-3 py-2 text-left text-[12px] font-semibold">Unpaid</button><button type="button" onClick={() => setPayment(true, true)} className="flex items-center justify-center border-r border-neutral-400 py-2"><CheckMark checked={form.company_paid} /></button><button type="button" onClick={() => setPayment(true, true)} className="px-3 py-2 text-left text-[12px] font-semibold">Company Paid</button></div></td></tr>
            <tr>{labelCell('Available Balance', 'الرصيد المتاح')}<td className="border border-neutral-900 px-3 py-2"><span className="text-xs font-semibold italic text-neutral-400">Confidential — available to approvers after submission</span></td></tr>
            <tr>{labelCell('Annual Leave Request Date:', 'تاريخ طلب الاجازة')}<td className="border border-neutral-900 px-3 py-2"><PickerInput type="date" value={form.request_date} onChange={v => set('request_date', v)} placeholder="YYYY-MM-DD" /></td></tr>
            <tr>{labelCell('Annual Leave start Date:', 'تاريخ بداية الأجازه')}<td className="border border-neutral-900 px-3 py-2"><PickerInput type="date" required value={form.start_date} placeholder="YYYY-MM-DD" onChange={v => set('start_date', v)} /></td></tr>
            <tr>{labelCell('Annual Leave End Date:', 'تاريخ انتهاء الأجازه')}<td className="border border-neutral-900 px-3 py-2"><PickerInput type="date" required value={form.end_date} placeholder="YYYY-MM-DD" onChange={v => set('end_date', v)} /></td></tr>
            <tr>{labelCell('The purpose:', 'الغرض')}<td className="border border-neutral-900 px-3 py-2">{form.company_paid ? <><select required value={form.company_paid_purpose} onChange={e => setCompanyPurpose(e.target.value)} className={FINP}><option value="">Select purpose</option>{COMPANY_PAID_PURPOSES.map(([value, label, ar]) => <option key={value} value={value}>{label} — {ar}</option>)}</select>{form.company_paid_purpose === 'other' && <input required value={form.purpose} onChange={e => set('purpose', e.target.value)} className={`${FINP} mt-2`} placeholder="Enter the reason" />}</> : <div className="flex flex-wrap gap-6">{leavePurposeOptions.map(option => { const { value, ar } = splitPurposeOption(option); return <button key={value} type="button" onClick={() => set('purpose', value)} className="flex items-center gap-2 text-[12px]"><CheckMark checked={form.purpose === value} /><span>{value}</span>{ar && <span className="text-neutral-500" dir="rtl">{ar}</span>}</button> })}</div>}</td></tr>
            {sigRows('Employee Name / signature:', 'إسم الموظف / توقيعه', form.employee_name)}
            {sigRows('Alternate Employee name / signature:', 'إسم الموظف البديل / توقيعه', '', 'alternate_employee_name')}
            {sigRows('Direct manager Name / signature', 'المدير المباشر / التوقيع', form.direct_manager_name)}
            {sigRows('Human Resource', 'موظف الموارد البشريه', HR_OFFICER)}
            {sigRows('Depot Manager Signature', 'توقيع مدير الموقع', depotManagerName)}
          </tbody></table>
          <div className="mt-2 flex items-center justify-between border-t-2 border-neutral-950 pt-2 text-[10px] font-bold"><span>Document No: <span className="text-red-600">SRS-HR-P02-F01</span> | <span className="text-red-600">Rev.: 03</span> | Rev. Date: 06/05/2026</span><span>| Page 1 of 1</span></div>
        </div>
      </div>
      <div className="flex justify-end border-t border-neutral-100 px-3 sm:px-4 py-3 sm:py-4">
        <button type="submit" disabled={saving || !form.employee_name} className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3 sm:py-2.5 text-sm font-bold text-white transition-all hover:bg-primary/90 disabled:opacity-60">
          {saving ? <><Loader2 className="h-4 w-4 animate-spin" />Submitting...</> : 'Submit Leave Request'}
        </button>
      </div>
    </form>
  )
}

function printOfficialLRF(d) {
  d = lrfTwoNameData(d)
  const checked = (v) => v ? '<span class="box">X</span>' : '<span class="box"></span>'
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>LRF</title><style>@page{size:A4 portrait;margin:0}*{box-sizing:border-box}body{margin:0;background:#fff;font-family:Arial,sans-serif;color:#000}.page{width:210mm;height:297mm;padding:12mm 13mm 8mm;display:flex;flex-direction:column}table{width:100%;border-collapse:collapse}.hdr{border:2px solid #000}.hdr td{border:2px solid #000}.logo{width:42mm;text-align:center;padding:5mm}.logo img{max-height:16mm;max-width:34mm}.title{text-align:center;font-weight:900;font-size:17pt}.ar{direction:rtl;text-align:right;font-weight:700}.sub{font-size:9pt;line-height:1.45;margin:3mm 0}.main{border:2px solid #000;flex:1}.main td{border:1px solid #000;font-size:9pt;vertical-align:middle}.lbl{width:34%;padding:2.5mm;background:#fff}.lbl b{display:block}.lbl span{display:block;direction:rtl;text-align:right;font-size:8pt}.val{padding:2.5mm}.box{display:inline-flex;width:12px;height:12px;border:1px solid #000;align-items:center;justify-content:center;font-size:8pt;font-weight:700}.inner td{padding:2mm;border-color:#000}.sig{height:11mm}.sig-name{height:6mm;color:#444;font-style:italic}.foot{border-top:2px solid #000;margin-top:2mm;padding-top:1.5mm;font-size:8pt;font-weight:700;display:flex;justify-content:space-between}.red{color:#c00}</style></head><body><div class="page"><table class="hdr"><tr><td class="logo"><img src="${window.location.origin}/logo.svg" alt="Rotem SRS Egypt"></td><td class="title">Leave Request Form (LRF)<div class="ar" style="text-align:center;font-size:12pt;margin-top:2mm">نموذج طلب اجازة</div></td></tr></table><div class="sub"><div style="display:flex;justify-content:space-between;font-weight:900"><span>■ Document purpose:</span><span dir="rtl">الغرض من النموذج:</span></div><div>This form is for employees to use to take a leave of annual, casual, sick leaves and early leave</div><div class="ar">هذا النموذج خاص برصيد الأجازات السنويه، الاجازات العارضه و الاجازات المرضي والأذونات</div><b>■ Details:</b></div><table class="main"><tbody><tr><td class="lbl"><b>Employee Name:</b><span>إسم الموظف</span></td><td class="val">${d.employee_name || ''}</td></tr><tr><td class="lbl"><b>Job Title:</b><span>المسمى الوظيفى</span></td><td class="val">${d.job_title || ''}</td></tr><tr><td class="lbl"><b>Department:</b><span>الإداره</span></td><td class="val">${d.department_label || d.department || ''}</td></tr><tr><td class="lbl"><b>Leave Type:</b><span>نوع الاذن</span></td><td style="padding:0"><table class="inner"><tr><td>${checked(d.leave_type==='annual')}</td><td>Annual Leave</td><td>${checked(d.leave_type==='casual')}</td><td>Casual Leave</td><td>${checked(d.leave_type==='sick')}</td><td>Sick Leave</td></tr><tr><td>${checked(d.leave_type==='early')}</td><td>Early Leave</td><td>From: ${normalizeTime(d.early_from) || ''}</td><td>To: ${normalizeTime(d.early_to) || ''}</td><td>( ${d.leave_type==='early' ? earlyDays(d.early_from,d.early_to) : ''} )</td><td>Day</td></tr></table></td></tr><tr><td class="lbl"><b>Paid/Unpaid:</b><span>مدفوع الاجر / غير مدفوع الاجر</span></td><td style="padding:0"><table class="inner"><tr><td>${checked(d.paid===true)}</td><td>Paid</td><td>${checked(d.paid===false)}</td><td>Unpaid</td></tr></table></td></tr><tr><td class="lbl"><b>Available Balance</b><span>الرصيد المتاح</span></td><td class="val">${formatDocumentBalance(d)}</td></tr><tr><td class="lbl"><b>Annual Leave Request Date:</b><span>تاريخ طلب الاجازة</span></td><td class="val">${fmtDate(d.request_date)}</td></tr><tr><td class="lbl"><b>Annual Leave start Date:</b><span>تاريخ بداية الأجازه</span></td><td class="val">${fmtDate(d.start_date)}</td></tr><tr><td class="lbl"><b>Annual Leave End Date:</b><span>تاريخ انتهاء الأجازه</span></td><td class="val">${fmtDate(d.end_date)}</td></tr><tr><td class="lbl"><b>The purpose:</b><span>الغرض</span></td><td class="val">${d.purpose || ''}</td></tr>${[['Employee Name / signature:', 'إسم الموظف / توقيعه', d.employee_name || ''], ['Alternate Employee name / signature:', 'إسم الموظف البديل / توقيعه', d.alternate_employee_name || ''], ['Direct manager Name / signature', 'المدير المباشر / التوقيع', d.manager_approver?.name || d.direct_manager_name || ''], ['Human Resource', 'موظف الموارد البشريه', HR_OFFICER], ['Depot Manager Signature', 'توقيع مدير الموقع', depotManagerNameFor(d)]].map(([en, ar, name]) => `<tr><td class="lbl" rowspan="2"><b>${en}</b><span>${ar}</span></td><td class="sig"></td></tr><tr><td class="sig-name">${name}</td></tr>`).join('')}</tbody></table><div class="foot"><span>Document No: <span class="red">SRS-HR-P02-F01</span> | <span class="red">Rev.: 03</span> | Rev. Date: 06/05/2026</span><span>| Page 1 of 1</span></div></div></body></html>`
  const w = window.open('', '_blank', 'width=860,height=1200')
  w.document.write(html)
  w.document.close()
  w.focus()
  setTimeout(() => w.print(), 600)
}

function printOfficialLRFGrid(d) {
  d = { ...lrfTwoNameData(d), available_balance: formatDocumentBalance(d) }
  const esc = (value) => String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

  const box = (checked) => `<span class="box">${checked ? 'X' : ''}</span>`
  const label = (en, ar) => `<td class="lbl"><b>${en}</b><span dir="rtl">${ar}</span></td>`
  // Blank out the direct-manager row when the same person signed both slots
  // (i.e. their direct manager IS the depot manager).
  const managerIsDepot = d.manager_approver?.id && d.approver?.id
                          ? d.manager_approver.id === d.approver.id
                          : false;
  const directNameOnForm = managerIsDepot ? '' : (d.manager_approver?.name || d.direct_manager_name || '');
  const sigRows = [
    ['Employee Name / signature:', 'إسم الموظف / توقيعه', d.employee_name],
    ['Alternate Employee name / signature:', 'إسم الموظف البديل / توقيعه', d.alternate_employee_name],
    ['Direct manager Name / signature', 'المدير المباشر / التوقيع', directNameOnForm],
    ['Human Resource', 'موظف الموارد البشريه', HR_OFFICER],
    ['Depot Manager Signature', 'توقيع مدير الموقع', d.approver?.name || DEPOT_MGR],
  ].map(([en, ar, name]) => {
    const displayName = en === 'Depot Manager Signature' ? depotManagerNameFor(d) : name
    return `
    <tr><td class="lbl" rowspan="2"><b>${en}</b><span dir="rtl">${ar}</span></td><td class="sig"></td></tr>
    <tr><td class="sig-name">${esc(displayName)}</td></tr>
  `
  }).join('')

  const leaveType = `
    <div class="cell-grid leave-grid top-row">
      <div class="check">${box(d.leave_type === 'annual')}</div><div class="txt">Annual Leave</div>
      <div class="check">${box(d.leave_type === 'casual')}</div><div class="txt">Casual Leave</div>
      <div class="check">${box(d.leave_type === 'sick')}</div><div class="txt last">Sick Leave</div>
    </div>
    <div class="cell-grid early-grid">
      <div class="check">${box(d.leave_type === 'early')}</div><div class="txt">Early Leave</div>
      <div class="txt">From: ${esc(normalizeTime(d.early_from))}</div>
      <div class="txt">To: ${esc(normalizeTime(d.early_to))}</div>
      <div class="txt center">( ${d.leave_type === 'early' ? esc(earlyDays(d.early_from, d.early_to)) : ''} )</div>
      <div class="txt last">Day</div>
    </div>`

  const paid = `
    <div class="cell-grid paid-grid">
      <div class="check">${box(d.paid === true)}</div><div class="txt">Paid</div>
      <div class="check">${box(d.paid === false)}</div><div class="txt last">Unpaid</div>
    </div>`

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>LRF</title>
<style>
@page{size:A4 portrait;margin:0}
*{box-sizing:border-box}
body{margin:0;background:#fff;font-family:Arial,sans-serif;color:#000}
.page{width:210mm;height:297mm;padding:12mm 13mm 8mm;display:flex;flex-direction:column}
table{width:100%;border-collapse:collapse}
.hdr{border-left:0;border-right:0;border-bottom:2px solid #000;border-top:0}
.hdr td{border-left:0;border-right:0;border-bottom:2px solid #000;border-top:0}
.hdr .logo{border-right:2px solid #000}
.logo{width:42mm;text-align:center;padding:5mm}
.logo img{max-height:16mm;max-width:34mm}
.title{text-align:center;font-weight:900;font-size:17pt}
.ar{direction:rtl;text-align:right;font-weight:700}
.sub{font-size:9pt;line-height:1.45;margin:3mm 0}
.main{border:2px solid #000;flex:1}
.main td{border:1px solid #000;font-size:9pt;vertical-align:middle}
.lbl{width:34%;padding:2.5mm;background:#fff}
.lbl b{display:block}
.lbl span{display:block;text-align:right;font-size:8pt}
.val{padding:2.5mm}
.split-cell{padding:0!important}
.cell-grid{display:grid;width:100%;min-height:11mm}
.leave-grid{grid-template-columns:8mm 1fr 8mm 1fr 8mm 1fr}
.early-grid{grid-template-columns:8mm 1fr 25mm 25mm 18mm 12mm}
.paid-grid{grid-template-columns:8mm 1fr 8mm 1fr}
.top-row{border-bottom:1px solid #000}
.check,.txt{display:flex;align-items:center;border-right:1px solid #000;padding:1.7mm 2mm;font-size:9pt}
.check{justify-content:center;padding-left:0;padding-right:0}
.txt.last{border-right:0}
.center{justify-content:center}
.box{display:inline-flex;width:12px;height:12px;border:1px solid #000;align-items:center;justify-content:center;font-size:8pt;font-weight:700;line-height:1}
.sig{height:11mm}
.sig-name{height:6mm;color:#444;font-style:italic;padding:1.5mm 2.5mm}
.foot{border-top:2px solid #000;margin-top:2mm;padding-top:1.5mm;font-size:8pt;font-weight:700;display:flex;justify-content:space-between}
.red{color:#c00}
.tracking{font-size:10pt;font-weight:900;margin:2mm 0 0;letter-spacing:.3pt}
</style>
</head>
<body>
<div class="page">
  <table class="hdr"><tr><td class="logo"><img src="${window.location.origin}/logo.svg" alt="Rotem SRS Egypt"></td><td class="title">Leave Request Form (LRF)<div class="ar" style="text-align:center;font-size:12pt;margin-top:2mm">نموذج طلب اجازة</div></td></tr></table>
  <p class="tracking">Tracking No: ${esc(d.tracking_no) || '<span style="color:#888;font-weight:normal;font-style:italic">__________</span>'}</p>
  <div class="sub"><div style="display:flex;justify-content:space-between;font-weight:900"><span>■ Document purpose:</span><span dir="rtl">الغرض من النموذج:</span></div><div>This form is for employees to use to take a leave of annual, casual, sick leaves and early leave</div><div class="ar">هذا النموذج خاص برصيد الأجازات السنويه، الاجازات العارضه و الاجازات المرضي والأذونات</div><b>■ Details:</b></div>
  <table class="main"><tbody>
    <tr>${label('Employee Name:', 'إسم الموظف')}<td class="val">${esc(d.employee_name)}</td></tr>
    <tr>${label('Job Title:', 'المسمى الوظيفى')}<td class="val">${esc(d.job_title)}</td></tr>
    <tr>${label('Department:', 'الإداره')}<td class="val">${esc(d.department_label || d.department)}</td></tr>
    <tr>${label('Leave Type:', 'نوع الاذن')}<td class="split-cell">${leaveType}</td></tr>
    <tr>${label('Paid/Unpaid:', 'مدفوع الاجر / غير مدفوع الاجر')}<td class="split-cell">${paid}</td></tr>
    <tr>${label('Available Balance', 'الرصيد المتاح')}<td class="val">${esc(d.available_balance)}</td></tr>
    <tr>${label('Annual Leave Request Date:', 'تاريخ طلب الاجازة')}<td class="val">${esc(fmtDate(d.request_date))}</td></tr>
    <tr>${label('Annual Leave start Date:', 'تاريخ بداية الأجازه')}<td class="val">${esc(fmtDate(d.start_date))}</td></tr>
    <tr>${label('Annual Leave End Date:', 'تاريخ انتهاء الأجازه')}<td class="val">${esc(fmtDate(d.end_date))}</td></tr>
    <tr>${label('The purpose:', 'الغرض')}<td class="val">${esc(d.purpose)}</td></tr>
    ${sigRows}
  </tbody></table>
  <div class="foot"><span>Document No: <span class="red">SRS-HR-P02-F01</span> | <span class="red">Rev.: 03</span> | Rev. Date: 06/05/2026</span><span>| Page 1 of 1</span></div>
</div>
</body>
</html>`

  const w = window.open('', '_blank', 'width=860,height=1200')
  w.document.write(html)
  w.document.close()
  w.focus()
  setTimeout(() => w.print(), 600)
}

const OTR_EMPTY = {
  employee_id: null, employee_name: '', job_title: '', department: '', department_label: '',
  direct_manager_name: '',
  ot_date: today(), start_time: '', end_time: '',
  explanation: '',
  overtime_results: '',
}

function OTRForm({ onSubmit, saving, prefill, onPrefillDone }) {
  const buildInitial = () => {
    if (!prefill) return { ...OTR_EMPTY }
    return {
      ...OTR_EMPTY,
      employee_id:         prefill.employee_id ?? null,
      employee_name:       prefill.employee_name ?? '',
      job_title:           prefill.job_title ?? '',
      department:          prefill.department ?? '',
      department_label:    prefill.department_label ?? '',
      direct_manager_name: prefill.direct_manager_name ?? '',
      ot_date:             prefill.ot_date ? String(prefill.ot_date).slice(0, 10) : today(),
      start_time:          prefill.start_time ? String(prefill.start_time).slice(0, 5) : '',
      end_time:            prefill.end_time   ? String(prefill.end_time).slice(0, 5)   : '',
      explanation:         prefill.explanation ?? '',
      overtime_results:    prefill.overtime_results ?? '',
    }
  }
  const [form, setForm] = useState(buildInitial)
  const [showResubmitBanner, setShowResubmitBanner] = useState(!!prefill)
  const overtimeResultOptions = useConfiguredOptions('otr_result_options', DEFAULT_OTR_RESULT_OPTIONS)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const hours = diffHours(form.start_time, form.end_time)

  useEffect(() => { if (prefill && onPrefillDone) onPrefillDone() }, [])

  const handleEmployeeSelect = (emp) => {
    const selectedManager = emp?.form_direct_manager || emp?.direct_manager || emp?.directManager
    const selectedManagerRole = selectedManager?.role || selectedManager?.user_role || selectedManager?.user?.role
    setForm(f => ({
      ...f,
      employee_id:      emp.id ?? null,
      employee_name:    emp.name ?? '',
      job_title:        emp.position ?? '',
      department:       emp.department ?? '',
      department_label: DEPT_LABEL[emp.department] ?? emp.department ?? '',
      direct_manager_name: selectedManager?.name && selectedManagerRole !== 'depot_manager'
        ? selectedManager.name
        : '',
    }))
    if (emp.id) {
      getEmployeeFormProfile(emp.id)
        .then(res => {
          const full = unwrapData(res)
          const mgr = full?.direct_manager || full?.directManager
          if (mgr?.name && (mgr?.role || mgr?.user_role) !== 'depot_manager') {
            setForm(f => ({ ...f, direct_manager_name: mgr.name }))
          }
        })
        .catch(() => {})
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden" style={{fontFamily:'Arial, sans-serif'}}>
      {showResubmitBanner && prefill && (
        <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex items-center gap-3">
          <CalendarClock className="w-4 h-4 text-amber-600 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold text-amber-800">Resubmitting rescheduled overtime request {prefill.tracking_no}</p>
            {prefill.reschedule_reason && (
              <p className="text-[11px] text-amber-700 mt-0.5">Reason: {prefill.reschedule_reason}</p>
            )}
            <p className="text-[11px] text-neutral-500 mt-0.5">Adjust the details below and submit as a new request.</p>
          </div>
          <button type="button" onClick={() => setShowResubmitBanner(false)}
            className="p-1 text-amber-600 hover:bg-amber-100 rounded"><X className="w-4 h-4" /></button>
        </div>
      )}
      {/* ══ PAGE HEADER — matches PDF ══ */}
      <table className="w-full border-collapse border-2 border-neutral-800 table-fixed">
        <tbody>
          <tr>
            <td className="border-r-2 border-neutral-800 w-[100px] sm:w-[160px] px-2 sm:px-3 py-2 align-middle">
              <img src="/logo.svg" alt="Rotem SRS Egypt" className="h-9 sm:h-14 w-auto object-contain mx-auto"
                onError={e => { e.target.style.display='none'; e.target.nextSibling.style.display='flex' }} />
              <div style={{display:'none'}} className="items-center gap-1">
                <span className="text-2xl font-black text-[#1b5e38] italic leading-none">Rotem</span>
                <div className="flex flex-col">
                  <span className="bg-[#1b5e38] text-white text-[8px] font-black px-1.5 py-px tracking-widest">SRS</span>
                  <span className="text-[7px] text-[#1b5e38] font-bold tracking-widest text-right mt-0.5">EGYPT</span>
                </div>
              </div>
            </td>
            <td className="text-center px-2 sm:px-4 py-2 sm:py-3 align-middle">
              <p className="text-sm sm:text-xl font-black text-secondary-800 tracking-wide leading-tight">Overtime Request Form</p>
              <p className="text-xs sm:text-sm font-bold text-secondary-700 mt-0.5 sm:mt-1">إذن عمل ساعات إضافيه</p>
            </td>
          </tr>
        </tbody>
      </table>

      <form onSubmit={e => { e.preventDefault(); onSubmit({ ...form, hours, tracking_no: null, status: 'pending', type: 'otr', created_at: new Date().toISOString() }) }} className="divide-y divide-neutral-100">

        {/* Employee + Date */}
        <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-neutral-100">
          <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[120px_1fr] divide-x divide-neutral-100">
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 bg-neutral-50"><p className="text-xs font-bold text-secondary-700 leading-tight">Employee Name</p><p className="text-[10px] text-neutral-400">إسم الموظف</p></div>
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 min-w-0"><EmployeeSearch onSelect={handleEmployeeSelect} initialName={form.employee_name} /></div>
          </div>
          <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[80px_1fr] divide-x divide-neutral-100">
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 bg-neutral-50"><p className="text-xs font-bold text-secondary-700">Date</p><p className="text-[10px] text-neutral-400">التاريخ</p></div>
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 min-w-0"><input type="date" required value={form.ot_date} onChange={e => set('ot_date', e.target.value)} className={INP} /></div>
          </div>
        </div>

        {/* Title + Department */}
        <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-neutral-100">
          <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[120px_1fr] divide-x divide-neutral-100">
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 bg-neutral-50"><p className="text-xs font-bold text-secondary-700">Title</p><p className="text-[10px] text-neutral-400">المسمى الوظيفي</p></div>
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 min-w-0"><input value={form.job_title} onChange={e => set('job_title', e.target.value)} className={INP} placeholder="Auto-filled" /></div>
          </div>
          <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[80px_1fr] divide-x divide-neutral-100">
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 bg-neutral-50"><p className="text-xs font-bold text-secondary-700">Department</p><p className="text-[10px] text-neutral-400">الإداره</p></div>
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 min-w-0"><input value={form.department_label || form.department} readOnly className={INP + ' bg-neutral-50 cursor-default'} placeholder="Auto-filled" /></div>
          </div>
        </div>

        {/* Overtime From / To / Hours */}
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_200px] divide-y sm:divide-y-0 sm:divide-x divide-neutral-100">
          <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[140px_1fr] divide-x divide-neutral-100">
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 bg-neutral-50"><p className="text-xs font-bold text-secondary-700 leading-tight">Overtime needed from</p><p className="text-[10px] text-neutral-400">العمل الإضافي من</p></div>
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 min-w-0"><input type="time" required value={form.start_time} onChange={e => set('start_time', e.target.value)} className={INP} /></div>
          </div>
          <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[40px_1fr] divide-x divide-neutral-100">
            <div className="px-3 sm:px-2 py-2.5 sm:py-3 bg-neutral-50 flex sm:items-center sm:justify-center">
              <p className="text-xs font-bold text-secondary-700">To <span className="sm:hidden text-[10px] font-normal text-neutral-400">— إلى</span></p>
            </div>
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 min-w-0"><input type="time" required value={form.end_time} onChange={e => set('end_time', e.target.value)} className={INP} /></div>
          </div>
          <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[1fr_80px] divide-x divide-neutral-100">
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 bg-neutral-50"><p className="text-xs font-bold text-secondary-700 leading-tight">Total not to exceed</p><p className="text-[10px] text-neutral-400">إجمالي الساعات</p></div>
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 flex items-center sm:justify-center">
              <span className="text-2xl sm:text-xl font-black text-primary">{hours}</span>
              <span className="ml-1.5 text-[10px] text-neutral-400 sm:hidden">hrs</span>
            </div>
          </div>
        </div>

        {/* Explanation */}
        <div className="divide-y divide-neutral-100">
          <div className="px-3 sm:px-4 py-2 bg-neutral-50">
            <p className="text-xs font-bold text-secondary-700 leading-tight">Detailed Explanation why over time is required</p>
            <p className="text-[10px] text-neutral-400">تفسير سبب إحتياج العمل لساعات إضافيه</p>
          </div>
          <div className="px-3 sm:px-4 py-2.5 sm:py-3">
            <textarea required value={form.explanation} onChange={e => set('explanation', e.target.value)} rows={4} className={INP + ' resize-none'} placeholder="Describe in detail why overtime is needed…" />
          </div>
        </div>

        {/* Overtime Results */}
        <div className="divide-y divide-neutral-100">
          <div className="px-3 sm:px-4 py-2 bg-neutral-50">
            <p className="text-xs font-bold text-secondary-700">Overtime Results</p>
            <p className="text-[10px] text-neutral-400">نتائج العمل لساعات إضافيه</p>
          </div>
          <div className="px-3 sm:px-4 py-2.5 sm:py-3">
            <div className="flex flex-wrap gap-2 mb-3">
              {overtimeResultOptions.map(option => (
                <button
                  key={option}
                  type="button"
                  onClick={() => set('overtime_results', option)}
                  className={`px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition-all ${
                    form.overtime_results === option
                      ? 'bg-primary text-white border-primary shadow-sm'
                      : 'bg-white text-neutral-600 border-neutral-200 hover:border-primary/40 hover:text-primary'
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
            <textarea value={form.overtime_results} onChange={e => set('overtime_results', e.target.value)} rows={4} className={INP + ' resize-none'} placeholder="Describe the results / outcomes of the overtime work…" />
          </div>
        </div>

        {/* Signatures */}
        {[
          ['Direct Manager Signature', 'توقيع مدير المباشر', ''],
          ['HR Signature', 'توقيع الموارد البشرية', ''],
          ['Depot Manager Signature', 'توقيع مدير الموقع', ''],
        ].map(([en, ar, val]) => (
          <div key={en} className="grid grid-cols-[130px_1fr] sm:grid-cols-[200px_1fr_100px_150px] divide-x divide-neutral-100">
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 bg-neutral-50"><p className="text-xs font-bold text-secondary-700 leading-tight">{en}</p><p className="text-[10px] text-neutral-400">{ar}</p></div>
            <div className="px-3 sm:px-4 py-3 sm:py-4 min-h-[48px] flex items-end"><p className="text-sm text-neutral-500 italic">{val}</p></div>
            <div className="hidden sm:flex px-4 py-3 bg-neutral-50 items-center border-l border-neutral-100"><p className="text-xs font-bold text-secondary-700">Date</p></div>
            <div className="hidden sm:block px-4 py-4 border-l border-neutral-100" />
          </div>
        ))}

        {/* Submit */}
        <div className="px-3 sm:px-6 py-3 sm:py-4 bg-neutral-50 flex justify-end">
          <button type="submit" disabled={saving || !form.employee_name}
            className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3 sm:py-2.5 bg-primary hover:bg-primary/90 text-white text-sm font-bold rounded-xl transition-all disabled:opacity-60">
            {saving ? <><Loader2 className="w-4 h-4 animate-spin" />Submitting…</> : 'Submit Overtime Request'}
          </button>
        </div>
      </form>

      {/* ══ FOOTER — Doc number bar at bottom like PDF ══ */}
      <div className="border-t-2 border-neutral-800 text-center text-[10px] font-bold py-1.5 px-2 bg-neutral-50 tracking-wide text-neutral-800">
        Document No:&nbsp;<span style={{color:'#c00'}}>SRS-HR-P02-F03</span>&nbsp;&nbsp;|&nbsp;&nbsp;<span style={{color:'#c00'}}>Rev.: 02</span>&nbsp;&nbsp;|&nbsp;&nbsp;Rev. Date: 04-May-2025&nbsp;&nbsp;|&nbsp;&nbsp;Page 1 of 1
      </div>
    </div>
  )
}

// ── Signature stamp display ───────────────────────────────────
function SigStamp({ label, name, date, sig }) {
  return (
    <div className="flex flex-col items-center gap-1 min-w-[120px]">
      <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide text-center">{label}</p>
      <div className="w-28 h-14 border border-dashed border-neutral-300 rounded-lg flex items-center justify-center bg-neutral-50 overflow-hidden">
        {sig
          ? <img src={sig} alt={label} className="max-h-12 max-w-full object-contain" />
          : <span className="text-[10px] text-neutral-300 italic">Pending</span>
        }
      </div>
      {name && <p className="text-[10px] font-semibold text-secondary-700 text-center">{name}</p>}
      {date && <p className="text-[10px] text-neutral-400">{fmtShort(date)}</p>}
    </div>
  )
}

// ── Approval steps progress bar ───────────────────────────────
function ApprovalProgress({ req }) {
  const approvedStatuses = ['approved', 'cancellation_pending', 'amendment_pending']
  const managerSkipped = ['manager_approved','hr_approved', ...approvedStatuses].includes(req.status)
    && !req.manager_approved_by
    && !req.manager_approved_at
  const steps = [
    { key: 'submitted', label: 'Submitted',       done: true,                                              date: req.created_at },
    { key: 'manager',   label: managerSkipped ? 'Manager Skipped' : 'Manager Approval', done: ['manager_approved','hr_approved', ...approvedStatuses].includes(req.status), date: req.manager_approved_at, name: managerSkipped ? 'Not assigned' : (req.employee?.user_manager?.name || req.employee?.userManager?.name || req.employee?.direct_manager?.name || req.employee?.directManager?.name || req.manager_approver?.name || req.direct_manager_name) },
    { key: 'hr',        label: 'HR Approval',     done: ['hr_approved', ...approvedStatuses].includes(req.status),  date: req.hr_approved_at,      name: req.hr_approver?.name },
    { key: 'depot',     label: 'Depot Approval',  done: approvedStatuses.includes(req.status),                        date: req.approved_at,         name: req.approver?.name },
  ]

  // Identify the current step (first not-done) so we can highlight it and show a summary banner.
  const currentIdx = steps.findIndex(s => !s.done)
  const isRejected = req.status === 'rejected'
  const isCancelled = req.status === 'cancelled' || req.status === 'withdrawn'
  const isComplete = req.status === 'approved'
  const isCancellationPending = req.status === 'cancellation_pending'
  const waitingOn = currentIdx >= 0 ? steps[currentIdx] : null

  let bannerTone = 'bg-amber-50 border-amber-200 text-amber-800'
  let bannerIcon = <Clock className="w-4 h-4 shrink-0" />
  let bannerText = ''
  let bannerSub = ''
  if (isRejected) {
    bannerTone = 'bg-red-50 border-red-200 text-red-700'
    bannerIcon = <XCircle className="w-4 h-4 shrink-0" />
    bannerText = req.rejecter?.name ? `Rejected by ${req.rejecter.name}` : 'Rejected'
    bannerSub = req.rejection_reason || ''
  } else if (isCancelled) {
    bannerTone = 'bg-neutral-100 border-neutral-200 text-neutral-600'
    bannerIcon = <Ban className="w-4 h-4 shrink-0" />
    bannerText = req.status === 'withdrawn' ? 'Withdrawn' : 'Cancelled'
  } else if (isCancellationPending) {
    bannerText = 'Cancellation Pending'
    bannerSub = req.cancellation_reason || 'Awaiting Depot Manager decision'
  } else if (isComplete) {
    bannerTone = 'bg-green-50 border-green-200 text-green-700'
    bannerIcon = <CheckCircle className="w-4 h-4 shrink-0" />
    bannerText = 'Fully approved'
    bannerSub = req.approver?.name ? `Finalized by ${req.approver.name}` : ''
  } else if (waitingOn) {
    bannerText = `Waiting on ${waitingOn.label.replace(' Approval', '')}`
    bannerSub = waitingOn.name || 'Assignee not set'
  }

  return (
    <div className="mt-1 mb-3">
      {bannerText && (
        <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 mb-3 ${bannerTone}`}>
          {bannerIcon}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold leading-tight">{bannerText}</p>
            {bannerSub && <p className="text-[11px] opacity-80 mt-0.5 break-words">{bannerSub}</p>}
          </div>
        </div>
      )}

      <div className="flex items-start gap-0">
        {steps.map((s, i) => {
          const isCurrent = !isRejected && !isCancelled && i === currentIdx
          return (
            <div key={s.key} className="flex-1 flex flex-col items-center relative min-w-0">
              {i > 0 && (
                <div className={`absolute top-2.5 right-1/2 w-full h-0.5 -z-0 ${s.done ? 'bg-green-400' : 'bg-neutral-200'}`} />
              )}
              <div className={`w-5 h-5 rounded-full flex items-center justify-center z-10 shrink-0 ${
                s.done ? 'bg-green-500 text-white' :
                isCurrent ? 'bg-amber-500 text-white ring-2 ring-amber-200' :
                'bg-neutral-200 text-neutral-400'
              }`}>
                {s.done ? <CheckCircle className="w-3.5 h-3.5" /> : <span className="text-[10px] font-bold">{i+1}</span>}
              </div>
              <p className={`text-[11px] font-semibold text-center mt-1 leading-tight px-0.5 ${
                isCurrent ? 'text-amber-700' : s.done ? 'text-secondary-700' : 'text-neutral-400'
              }`}>{s.label}</p>
              {s.name && <p className="text-[10px] text-neutral-400 text-center leading-tight px-0.5 break-words">{s.name}</p>}
              {s.date && <p className="text-[10px] text-neutral-400 text-center">{fmtShort(s.date)}</p>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── request detail modal ──────────────────────────────────────
function RequestDetailModal({ req, onClose, onManagerApprove, onHrApprove, onApprove, onReject, onReschedule, onCancel, onRequestCancellation, onCancelApproved, onApproveCancellation, onRejectCancellation, userRole, userDepartment, currentUserId, isDirectManager, hasHrApprovalAccess = false, hasFinalApprovalAccess = false, onUpdated, focusApproval = false }) {
  const { departments } = useLookups()
  const resolveDept = (raw) => {
    if (!raw) return ''
    const found = (departments || []).find(d => d.key === raw)
    return found?.label_en ?? found?.label_ar ?? raw
  }
  const [trackingDraft, setTrackingDraft]   = useState(req?.tracking_no || '')
  const [editingTracking, setEditingTracking] = useState(false)
  const [savingTracking, setSavingTracking] = useState(false)
  const [hrLeaveDraft, setHrLeaveDraft] = useState({
    leave_type: req?.leave_type || 'annual',
    paid: req?.paid !== false,
    start_date: req?.start_date ? String(req.start_date).slice(0, 10) : '',
    end_date: req?.end_date ? String(req.end_date).slice(0, 10) : '',
    early_from: normalizeTime(req?.early_from),
    early_to: normalizeTime(req?.early_to),
  })
  const [otrDraft, setOtrDraft] = useState({
    ot_date: req?.ot_date ? String(req.ot_date).slice(0, 10) : '',
    start_time: normalizeTime(req?.start_time),
    end_time: normalizeTime(req?.end_time),
  })
  const [medicalAttachmentUrl, setMedicalAttachmentUrl] = useState('')
  const [loadingMedicalAttachment, setLoadingMedicalAttachment] = useState(false)
  const [savingDetails, setSavingDetails] = useState(false)
  const [detailsSaved, setDetailsSaved] = useState(false)
  const [showAmendment, setShowAmendment] = useState(false)
  const [amendmentReason, setAmendmentReason] = useState('')
  const [amendmentDraft, setAmendmentDraft] = useState({
    leave_type: req?.leave_type || 'annual', paid: req?.paid !== false,
    start_date: req?.start_date ? String(req.start_date).slice(0, 10) : '',
    end_date: req?.end_date ? String(req.end_date).slice(0, 10) : '',
    early_from: normalizeTime(req?.early_from), early_to: normalizeTime(req?.early_to),
    purpose: req?.purpose || '', ot_date: req?.ot_date ? String(req.ot_date).slice(0, 10) : '',
    start_time: normalizeTime(req?.start_time), end_time: normalizeTime(req?.end_time),
    explanation: req?.explanation || '', overtime_results: req?.overtime_results || '',
  })
  const [savingAmendment, setSavingAmendment] = useState(false)
  const approvalActionsRef = useRef(null)

  useEffect(() => {
    setTrackingDraft(req?.tracking_no || '')
    setEditingTracking(false)
  }, [req?.tracking_no, req?.id])

  useEffect(() => {
    setHrLeaveDraft({
      leave_type: req?.leave_type || 'annual',
      paid: req?.paid !== false,
      start_date: req?.start_date ? String(req.start_date).slice(0, 10) : '',
      end_date: req?.end_date ? String(req.end_date).slice(0, 10) : '',
      early_from: normalizeTime(req?.early_from),
      early_to: normalizeTime(req?.early_to),
    })
  }, [req?.id, req?.leave_type, req?.paid, req?.start_date, req?.end_date, req?.early_from, req?.early_to])

  useEffect(() => {
    setOtrDraft({
      ot_date: req?.ot_date ? String(req.ot_date).slice(0, 10) : '',
      start_time: normalizeTime(req?.start_time),
      end_time: normalizeTime(req?.end_time),
    })
  }, [req?.id, req?.ot_date, req?.start_time, req?.end_time])

  useEffect(() => {
    let objectUrl = ''
    if (!req?.id || !req?.medical_attachment_name) {
      setMedicalAttachmentUrl('')
      return undefined
    }
    setLoadingMedicalAttachment(true)
    getLeaveMedicalAttachment(req.id)
      .then(blob => {
        objectUrl = URL.createObjectURL(blob)
        setMedicalAttachmentUrl(objectUrl)
      })
      .catch(() => setMedicalAttachmentUrl(''))
      .finally(() => setLoadingMedicalAttachment(false))
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [req?.id, req?.medical_attachment_name])

  useEffect(() => {
    if (!focusApproval || !req) return
    const timer = window.setTimeout(() => {
      approvalActionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      approvalActionsRef.current?.focus({ preventScroll: true })
    }, 120)
    return () => window.clearTimeout(timer)
  }, [focusApproval, req])

  if (!req) return null
  const fullEmployeeName = req.employee?.name || req.employee_name
  const isLRF       = req.type === 'lrf'
  const isDepotAdmin = userRole === 'admin' || userRole === 'depot_manager'
  const canHrApprove = userRole === 'admin' || userRole === 'hr' || hasHrApprovalAccess
  const canFinalize  = userRole === 'admin' || hasFinalApprovalAccess
  const isHR         = isDepotAdmin || canHrApprove
  const canWithdraw  = ['pending','manager_approved','hr_approved','approved'].includes(req.status)
    && req.user_id != null
    && currentUserId != null
    && String(req.user_id) === String(currentUserId)
    && !['admin', 'depot_manager', 'hr', 'manager'].includes(userRole)
  const canCancelApproved = req.can_cancel_approved
    ?? (req.status === 'approved' && isDepotAdmin)
  const canRequestCancellation = req.can_request_cancellation
    ?? (req.status === 'approved' && canHrApprove && !isDepotAdmin)
  const hasNoDirectManager = req.manager_step_can_be_skipped
    ?? (!req.employee?.user_manager_id && !req.employee?.direct_manager_id)
  const awaitingHrApproval = req.can_approve_hr
    || req.status === 'manager_approved'
    || (req.status === 'pending' && hasNoDirectManager)
  const canEditTracking = isHR
    && (awaitingHrApproval || ['hr_approved', 'approved'].includes(req.status))
  const canEditHrLeave = isLRF
    && ['pending', 'manager_approved', 'hr_approved'].includes(req.status)
    && (isDirectManager || canHrApprove || isDepotAdmin)
  const canEditOtr = !isLRF
    && ['pending', 'manager_approved', 'hr_approved'].includes(req.status)
    && (isDirectManager || canHrApprove || isDepotAdmin)
  const canViewLeaveBalance = isLRF
    && req.available_balance !== null
    && req.available_balance !== undefined
    && (isHR || isDirectManager || ['approved', 'cancellation_pending', 'amendment_pending'].includes(req.status))
  const canRequestAmendment = req.status === 'approved'
    && (String(req.user_id || '') === String(currentUserId || '') || isDirectManager || isHR)
  const pendingAmendment = req.pending_amendment || req.pendingAmendment
  const hrEarlyDays = hrLeaveDraft.leave_type === 'early'
    ? earlyDays(hrLeaveDraft.early_from, hrLeaveDraft.early_to)
    : ''
  const leavePeriod = req.leave_type === 'early' && req.early_from && req.early_to
    ? `${fmtShort(req.start_date)} · From ${normalizeTime(req.early_from)} to ${normalizeTime(req.early_to)} (${fmtDays(req.days)} days)`
    : `${fmtShort(req.start_date)} → ${fmtShort(req.end_date)} (${fmtDays(req.days)} days)`
  // Leave classification sent with HR / final approval and "Save changes".
  // Returns null (after telling the user) when the draft is not valid.
  const hrLeavePayload = () => {
    const early = hrLeaveDraft.leave_type === 'early'
    if (early && !hrEarlyDays) {
      alert('Enter a valid Early Leave From and To time.')
      return null
    }
    const start = hrLeaveDraft.start_date
    const end = early ? start : hrLeaveDraft.end_date
    if (!start || !end) {
      alert('Enter the leave date.')
      return null
    }
    if (end < start) {
      alert('The To date must be on or after the From date.')
      return null
    }
    return {
      leave_type: hrLeaveDraft.leave_type,
      paid: hrLeaveDraft.paid,
      start_date: start,
      end_date: end,
      early_from: early ? normalizeTime(hrLeaveDraft.early_from) : null,
      early_to: early ? normalizeTime(hrLeaveDraft.early_to) : null,
    }
  }
  const submitHrApproval = () => {
    if (!isLRF) {
      onHrApprove(req.id, otrDraft)
      return
    }
    const payload = hrLeavePayload()
    if (payload) onHrApprove(req.id, payload)
  }
  const submitFinalApproval = () => {
    if (!isLRF) {
      onApprove(req.id, otrDraft)
      return
    }
    const payload = hrLeavePayload()
    if (payload) onApprove(req.id, payload)
  }
  const submitManagerApproval = () => {
    onManagerApprove(req.id, isLRF ? {} : otrDraft)
  }
  const saveDetails = async () => {
    let payload
    if (isLRF) {
      payload = hrLeavePayload()
      if (!payload) return
    } else {
      payload = otrDraft
    }
    try {
      setSavingDetails(true)
      await updateLeaveDetails(req.id, payload)
      setDetailsSaved(true)
      setTimeout(() => setDetailsSaved(false), 2000)
      onUpdated?.()
    } catch (e) {
      alert(e.message || 'Could not save changes')
    } finally {
      setSavingDetails(false)
    }
  }
  const submitAmendment = async () => {
    if (!amendmentReason.trim()) { alert('Enter the reason for this amendment.'); return }
    const payload = isLRF
      ? {
          reason: amendmentReason.trim(), leave_type: amendmentDraft.leave_type,
          paid: amendmentDraft.paid, start_date: amendmentDraft.start_date,
          end_date: amendmentDraft.end_date || amendmentDraft.start_date,
          early_from: amendmentDraft.leave_type === 'early' ? amendmentDraft.early_from : null,
          early_to: amendmentDraft.leave_type === 'early' ? amendmentDraft.early_to : null,
          purpose: amendmentDraft.purpose,
        }
      : {
          reason: amendmentReason.trim(), ot_date: amendmentDraft.ot_date,
          start_time: amendmentDraft.start_time, end_time: amendmentDraft.end_time,
          explanation: amendmentDraft.explanation,
          overtime_results: amendmentDraft.overtime_results,
        }
    try {
      setSavingAmendment(true)
      await requestLeaveAmendment(req.id, payload)
      await onUpdated?.()
      onClose()
    } catch (e) { alert(e.message || 'Could not request amendment') }
    finally { setSavingAmendment(false) }
  }
  const decideAmendment = async (approved) => {
    try {
      setSavingAmendment(true)
      if (approved) await approveLeaveAmendment(req.id)
      else {
        const reason = window.prompt('Why is the amendment being rejected?')
        if (!reason?.trim()) return
        await rejectLeaveAmendment(req.id, reason.trim())
      }
      await onUpdated?.()
      onClose()
    } catch (e) { alert(e.message || 'Could not process amendment') }
    finally { setSavingAmendment(false) }
  }
  const signatureParties = req.signature_parties || req.signatureParties || {}
  const employeeSignatureParty = signatureParties.employee || req.employee || null
  const alternateSignatureParty = signatureParties.alternate_employee || signatureParties.alternateEmployee
    || req.alternate_employee || req.alternateEmployee || null
  const directSignatureParty = signatureParties.direct_manager || signatureParties.directManager || null
  const hrSignatureParty = signatureParties.hr || null
  const depotSignatureParty = signatureParties.depot_manager || signatureParties.depotManager || null
  const saveTracking = async () => {
    const value = trackingDraft.trim()
    if (!value) { alert('Tracking number cannot be empty'); return }
    setSavingTracking(true)
    try {
      const response = await updateLeaveTrackingNo(req.id, value)
      const updated = response?.data || { ...req, tracking_no: value }
      setTrackingDraft(updated.tracking_no || value)
      setEditingTracking(false)
      await onUpdated?.(updated)
    } catch (e) {
      alert(e.message || 'Failed to update tracking number')
    } finally {
      setSavingTracking(false)
    }
  }

  const trackingMissing = !req.tracking_no || /-(\s*)$/.test(req.tracking_no)
  const confirmMissing = (action) => {
    if (trackingMissing) {
      const ok = window.confirm(`This request has no tracking number set. ${action} without it?`)
      if (!ok) return false
    }
    return true
  }
  const handlePrintClick = () => {
    if (!confirmMissing('Print')) return
    return printRequestWord(req)
  }
  const handleDownloadWord = () => {
    if (!confirmMissing('Download')) return
    return downloadRequestWord(req)
  }

  return createPortal(
    <div className="fixed inset-0 w-screen h-screen z-[100] flex items-center justify-center p-2 sm:p-4 isolate">
      <div className="fixed inset-0 w-screen h-screen bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[95vh] sm:max-h-[90vh] overflow-hidden flex flex-col isolate">

        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-neutral-100 bg-white shrink-0 z-30">
          <div className="min-w-0 flex-1 mr-3">
            <p className="text-sm font-bold text-secondary-700">{isLRF ? 'Leave Request (LRF)' : 'Overtime Request (OTR)'}</p>

            {canEditTracking && editingTracking ? (
              <div className="mt-1 flex items-center gap-1.5">
                <input
                  value={trackingDraft}
                  onChange={e => setTrackingDraft(e.target.value)}
                  placeholder={isLRF ? 'LRF-EG1-001-2027' : 'OTR-EG1-001-2027'}
                  autoFocus
                  className="text-xs px-2 py-1 border border-primary rounded-md outline-none focus:ring-1 focus:ring-primary w-44"
                  onKeyDown={e => { if (e.key === 'Enter') saveTracking(); if (e.key === 'Escape') { setEditingTracking(false); setTrackingDraft(req.tracking_no || '') } }}
                />
                <button onClick={saveTracking} disabled={savingTracking}
                  className="px-2 py-1 text-[10px] font-bold text-white bg-green-600 hover:bg-green-700 rounded-md disabled:opacity-50">
                  {savingTracking ? '…' : 'Save'}
                </button>
                <button onClick={() => { setEditingTracking(false); setTrackingDraft(req.tracking_no || '') }}
                  className="px-2 py-1 text-[10px] font-bold text-neutral-500 hover:bg-neutral-100 rounded-md">
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 mt-1">
                <p className={`text-xs ${trackingMissing ? 'text-amber-600 italic font-semibold' : 'text-neutral-400'}`}>
                  {trackingMissing ? 'No tracking number' : req.tracking_no}
                </p>
                {canEditTracking && (
                  <button onClick={() => setEditingTracking(true)}
                    className="text-[10px] font-bold text-primary hover:underline">
                    {trackingMissing ? '+ Set' : 'Edit'}
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <StatusBadge status={req.status} />
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-400"><X className="w-4 h-4" /></button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">

        {/* Approval progress */}
        <div className="px-4 sm:px-6 pt-4">
          <ApprovalProgress req={req} />
        </div>

        {/* Details */}
        <div className="px-4 sm:px-6 pb-4 divide-y divide-neutral-100 text-sm">
          {[
            ['Employee',   fullEmployeeName],
            ['Job Title',  req.job_title],
            ['Department', req.department_label || resolveDept(req.department)],
            isLRF ? ['Leave Type', req.leave_type?.replace('_',' ')] : ['Date', fmtShort(req.ot_date)],
            isLRF ? ['Period', leavePeriod] : ['Time', `${req.start_time} – ${req.end_time} (${displayOvertimeHours(req.hours)}h)`],
            isLRF ? ['Paid', req.paid ? 'Paid' : 'Unpaid'] : ['Explanation', req.explanation],
            canViewLeaveBalance ? ['Available Balance', `${formatBalanceDisplay(req)} days`] : null,
            isLRF ? ['Purpose', req.purpose] : (req.overtime_results ? ['Overtime Results', req.overtime_results] : null),
            req.rejection_reason  ? ['Rejection Reason',  req.rejection_reason]  : null,
            req.rejecter?.name ? ['Rejected By', req.rejecter.name] : null,
            req.rejected_at ? ['Rejected At', fmtShort(req.rejected_at)] : null,
            req.reschedule_reason ? ['Reschedule Reason', req.reschedule_reason] : null,
            ['Submitted', fmtShort(req.created_at)],
          ].filter(Boolean).map(([k, v]) => v ? (
            <div key={k} className="py-2.5 grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-1 sm:gap-2">
              <span className="text-[10px] sm:text-xs font-semibold text-neutral-400 uppercase tracking-wide">{k}</span>
              <span className="text-secondary-700 font-medium break-words">{v}</span>
            </div>
          ) : null)}
        </div>

        {isLRF && req.leave_type === 'sick' && req.medical_attachment_name && (
          <div className="mx-4 mb-4 rounded-xl border border-violet-200 bg-violet-50/50 p-4 sm:mx-6">
            <div className="mb-3 flex items-center gap-2"><Paperclip className="h-4 w-4 text-violet-600" /><p className="text-xs font-bold uppercase tracking-wide text-violet-700">Medical Attachment</p></div>
            {loadingMedicalAttachment ? (
              <div className="flex items-center gap-2 py-4 text-xs text-neutral-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading attachment...</div>
            ) : medicalAttachmentUrl ? (
              <a href={medicalAttachmentUrl} target="_blank" rel="noreferrer" className="block">
                <img src={medicalAttachmentUrl} alt="Medical insurance attachment" className="max-h-72 w-full rounded-lg border border-violet-200 bg-white object-contain" />
                <p className="mt-2 truncate text-xs font-semibold text-violet-700">{req.medical_attachment_name} · Open full image</p>
              </a>
            ) : <p className="text-xs text-red-600">Attachment could not be loaded.</p>}
          </div>
        )}

        {canEditHrLeave && (
          <div className="mx-6 mb-4 rounded-lg border border-purple-200 bg-purple-50/60 p-4">
            <div className="mb-3">
              <p className="text-xs font-bold uppercase tracking-wide text-purple-700">HR Leave Classification</p>
              <p className="mt-1 text-xs text-neutral-500">Review or correct the leave details before approval.</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className={LBL}>Leave Type</span>
                <select
                  value={hrLeaveDraft.leave_type}
                  onChange={e => setHrLeaveDraft(d => ({ ...d, leave_type: e.target.value }))}
                  className={INP}
                >
                  <option value="annual">Annual Leave</option>
                  <option value="casual">Casual Leave</option>
                  <option value="sick">Sick Leave</option>
                  <option value="early">Early Leave</option>
                </select>
              </label>
              <label className="block">
                <span className={LBL}>Payment</span>
                <select
                  value={hrLeaveDraft.paid ? 'paid' : 'unpaid'}
                  onChange={e => setHrLeaveDraft(d => ({ ...d, paid: e.target.value === 'paid' }))}
                  className={INP}
                >
                  <option value="paid">Paid</option>
                  <option value="unpaid">Unpaid</option>
                </select>
              </label>
            </div>
            {hrLeaveDraft.leave_type !== 'early' && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <label className="block">
                  <span className={LBL}>From Date</span>
                  <input
                    type="date"
                    value={hrLeaveDraft.start_date}
                    onChange={e => setHrLeaveDraft(d => ({
                      ...d,
                      start_date: e.target.value,
                      end_date: d.end_date && d.end_date >= e.target.value ? d.end_date : e.target.value,
                    }))}
                    className={INP}
                  />
                </label>
                <label className="block">
                  <span className={LBL}>To Date</span>
                  <input
                    type="date"
                    value={hrLeaveDraft.end_date}
                    min={hrLeaveDraft.start_date || undefined}
                    onChange={e => setHrLeaveDraft(d => ({ ...d, end_date: e.target.value }))}
                    className={INP}
                  />
                </label>
              </div>
            )}
            {hrLeaveDraft.leave_type === 'early' && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-[1.2fr_1fr_1fr_auto] items-end gap-3">
                <label className="block">
                  <span className={LBL}>Date</span>
                  <input
                    type="date"
                    value={hrLeaveDraft.start_date}
                    onChange={e => setHrLeaveDraft(d => ({ ...d, start_date: e.target.value, end_date: e.target.value }))}
                    className={INP}
                  />
                </label>
                <label className="block">
                  <span className={LBL}>From</span>
                  <input
                    type="time"
                    value={hrLeaveDraft.early_from}
                    onChange={e => setHrLeaveDraft(d => ({ ...d, early_from: e.target.value }))}
                    className={INP}
                  />
                </label>
                <label className="block">
                  <span className={LBL}>To</span>
                  <input
                    type="time"
                    value={hrLeaveDraft.early_to}
                    onChange={e => setHrLeaveDraft(d => ({ ...d, early_to: e.target.value }))}
                    className={INP}
                  />
                </label>
                <div className="h-[38px] min-w-16 rounded-lg border border-purple-200 bg-white px-3 flex items-center justify-center text-sm font-bold text-purple-700">
                  {hrEarlyDays || '0'} day
                </div>
              </div>
            )}
            <div className="mt-3 flex items-center justify-end gap-2">
              {detailsSaved && <span className="text-xs font-semibold text-green-600">Saved</span>}
              <button onClick={saveDetails} disabled={savingDetails}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold disabled:opacity-60">
                {savingDetails ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</> : 'Save changes'}
              </button>
            </div>
          </div>
        )}

        {canEditOtr && (
          <div className="mx-6 mb-4 rounded-lg border border-blue-200 bg-blue-50/60 p-4">
            <div className="mb-3">
              <p className="text-xs font-bold uppercase tracking-wide text-blue-700">OTR Timing Review</p>
              <p className="mt-1 text-xs text-neutral-500">Review or correct the approved overtime date and hours.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block">
                <span className={LBL}>Date</span>
                <input type="date" value={otrDraft.ot_date} onChange={e => setOtrDraft(d => ({ ...d, ot_date: e.target.value }))} className={INP} />
              </label>
              <label className="block">
                <span className={LBL}>From</span>
                <input type="time" value={otrDraft.start_time} onChange={e => setOtrDraft(d => ({ ...d, start_time: e.target.value }))} className={INP} />
              </label>
              <label className="block">
                <span className={LBL}>To</span>
                <input type="time" value={otrDraft.end_time} onChange={e => setOtrDraft(d => ({ ...d, end_time: e.target.value }))} className={INP} />
              </label>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 flex-wrap">
              <p className="text-xs font-semibold text-blue-700">
                Total: {diffHours(otrDraft.start_time, otrDraft.end_time) || 0} hours
              </p>
              <div className="flex items-center gap-2">
                {detailsSaved && <span className="text-xs font-semibold text-green-600">Saved</span>}
                <button onClick={saveDetails} disabled={savingDetails}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-60">
                  {savingDetails ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</> : 'Save changes'}
                </button>
              </div>
            </div>
          </div>
        )}

        {showAmendment && canRequestAmendment && (
          <div className="mx-6 mb-4 p-4 border border-blue-200 bg-blue-50 rounded-lg space-y-3">
            <div>
              <p className="text-xs font-bold text-blue-800 uppercase">Request an amendment</p>
              <p className="text-xs text-blue-600 mt-1">The approved request remains effective until Depot Manager approves these changes.</p>
            </div>
            {isLRF ? (
              <div className="grid grid-cols-2 gap-3">
                <label><span className={LBL}>Leave type</span><select className={INP} value={amendmentDraft.leave_type} onChange={e => setAmendmentDraft(d => ({...d, leave_type:e.target.value}))}><option value="annual">Annual</option><option value="casual">Casual</option><option value="sick">Sick</option><option value="early">Early Leave</option></select></label>
                <label><span className={LBL}>Payment</span><select className={INP} value={amendmentDraft.paid ? '1':'0'} onChange={e => setAmendmentDraft(d => ({...d, paid:e.target.value === '1'}))}><option value="1">Paid</option><option value="0">Unpaid</option></select></label>
                <label><span className={LBL}>From date</span><input type="date" className={INP} value={amendmentDraft.start_date} onChange={e => setAmendmentDraft(d => ({...d, start_date:e.target.value}))}/></label>
                <label><span className={LBL}>To date</span><input type="date" className={INP} value={amendmentDraft.end_date} onChange={e => setAmendmentDraft(d => ({...d, end_date:e.target.value}))}/></label>
                {amendmentDraft.leave_type === 'early' && <><label><span className={LBL}>From time</span><input type="time" className={INP} value={amendmentDraft.early_from} onChange={e => setAmendmentDraft(d => ({...d, early_from:e.target.value}))}/></label><label><span className={LBL}>To time</span><input type="time" className={INP} value={amendmentDraft.early_to} onChange={e => setAmendmentDraft(d => ({...d, early_to:e.target.value}))}/></label></>}
                <label className="col-span-2"><span className={LBL}>Purpose</span><textarea className={INP} rows={2} value={amendmentDraft.purpose} onChange={e => setAmendmentDraft(d => ({...d, purpose:e.target.value}))}/></label>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <label className="col-span-2"><span className={LBL}>Date</span><input type="date" className={INP} value={amendmentDraft.ot_date} onChange={e => setAmendmentDraft(d => ({...d, ot_date:e.target.value}))}/></label>
                <label><span className={LBL}>From</span><input type="time" className={INP} value={amendmentDraft.start_time} onChange={e => setAmendmentDraft(d => ({...d, start_time:e.target.value}))}/></label>
                <label><span className={LBL}>To</span><input type="time" className={INP} value={amendmentDraft.end_time} onChange={e => setAmendmentDraft(d => ({...d, end_time:e.target.value}))}/></label>
                <label className="col-span-2"><span className={LBL}>Explanation</span><textarea className={INP} rows={2} value={amendmentDraft.explanation} onChange={e => setAmendmentDraft(d => ({...d, explanation:e.target.value}))}/></label>
                <label className="col-span-2"><span className={LBL}>Overtime result</span><textarea className={INP} rows={2} value={amendmentDraft.overtime_results} onChange={e => setAmendmentDraft(d => ({...d, overtime_results:e.target.value}))}/></label>
              </div>
            )}
            <label className="block"><span className={LBL}>Reason for amendment</span><textarea className={INP} rows={2} value={amendmentReason} onChange={e => setAmendmentReason(e.target.value)} placeholder="Required for the audit history"/></label>
            <div className="flex justify-end gap-2"><button onClick={() => setShowAmendment(false)} className="px-4 py-2 text-xs font-semibold text-neutral-600">Close</button><button onClick={submitAmendment} disabled={savingAmendment} className="px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-bold disabled:opacity-60">Submit amendment</button></div>
          </div>
        )}

        {req.status === 'amendment_pending' && pendingAmendment && (
          <div className="mx-6 mb-4 p-4 border border-blue-200 bg-blue-50 rounded-lg">
            <p className="text-xs font-bold text-blue-800 uppercase">Amendment awaiting Depot Manager</p>
            <p className="text-xs text-blue-700 mt-1">Requested by {pendingAmendment.requester?.name || 'User'}: {pendingAmendment.reason}</p>
            <div className="mt-3 divide-y divide-blue-100 border-y border-blue-100">
              {Object.entries(pendingAmendment.proposed_data || {}).map(([field, value]) => <div key={field} className="grid grid-cols-3 gap-2 py-2 text-xs"><span className="font-semibold text-neutral-500">{field.replaceAll('_',' ')}</span><span className="text-neutral-500">{String(pendingAmendment.original_data?.[field] ?? '-')}</span><span className="font-semibold text-blue-800">{String(value ?? '-')}</span></div>)}
            </div>
          </div>
        )}

        {/* Each slot reads from the same server-resolved signature source. */}
        {(
          <div className="px-6 pb-4 border-t border-neutral-100">
            <p className="text-xs font-bold text-neutral-400 uppercase tracking-wide mb-3 pt-3">Signatures</p>
            <div className="flex gap-4 flex-wrap">
              <SigStamp label="Employee" name={employeeSignatureParty?.name || req.employee_name} date={req.created_at} sig={employeeSignatureParty?.e_signature} />
              {req.type === 'lrf' && req.alternate_employee_name && (
                <SigStamp label="Alternate Employee" name={alternateSignatureParty?.name || req.alternate_employee_name} sig={alternateSignatureParty?.e_signature} />
              )}
              <SigStamp label="Direct Manager" name={directSignatureParty?.name || req.manager_approver?.name} date={req.manager_approved_at} sig={['rejected', 'cancelled'].includes(req.status) ? null : (directSignatureParty?.e_signature || req.manager_signature)} />
              <SigStamp label="HR Officer"     name={hrSignatureParty?.name || req.hr_approver?.name}           date={req.hr_approved_at}      sig={['rejected', 'cancelled'].includes(req.status) ? null : (hrSignatureParty?.e_signature || req.hr_signature)} />
              <SigStamp label="Depot Manager"  name={depotSignatureParty?.name || req.approver?.name}           date={['rejected', 'cancelled'].includes(req.status) ? null : req.approved_at} sig={['approved', 'amendment_pending', 'cancellation_pending'].includes(req.status) ? (depotSignatureParty?.e_signature || req.depot_signature) : null} />
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 border-t border-neutral-100 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2 justify-start">
            <button
              onClick={handlePrintClick}
              aria-label="Print"
              className="flex items-center justify-center w-11 h-11 sm:w-10 sm:h-10 text-neutral-500 hover:text-secondary border border-neutral-200 rounded-xl hover:bg-neutral-50 transition-all">
              <Printer className="w-4 h-4" />
            </button>
            <button
              onClick={handleDownloadWord}
              aria-label="Download Word"
              className="flex items-center justify-center w-11 h-11 sm:w-10 sm:h-10 text-white bg-primary hover:bg-primary-600 rounded-xl transition-all">
              <Download className="w-4 h-4" />
            </button>
          </div>

          <div
            ref={approvalActionsRef}
            tabIndex={-1}
            className={`flex flex-col sm:flex-row gap-2 items-stretch sm:items-center sm:flex-wrap sm:justify-end rounded-lg outline-none ${focusApproval ? 'ring-2 ring-amber-300 ring-offset-4' : ''}`}
          >
            {canWithdraw && (
              <button onClick={() => onCancel(req.id)}
                title={req.status === 'approved' ? 'Request Cancellation' : 'Cancel'} aria-label={req.status === 'approved' ? 'Request Cancellation' : 'Cancel'}
                className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-neutral-600 sm:text-neutral-500 bg-neutral-100 hover:bg-neutral-200 border border-neutral-200 rounded-xl transition-all text-sm font-semibold sm:font-normal">
                <Ban className="w-4 h-4" />
                <span className="sm:hidden">{req.status === 'approved' ? 'Request Cancellation' : 'Cancel'}</span>
              </button>
            )}

            {canCancelApproved && (
              <button onClick={() => onCancelApproved(req.id)}
                title={`Cancel Fully Approved ${isLRF ? 'Leave' : 'Overtime'}`} aria-label={`Cancel Fully Approved ${isLRF ? 'Leave' : 'Overtime'}`}
                className="w-full sm:w-auto min-h-[44px] px-4 flex items-center justify-center gap-2 text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-all text-sm font-semibold">
                <Ban className="w-4 h-4" />
                <span>Cancel Approved {isLRF ? 'Leave' : 'Overtime'}</span>
              </button>
            )}

            {canRequestCancellation && (
              <button onClick={() => onRequestCancellation(req.id)}
                title="Request Cancellation" aria-label="Request Cancellation"
                className="w-full sm:w-auto min-h-[44px] px-4 flex items-center justify-center gap-2 text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-all text-sm font-semibold">
                <Ban className="w-4 h-4" />
                <span>Request Cancellation</span>
              </button>
            )}

            {canRequestAmendment && (
              <button onClick={() => setShowAmendment(true)}
                className="w-full sm:w-auto min-h-[44px] px-4 flex items-center justify-center gap-2 text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl text-sm font-semibold">
                <FileText className="w-4 h-4" /> Request Amendment
              </button>
            )}

            {req.status === 'amendment_pending' && isDepotAdmin && (
              <>
                <button onClick={() => decideAmendment(false)} disabled={savingAmendment}
                  className="w-full sm:w-auto min-h-[44px] px-4 flex items-center justify-center gap-2 text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl text-sm font-semibold">
                  <XCircle className="w-4 h-4" /> Reject Amendment
                </button>
                <button onClick={() => decideAmendment(true)} disabled={savingAmendment}
                  className="w-full sm:w-auto min-h-[44px] px-4 flex items-center justify-center gap-2 text-white bg-blue-700 hover:bg-blue-800 rounded-xl text-sm font-semibold">
                  <CheckCircle className="w-4 h-4" /> Approve Amendment
                </button>
              </>
            )}

            {req.status === 'cancellation_pending' && isDepotAdmin && (
              <>
                <button onClick={() => onRejectCancellation(req.id)}
                  title="Reject Cancellation" aria-label="Reject Cancellation"
                  className="w-full sm:w-auto min-h-[44px] px-4 flex items-center justify-center gap-2 text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-all text-sm font-semibold">
                  <XCircle className="w-4 h-4" />
                  <span>Reject Cancellation</span>
                </button>
                <button onClick={() => onApproveCancellation(req.id)}
                  title="Approve Cancellation" aria-label="Approve Cancellation"
                  className="w-full sm:w-auto min-h-[44px] px-4 flex items-center justify-center gap-2 text-white bg-green-600 hover:bg-green-700 border border-green-600 rounded-xl transition-all text-sm font-semibold">
                  <CheckCircle className="w-4 h-4" />
                  <span>Approve Cancellation</span>
                </button>
              </>
            )}

            {/* Direct manager (non-depot) approving a pending request */}
            {req.status === 'pending' && isDirectManager && !isDepotAdmin && (
              <>
                <button onClick={() => onReschedule(req.id)}
                  title="Reschedule" aria-label="Reschedule"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-amber-700 sm:text-amber-600 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-all text-sm font-semibold sm:font-normal">
                  <CalendarClock className="w-4 h-4" />
                  <span className="sm:hidden">Reschedule</span>
                </button>
                <button onClick={() => onReject(req.id)}
                  title="Reject" aria-label="Reject"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-red-700 sm:text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-all text-sm font-semibold sm:font-normal">
                  <XCircle className="w-4 h-4" />
                  <span className="sm:hidden">Reject</span>
                </button>
                <button onClick={submitManagerApproval}
                  title="Approve" aria-label="Approve"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-white bg-green-600 hover:bg-green-700 rounded-xl transition-all text-sm font-bold sm:font-normal">
                  <CheckCircle className="w-4 h-4" />
                  <span className="sm:hidden">Approve</span>
                </button>
              </>
            )}

            {/* Any role granted the request-type finalization permission may close an outstanding stage. */}
            {['pending', 'manager_approved', 'hr_approved'].includes(req.status) && canFinalize && (
              <>
                <button onClick={() => onReschedule(req.id)}
                  title="Reschedule" aria-label="Reschedule"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-amber-700 sm:text-amber-600 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-all text-sm font-semibold sm:font-normal">
                  <CalendarClock className="w-4 h-4" />
                  <span className="sm:hidden">Reschedule</span>
                </button>
                <button onClick={() => onReject(req.id)}
                  title="Reject" aria-label="Reject"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-red-700 sm:text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-all text-sm font-semibold sm:font-normal">
                  <XCircle className="w-4 h-4" />
                  <span className="sm:hidden">Reject</span>
                </button>
                <button onClick={submitFinalApproval}
                  title="Approve and finalize" aria-label="Approve and finalize"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-white bg-green-600 hover:bg-green-700 rounded-xl transition-all text-sm font-bold sm:font-normal">
                  <CheckCircle className="w-4 h-4" />
                  <span className="sm:hidden">Approve &amp; finalize</span>
                </button>
              </>
            )}

            {awaitingHrApproval && canHrApprove && !canFinalize && (
              <>
                <button onClick={() => onReschedule(req.id)}
                  title="Reschedule" aria-label="Reschedule"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-amber-700 sm:text-amber-600 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-all text-sm font-semibold sm:font-normal">
                  <CalendarClock className="w-4 h-4" />
                  <span className="sm:hidden">Reschedule</span>
                </button>
                <button onClick={() => onReject(req.id)}
                  title="Reject" aria-label="Reject"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-red-700 sm:text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-all text-sm font-semibold sm:font-normal">
                  <XCircle className="w-4 h-4" />
                  <span className="sm:hidden">Reject</span>
                </button>
                <button onClick={submitHrApproval}
                  title="HR Approve" aria-label="HR Approve"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-white bg-purple-600 hover:bg-purple-700 rounded-xl transition-all text-sm font-bold sm:font-normal">
                  <CheckCircle className="w-4 h-4" />
                  <span className="sm:hidden">HR approve</span>
                </button>
              </>
            )}

            {isDepotAdmin && req.status === 'hr_approved' && (
              <>
                {isDepotAdmin && (
                  <>
                    <button onClick={() => onReschedule(req.id)}
                      title="Reschedule" aria-label="Reschedule"
                      className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-amber-700 sm:text-amber-600 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-all text-sm font-semibold sm:font-normal">
                      <CalendarClock className="w-4 h-4" />
                      <span className="sm:hidden">Reschedule</span>
                    </button>
                    <button onClick={() => onReject(req.id)}
                      title="Reject" aria-label="Reject"
                      className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-red-700 sm:text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-all text-sm font-semibold sm:font-normal">
                      <XCircle className="w-4 h-4" />
                      <span className="sm:hidden">Reject</span>
                    </button>
                  </>
                )}
                <button onClick={submitFinalApproval}
                  title="Final Approve" aria-label="Final Approve"
                  className="w-full sm:w-10 sm:h-10 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 sm:gap-0 px-4 sm:px-0 text-white bg-green-600 hover:bg-green-700 rounded-xl transition-all text-sm font-bold sm:font-normal">
                  <CheckCircle className="w-4 h-4" />
                  <span className="sm:hidden">Final approve</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center justify-center gap-2 px-6 pb-4 text-[10px] text-neutral-400">
          <UserAvatar user={req.user} name={req.user?.name || 'Unknown account'} size="sm" />
          <span>Created by <span className="font-semibold text-neutral-500">{req.user?.name || 'Unknown account'}</span>{' · '}{fmtDateTime(req.created_at)}</span>
        </div>

        </div>

      </div>
    </div>,
    document.body,
  )
}

// ── main page ─────────────────────────────────────────────────
export default function LeaveRequestsPage({ initialTab = 'lrf', showOnly }) {
  const { user }      = useSelector(s => s.auth)
  const permissions   = Array.isArray(user?.permissions) ? user.permissions : []
  const isDepotAdmin  = user?.role === 'admin' || user?.role === 'depot_manager'
  const isHrApprover  = user?.role === 'admin'
    || user?.role === 'hr'
    || permissions.includes('leaves.approve_hr')
  const canManagePrintArchive = user?.role === 'admin'
    || user?.role === 'hr'
    || permissions.includes('leaves.approve_hr')
  const isManager     = isDepotAdmin  // keep for compat
  const location      = useLocation()
  const navigate      = useNavigate()

  const [tab,         setTab]         = useState(initialTab)
  const [requests,    setRequests]    = useState([])
  const [loadingReqs, setLoadingReqs] = useState(true)
  const [saving,      setSaving]      = useState(false)
  const [submitted,   setSubmitted]   = useState(false)
  const [submitError, setSubmitError] = useState(null)
  const [formKey,     setFormKey]     = useState(0)   // increment to reset form
  const [viewReq,     setViewReq]     = useState(null)
  const [focusApproval, setFocusApproval] = useState(false)
  const [resubmitFrom, setResubmitFrom] = useState(null) // prefill data for LRF/OTR form after reschedule
  const [rejectModal,  setRejectModal]  = useState(null) // { id }
  const [rejectReason, setRejectReason] = useState('')
  const [cancelModal,  setCancelModal]  = useState(null) // { id }
  const [cancelReason,     setCancelReason]     = useState('')
  const [cancellationRejectModal, setCancellationRejectModal] = useState(null) // { id }
  const [cancellationRejectReason, setCancellationRejectReason] = useState('')
  const [rescheduleModal,  setRescheduleModal]  = useState(null) // { id }
  const [rescheduleReason, setRescheduleReason] = useState('')
  // History filters
  const [historyType,   setHistoryType]   = useState('all')  // all | lrf | otr
  const [historyStatus, setHistoryStatus] = useState('all')  // all | approved | rejected | cancelled | rescheduled
  const [historyPeriod, setHistoryPeriod] = useState('current_month')   // current_month | last_30 | last_90 | last_year | all
  const [historyPage,   setHistoryPage]   = useState(1)
  const [approvalStage, setApprovalStage] = useState('all')
  const [pendingSearch, setPendingSearch] = useState('')
  const [pendingDepartment, setPendingDepartment] = useState('all')
  const [pendingSort, setPendingSort] = useState('submitted_desc')
  const [columnSorts, setColumnSorts] = useState({})
  const toggleColumnSort = (section, key) => setColumnSorts(current => {
    const previous = current[section]
    return { ...current, [section]: { key, direction: previous?.key === key && previous.direction === 'asc' ? 'desc' : 'asc' } }
  })
  const [archiveExpanded, setArchiveExpanded] = useState(false)
  const [historyExpanded, setHistoryExpanded] = useState(false)
  const [selectedMonth, setSelectedMonth] = useState('all')
  const HISTORY_PER_PAGE = 25

  const openRequest = useCallback((request, options = {}) => {
    setFocusApproval(Boolean(options.focusApproval))
    setViewReq(request)
    fetchRequestDetails(request)
      .then(fullRequest => {
        setViewReq(current => current?.id === fullRequest?.id ? fullRequest : current)
      })
      .catch(() => {})
  }, [])

  // Pending actions: each role sees the stage it can move forward.
  const requestHasNoDirectManager = (req) =>
    !req.employee?.user_manager_id && !req.employee?.direct_manager_id
  const isDirectManagerOf = (req) => {
    if (String(req.employee?.user_manager_id || '') === String(user?.id || '')) return true
    const mgr = req.employee?.direct_manager || req.employee?.directManager
    return String(mgr?.user_id || '') === String(user?.id || '')
  }
  const requestsForType = showOnly
    ? requests.filter(r => showOnly === 'lrf' ? r.type === 'lrf' : r.type !== 'lrf')
    : requests
  const requestDate = request => request.type === 'lrf'
    ? request.start_date
    : (request.ot_date || request.created_at)
  const requestMonth = request => {
    const value = requestDate(request)
    if (!value) return ''
    const match = String(value).match(/^(\d{4})-(\d{2})/)
    if (match) return `${match[1]}-${match[2]}`
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
  }
  const archivedRequests = requestsForType.filter(request => request.archived_by_me)
  const availableMonths = [...new Set(archivedRequests.map(requestMonth).filter(Boolean))]
    .sort((a, b) => b.localeCompare(a))
  const monthLabel = month => {
    const [year, monthNumber] = month.split('-').map(Number)
    return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' })
      .format(new Date(year, monthNumber - 1, 1))
  }
  const typeFiltered = requestsForType
  const pending = typeFiltered.filter(r =>
    r.can_approve_manager ||
    r.can_approve_hr ||
    r.can_approve_depot ||
    (r.status === 'pending' && (isDepotAdmin || isHrApprover || isDirectManagerOf(r))) ||
    (r.status === 'manager_approved' && (isHrApprover || isDepotAdmin || isDirectManagerOf(r))) ||
    // Show depot-pending requests to HR and direct managers too, so everyone
    // can see who the request is currently waiting on. Approval buttons stay
    // disabled for wrong stages because they key off can_approve_* flags.
    (r.status === 'hr_approved' && (isDepotAdmin || isHrApprover || isDirectManagerOf(r))) ||
    (r.status === 'cancellation_pending' && (isDepotAdmin || isHrApprover || isDirectManagerOf(r)))
    || (r.status === 'amendment_pending' && (isDepotAdmin || isHrApprover || isDirectManagerOf(r)))
  )
  const approvalStageFor = (request) => {
    if (request.status === 'pending' && !requestHasNoDirectManager(request)) return 'manager'
    if (request.status === 'pending' || request.status === 'manager_approved') return 'hr'
    if (request.status === 'hr_approved') return 'depot'
    if (request.status === 'cancellation_pending') return 'depot'
    if (request.status === 'amendment_pending') return 'amendment'
    return null
  }
  const approvalStages = [
    ['all', 'All Pending'],
    ['manager', 'Direct Manager'],
    ['hr', 'HR'],
    ['depot', 'Depot Manager'],
    ['amendment', 'Amendments'],
  ]
  const pendingForStage = approvalStage === 'all'
    ? pending
    : pending.filter(request => approvalStageFor(request) === approvalStage)
  const requestDepartment = request => {
    const raw = request.department_label
      || request.department
      || request.employee?.department_label
      || request.employee?.department_name
      || request.employee?.department
      || ''
    return DEPT_LABEL[raw] || raw
  }
  const pendingDepartments = [...new Set(pending.map(requestDepartment).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))
  const visiblePendingRequests = pendingForStage
    .filter(request => !pendingSearch.trim()
      || String(request.employee_name || '').toLowerCase().includes(pendingSearch.trim().toLowerCase()))
    .filter(request => pendingDepartment === 'all' || requestDepartment(request) === pendingDepartment)
    .sort((a, b) => {
      if (pendingSort === 'name_asc') return String(a.employee_name || '').localeCompare(String(b.employee_name || ''))
      if (pendingSort === 'name_desc') return String(b.employee_name || '').localeCompare(String(a.employee_name || ''))
      const useStartDate = pendingSort.startsWith('start_')
      const aDate = new Date(useStartDate ? requestDate(a) : (a.created_at || 0)).getTime()
      const bDate = new Date(useStartDate ? requestDate(b) : (b.created_at || 0)).getTime()
      return pendingSort.endsWith('_asc') ? aDate - bDate : bDate - aDate
    })
  const sortedPendingRequests = sortRequests(visiblePendingRequests, columnSorts.pending || {})
  const summaryTotal = typeFiltered.length
  const summaryPending = typeFiltered.filter(request => ['pending', 'manager_approved', 'hr_approved', 'cancellation_pending', 'amendment_pending'].includes(request.status)).length
  const summaryApproved = typeFiltered.filter(request => request.status === 'approved').length
  const summaryRejected = typeFiltered.filter(request => request.status === 'rejected').length

  // Keep requests visible to the account that submitted them while another
  // role owns the current approval step.
  const mySubmittedRequests = typeFiltered.filter(request =>
    String(request.user_id || '') === String(user?.id || '')
    && ['pending', 'manager_approved', 'hr_approved', 'cancellation_pending', 'amendment_pending'].includes(request.status)
  )
  const waitingOnLabel = request => {
    if (request.status === 'pending' && !requestHasNoDirectManager(request)) return 'Waiting for Direct Manager'
    if (request.status === 'pending' || request.status === 'manager_approved') return 'Waiting for HR'
    if (request.status === 'hr_approved') return 'Waiting for Depot Manager'
    if (request.status === 'cancellation_pending') return 'Cancellation waiting for Depot Manager'
    if (request.status === 'amendment_pending') return 'Amendment waiting for Depot Manager'
    return 'In progress'
  }

  // Check if current user is the direct manager of a given request's employee
  // direct_manager_id now references employees.id → employee.directManager.user_id must match
  // Single row renderer used by both Active and History sections
  const renderRequestRow = (r, { showArchiveAction = false, showRestoreAction = false } = {}) => (
    <div key={r.id} className="border-b border-neutral-100 last:border-0">
    <div className={`${REQUEST_GRID} px-4 py-3 transition-colors hover:bg-neutral-50 sm:px-6`}>
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        {r.user?.id
          ? <UserAvatar user={r.user} name={r.user.name} />
          : <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${r.type === 'lrf' ? 'bg-blue-50 text-blue-500' : 'bg-orange-50 text-orange-500'}`}>{r.type === 'lrf' ? <Calendar className="h-4 w-4" /> : <Clock className="h-4 w-4" />}</div>}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-secondary-700 truncate">{r.employee_name}</p>
          {r.status === 'rejected' && (
            <p className="mt-1 truncate text-[11px] font-medium text-red-600">
              Rejected{r.rejecter?.name ? ` by ${r.rejecter.name}` : ''}{r.rejection_reason ? ` · ${r.rejection_reason}` : ''}
            </p>
          )}
        </div>
      </div>
      <div className="min-w-0"><p className="truncate text-xs font-semibold text-secondary-700">{r.type === 'lrf' ? `${(r.leave_type || '').replace('_', ' ')} Leave` : 'Overtime Request'}</p><p className="truncate text-[11px] text-neutral-400">{r.tracking_no || '—'}</p></div>
      <span className="text-xs text-neutral-600">{fmtShort(r.type === 'lrf' ? r.start_date : r.ot_date)}</span>
      <span className="text-xs font-semibold text-neutral-600">{r.type === 'lrf' ? `${fmtDays(r.days)}d` : `${displayOvertimeHours(r.hours)}h`}</span>
      <span className="justify-self-center"><StatusBadge status={r.status} /></span>
      <div className="flex items-center justify-center gap-2 shrink-0">
        <button
          onClick={() => openRequest(r)}
          aria-label={`View ${r.tracking_no || r.id}`}
          title="View request"
          className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-400 transition-colors">
          <Eye className="w-4 h-4" />
        </button>
        {['approved', 'cancellation_pending', 'amendment_pending'].includes(r.status) && (
          <button
            onClick={() => downloadRequestWord(r)}
            className="p-1.5 rounded-lg hover:bg-primary/10 text-primary transition-colors" title="Download Word">
            <Download className="w-4 h-4" />
          </button>
        )}
        {showArchiveAction && r.status === 'approved' && (
          <button
            onClick={() => handleArchive(r.id)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-50 px-2.5 py-1.5 text-xs font-bold text-green-700 hover:bg-green-100 transition-colors"
            title="Mark as printed and move to archive"
            aria-label="Mark request as printed"
          >
            <CheckCircle className="w-4 h-4" />
            <span>Printed</span>
          </button>
        )}
        {showRestoreAction && (
          <button
            onClick={() => handleUnarchive(r.id)}
            className="p-1.5 rounded-lg bg-neutral-100 text-neutral-500 hover:bg-neutral-200 transition-colors"
            title="Restore to active requests"
            aria-label="Restore request"
          >
            <ArchiveRestore className="w-4 h-4" />
          </button>
        )}
        {['pending','manager_approved','hr_approved','approved'].includes(r.status) && r.user_id === user?.id && !['admin','depot_manager','hr','manager'].includes(user?.role) && (
          <button onClick={() => setCancelModal({ id: r.id, status: r.status, type: r.type })}
            className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-300 hover:text-neutral-500 transition-colors" title={r.status === 'approved' ? 'Request Cancellation' : 'Cancel'}>
            <Ban className="w-4 h-4" />
          </button>
        )}
        {(r.can_cancel_approved ?? (r.status === 'approved' && isDepotAdmin)) && (
          <button onClick={() => setCancelModal({ id: r.id, status: r.status, type: r.type, direct: true })}
            className="p-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 transition-colors" title={`Cancel Fully Approved ${r.type === 'lrf' ? 'Leave' : 'Overtime'}`}>
            <Ban className="w-4 h-4" />
          </button>
        )}
        {(r.can_request_cancellation ?? (r.status === 'approved' && isHrApprover && !isDepotAdmin)) && (
          <button onClick={() => setCancelModal({ id: r.id, status: r.status, type: r.type, hrRequest: true })}
            className="p-1.5 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100 transition-colors" title="Request Cancellation from Depot Manager">
            <Ban className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
    </div>
  )

  const fetchRequests = useCallback(async () => {
    setLoadingReqs(true)
    try {
      const type = showOnly === 'lrf' ? 'lrf' : showOnly === 'otr' ? 'otr' : undefined
      const [activeRes, historyRes] = await Promise.all([
        getLeaveRequests({ scope: 'active', type }),
        // Load the complete closed set so the Printed archive is not limited
        // by the currently selected Completed period. Period filtering stays
        // client-side and applies only to the Completed section.
        getLeaveRequests({ scope: 'history', type }),
      ])
      const merged = [...(activeRes.data ?? []), ...(historyRes.data ?? [])]
      setRequests(Array.from(new Map(merged.map(r => [r.id, r])).values()))
    } catch (_) {}
    finally { setLoadingReqs(false) }
  }, [showOnly])

  useEffect(() => { fetchRequests() }, [fetchRequests])

  const applyActionResult = useCallback((response) => {
    const updated = response?.data
    if (!updated?.id) return false
    setRequests(current => current.map(request =>
      String(request.id) === String(updated.id) ? { ...request, ...updated } : request
    ))
    return true
  }, [])

  const handleRequestUpdated = useCallback(async (updated) => {
    if (!updated?.id) {
      await fetchRequests()
      return
    }
    setRequests(current => current.map(request =>
      String(request.id) === String(updated.id) ? { ...request, ...updated } : request
    ))
    setViewReq(current => String(current?.id) === String(updated.id)
      ? { ...current, ...updated }
      : current)
  }, [fetchRequests])

  const applyOptimisticStatus = useCallback((id, status) => {
    const previous = requests.find(request => String(request.id) === String(id))
    setRequests(current => current.map(request =>
      String(request.id) === String(id) ? { ...request, status } : request
    ))
    setViewReq(null)
    return () => {
      if (!previous) return
      setRequests(current => current.map(request =>
        String(request.id) === String(id) ? previous : request
      ))
    }
  }, [requests])

  // Auto-open request modal (?req=<id>) OR prefill form for resubmit (?resubmit=<id>)
  // when notification deep-links point here.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const reqId       = params.get('req')
    const resubmitId  = params.get('resubmit')
    const targetId    = reqId || resubmitId
    if (!targetId) return

    if (requests.length) {
      const found = requests.find(r => String(r.id) === String(targetId))
      if (found) {
        if (resubmitId) {
          // If we're on /leave but the request is an OTR (or vice versa), redirect to the correct page
          const wantPath = found.type === 'otr' ? '/human-resources/overtime' : '/human-resources/leave'
          if (location.pathname !== wantPath) {
            navigate(`${wantPath}?resubmit=${found.id}`, { replace: true })
            return
          }
          setResubmitFrom(found)
          setFormKey(k => k + 1)
          window.scrollTo({ top: 0, behavior: 'smooth' })
        } else {
          openRequest(found, { focusApproval: params.get('focus') === 'approval' })
        }
        navigate(location.pathname, { replace: true })
      } else {
        fetchRequests()
      }
    } else if (!loadingReqs) {
      fetchRequests()
    }
  }, [location.search, location.pathname, requests, loadingReqs, fetchRequests, navigate, openRequest])

  useEffect(() => {
    if (new URLSearchParams(location.search).get('focus') !== 'pending') return
    const timer = window.setTimeout(() => {
      document.getElementById('pending-approvals')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 120)
    return () => window.clearTimeout(timer)
  }, [location.search, pending.length])

  const handleSubmit = async (data) => {
    setSaving(true)
    setSubmitError(null)
    try {
      await createLeaveRequest(data)
      setSubmitted(true)
      setFormKey(k => k + 1)          // reset the form to empty
      setTimeout(() => setSubmitted(false), 6000)
      fetchRequests()
    } catch (e) {
      const balanceIssue = e.code === 'INSUFFICIENT_LEAVE_BALANCE'
        || /not have enough|insufficient.*balance|enough available leave balance/i.test(e.message || '')
      setSubmitError({
        title: balanceIssue ? 'Insufficient leave balance' : 'Request could not be submitted',
        message: balanceIssue
          ? 'This employee does not have enough available balance for the selected leave. Reduce the number of days, choose Unpaid or Company Paid when applicable, or ask HR to review the employee balance.'
          : (e.message || 'Please review the request details and try again.'),
        balanceIssue,
        balance: e.balance || null,
      })
    } finally {
      setSaving(false)
    }
  }

  const handleManagerApprove = async (id, changes = {}) => {
    const rollback = applyOptimisticStatus(id, 'manager_approved')
    try {
      const response = await managerApproveLeave(id, changes)
      applyActionResult(response)
    } catch (e) { rollback(); alert(e.message) }
  }

  const handleHrApprove = async (id, changes = {}) => {
    const rollback = applyOptimisticStatus(id, 'hr_approved')
    try {
      const response = await hrApproveLeave(id, changes)
      applyActionResult(response)
    } catch (e) { rollback(); alert(e.message) }
  }

  const handleApprove = async (id, changes = {}) => {
    const rollback = applyOptimisticStatus(id, 'approved')
    try {
      const response = await approveLeave(id, changes)
      applyActionResult(response)
    } catch (e) { rollback(); alert(e.message) }
  }

  const handleArchive = async (id) => {
    try {
      await archiveLeaveRequest(id)
      setRequests(current => current.map(request =>
        request.id === id ? { ...request, archived_by_me: true } : request
      ))
    } catch (e) { alert(e.message) }
  }

  const handleUnarchive = async (id) => {
    try {
      await unarchiveLeaveRequest(id)
      setRequests(current => current.map(request =>
        request.id === id ? { ...request, archived_by_me: false } : request
      ))
    } catch (e) { alert(e.message) }
  }

  const handleReject = async () => {
    if (!rejectModal || rejectReason.trim().length < 5) return
    try {
      const response = await rejectLeave(rejectModal.id, rejectReason.trim())
      applyActionResult(response)
      setRejectModal(null)
      setRejectReason('')
      setViewReq(null)
    } catch (e) { alert(e.message) }
  }

  const handleCancel = async () => {
    if (!cancelModal) return
    if ((cancelModal.direct || cancelModal.hrRequest) && cancelReason.trim().length < 3) return
    try {
      const response = cancelModal.direct
        ? await cancelApprovedLeave(cancelModal.id, cancelReason.trim())
        : await cancelLeave(cancelModal.id, cancelReason)
      if (cancelModal.direct && response?.message) alert(response.message)
      setCancelModal(null)
      setCancelReason('')
      setViewReq(null)
      fetchRequests()
    } catch (e) { alert(e.message) }
  }

  const handleApproveCancellation = async (id) => {
    try {
      await approveLeaveCancellation(id)
      setViewReq(null)
      fetchRequests()
    } catch (e) { alert(e.message) }
  }

  const handleRejectCancellation = async () => {
    if (!cancellationRejectModal || !cancellationRejectReason.trim()) return
    try {
      await rejectLeaveCancellation(cancellationRejectModal.id, cancellationRejectReason.trim())
      setCancellationRejectModal(null)
      setCancellationRejectReason('')
      setViewReq(null)
      fetchRequests()
    } catch (e) { alert(e.message) }
  }

  const handleReschedule = async () => {
    if (!rescheduleModal) return
    try {
      await rescheduleLeave(rescheduleModal.id, rescheduleReason)
      setRescheduleModal(null)
      setRescheduleReason('')
      setViewReq(null)
      fetchRequests()
    } catch (e) { alert(e.message) }
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-4 p-4 sm:space-y-6 sm:p-6">

      {/* Page header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-extrabold text-secondary-700 leading-tight">
            {showOnly === 'otr' ? 'Overtime Requests' : showOnly === 'lrf' ? 'Leave Requests' : 'Leave & Overtime Requests'}
          </h1>
          <p className="text-xs sm:text-sm text-neutral-400 mt-0.5">
            {showOnly === 'otr' ? 'نموذج العمل الإضافي' : showOnly === 'lrf' ? 'نماذج طلب الإجازة' : 'نماذج طلب الإجازة وساعات العمل الإضافي'}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 shrink-0">
          {/* Refresh */}
          <button onClick={fetchRequests}
            className="p-2 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-neutral-400 transition-colors">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Success toast — fixed bottom-right */}
      {submitted && (
        <div className="fixed bottom-4 left-4 right-4 sm:bottom-6 sm:right-6 sm:left-auto z-[60] flex items-start gap-3 bg-white border border-green-200 shadow-2xl rounded-2xl px-4 sm:px-5 py-3 sm:py-4 sm:max-w-sm animate-fade-in">
          <div className="w-9 h-9 rounded-xl bg-green-50 flex items-center justify-center shrink-0 mt-0.5">
            <CheckCircle className="w-5 h-5 text-green-500" />
          </div>
          <div>
            <p className="text-sm font-bold text-secondary-700">Request Submitted!</p>
            <p className="text-xs text-neutral-400 mt-0.5 leading-relaxed">
              Your request has been sent successfully and is pending approval from the direct manager.
            </p>
          </div>
          <button onClick={() => setSubmitted(false)} className="p-1 rounded-lg hover:bg-neutral-100 text-neutral-300 shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tab selector — hidden when showing only one type */}
      {!showOnly && (
        <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-3">
          {[['lrf', 'Leave Request (LRF)', 'نموذج طلب الإجازة'],
            ['otr', 'Overtime Request (OTR)', 'نموذج العمل الإضافي']].map(([key, label, sub]) => (
            <button key={key} onClick={() => setTab(key)}
              className={`flex flex-col items-start px-3 py-2.5 sm:px-5 sm:py-3 rounded-xl border transition-all text-left ${
                tab === key ? 'bg-primary text-white border-primary shadow-sm' : 'bg-white text-neutral-500 border-neutral-200 hover:border-primary/40 hover:text-primary'
              }`}>
              <span className="text-xs sm:text-sm font-bold leading-tight">{label}</span>
              <span className={`text-[10px] sm:text-[11px] mt-0.5 ${tab === key ? 'text-white/70' : 'text-neutral-400'}`}>{sub}</span>
            </button>
          ))}
        </div>
      )}

      {/* Form */}
      {submitError && (
        <div role="alert" className={`rounded-xl border px-4 py-3 ${submitError.balanceIssue ? 'border-amber-200 bg-amber-50' : 'border-red-200 bg-red-50'}`}>
          <div className="flex items-start gap-3">
            <AlertCircle className={`mt-0.5 h-5 w-5 shrink-0 ${submitError.balanceIssue ? 'text-amber-600' : 'text-red-600'}`} />
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-bold ${submitError.balanceIssue ? 'text-amber-800' : 'text-red-700'}`}>{submitError.title}</p>
              <p className={`mt-1 text-xs leading-relaxed ${submitError.balanceIssue ? 'text-amber-700' : 'text-red-600'}`}>{submitError.message}</p>
              {submitError.balance && (
                <div className="mt-2 rounded-lg border border-amber-200 bg-white/70 p-2.5 text-xs text-amber-900">
                  <p>
                    Balance: <b>{fmtDays(submitError.balance.remaining)}</b> days
                    {' · '}Held by open requests: <b>{fmtDays((submitError.balance.held_by || []).reduce((sum, r) => sum + Number(r.days || 0), 0))}</b>
                    {' · '}Available: <b>{fmtDays(submitError.balance.available)}</b>
                    {' · '}Requested: <b>{fmtDays(submitError.balance.requested)}</b>
                  </p>
                  {(submitError.balance.held_by || []).length > 0 && (
                    <ul className="mt-1.5 space-y-0.5">
                      {submitError.balance.held_by.map((r, i) => (
                        <li key={r.tracking_no || i}>
                          {r.tracking_no || 'No tracking no.'} · {r.leave_type} · {fmtShort(r.start_date)}
                          {r.end_date && r.end_date !== r.start_date ? ` → ${fmtShort(r.end_date)}` : ''}
                          {' · '}{fmtDays(r.days)} day(s) · {String(r.status).replace(/_/g, ' ')}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            <button type="button" onClick={() => setSubmitError(null)} className="rounded-md p-1 text-neutral-400 hover:bg-white/70" aria-label="Dismiss message"><X className="h-4 w-4" /></button>
          </div>
        </div>
      )}
      {tab === 'lrf'
        ? <OfficialLRFForm key={`lrf-${formKey}`} onSubmit={handleSubmit} saving={saving} prefill={resubmitFrom?.type === 'lrf' ? resubmitFrom : null} onPrefillDone={() => setResubmitFrom(null)} />
        : <OTRForm key={`otr-${formKey}`} onSubmit={handleSubmit} saving={saving} prefill={resubmitFrom?.type === 'otr' ? resubmitFrom : null} onPrefillDone={() => setResubmitFrom(null)} />
      }

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Request summary">
        <RequestSummaryCard label="Total Requests" value={summaryTotal} total={summaryTotal} tone="total" />
        <RequestSummaryCard label="Pending" value={summaryPending} total={summaryTotal} tone="pending" />
        <RequestSummaryCard label="Approved" value={summaryApproved} total={summaryTotal} tone="approved" />
        <RequestSummaryCard label="Rejected" value={summaryRejected} total={summaryTotal} tone="rejected" />
      </section>

      {mySubmittedRequests.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-blue-200 bg-white shadow-sm">
          <div className="flex items-center gap-2 border-b border-blue-100 bg-blue-50 px-4 py-3 sm:px-6 sm:py-4">
            <FileText className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-bold text-secondary-700">My Submitted Requests</h2>
            <span className="ml-auto rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-700">{mySubmittedRequests.length}</span>
          </div>
          <div className="divide-y divide-neutral-100">
            {mySubmittedRequests.map(request => (
              <div key={request.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4">
                <UserAvatar user={request.user} name={request.user?.name || request.employee_name} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-bold text-secondary-700">{request.employee_name}</p>
                    <StatusBadge status={request.status} />
                  </div>
                  <p className="mt-1 text-xs text-neutral-500">
                    {request.type === 'lrf'
                      ? `${String(request.leave_type || '').replace('_', ' ')} leave · ${fmtDays(request.days)} day(s) · ${fmtShort(request.start_date)} → ${fmtShort(request.end_date)}`
                      : `Overtime · ${displayOvertimeHours(request.hours)}h · ${fmtShort(request.ot_date)}`}
                  </p>
                  <p className="mt-1 text-[11px] font-semibold text-blue-600">{waitingOnLabel(request)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => openRequest(request)}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-500 hover:bg-neutral-50"
                  title="View request details"
                  aria-label={`View ${request.employee_name} request`}
                >
                  <Eye className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pending approvals — manager / depot_manager only */}
      {pending.length > 0 && (
        <div id="pending-approvals" className="bg-white rounded-2xl border border-amber-200 shadow-sm overflow-hidden scroll-mt-6">
          <div className="px-6 py-4 border-b border-amber-100 bg-amber-50 flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-500" />
            <h2 className="text-sm font-bold text-amber-700">Pending Approvals</h2>
            <span className="ml-auto px-2 py-0.5 bg-amber-200 text-amber-800 text-xs font-bold rounded-full">{pending.length}</span>
          </div>
          <div className="flex flex-wrap gap-2 border-b border-amber-100 bg-white px-6 py-3">
            {approvalStages.map(([key, label]) => {
              const count = key === 'all'
                ? pending.length
                : pending.filter(request => approvalStageFor(request) === key).length
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setApprovalStage(key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                    approvalStage === key
                      ? 'bg-amber-500 text-white'
                      : 'border border-neutral-200 bg-white text-neutral-500 hover:bg-amber-50'
                  }`}
                >
                  {label} ({count})
                </button>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-neutral-100 bg-neutral-50/60 px-6 py-3">
            <label className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
              <input value={pendingSearch} onChange={event => setPendingSearch(event.target.value)}
                placeholder="Search employee name..."
                className="h-9 w-full rounded-lg border border-neutral-200 bg-white pl-9 pr-3 text-xs text-secondary-700 outline-none transition-colors focus:border-amber-400" />
            </label>
            <label className="relative min-w-[170px]">
              <select value={pendingDepartment} onChange={event => setPendingDepartment(event.target.value)}
                className="h-9 w-full cursor-pointer appearance-none rounded-lg border border-neutral-200 bg-white px-3 pr-8 text-xs font-semibold text-secondary-700 outline-none transition-colors focus:border-amber-400">
                <option value="all">All Departments</option>
                {pendingDepartments.map(department => <option key={department} value={department}>{department}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
            </label>
            <label className="relative min-w-[160px]">
              <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
              <select value={pendingSort} onChange={event => setPendingSort(event.target.value)}
                className="h-9 w-full cursor-pointer appearance-none rounded-lg border border-neutral-200 bg-white pl-9 pr-8 text-xs font-semibold text-secondary-700 outline-none transition-colors focus:border-amber-400">
                <option value="submitted_desc">Submitted - newest</option>
                <option value="submitted_asc">Submitted - oldest</option>
                <option value="start_desc">Leave start - newest</option>
                <option value="start_asc">Leave start - oldest</option>
                <option value="name_asc">Name A-Z</option>
                <option value="name_desc">Name Z-A</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
            </label>
          </div>
          <div className="overflow-x-auto">
          <RequestTableHeader sort={columnSorts.pending} onSort={key => toggleColumnSort('pending', key)} />
          <div className="divide-y divide-neutral-50">
            {sortedPendingRequests.map(r => (
              <div key={r.id}>
              <div className={`${REQUEST_GRID} px-4 py-3 transition-colors hover:bg-amber-50/40 sm:px-6`}>
                <div className="flex min-w-0 items-center gap-3">
                  {r.user?.id
                    ? <UserAvatar user={r.user} name={r.user.name} />
                    : <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${r.type === 'lrf' ? 'bg-blue-50 text-blue-500' : 'bg-orange-50 text-orange-500'}`}>{r.type === 'lrf' ? <Calendar className="h-4 w-4" /> : <Clock className="h-4 w-4" />}</div>}
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-secondary-700">{r.employee_name}</p>
                    </div>
                    <p className="text-xs text-neutral-400">{requestDepartment(r)}</p>
                  </div>
                </div>
                <div className="min-w-0"><p className="truncate text-xs font-semibold text-secondary-700">{r.type === 'lrf' ? `${(r.leave_type || '').replace('_', ' ')} Leave` : 'Overtime Request'}</p><p className="truncate text-[11px] text-neutral-400">{r.tracking_no || '—'}</p></div>
                <span className="text-xs text-neutral-600">{fmtShort(r.type === 'lrf' ? r.start_date : r.ot_date)}</span>
                <span className="text-xs font-semibold text-neutral-600">{r.type === 'lrf' ? `${fmtDays(r.days)}d` : `${displayOvertimeHours(r.hours)}h`}</span>
                <span className="justify-self-center"><StatusBadge status={r.status} /></span>
                <div className="grid grid-cols-[32px_32px_32px_132px] items-center justify-center gap-1.5 whitespace-nowrap">
                  <button onClick={() => openRequest(r)} title="View request" aria-label="View request" className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-neutral-200 bg-white text-neutral-500 transition-colors hover:bg-neutral-50 hover:text-primary"><Eye className="w-4 h-4" /></button>
                  <button onClick={() => setRescheduleModal({ id: r.id })}
                    title="Reschedule" aria-label="Reschedule request" className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-amber-200 bg-amber-50 text-amber-600 transition-colors hover:bg-amber-100"><CalendarClock className="h-4 w-4" /></button>
                  <button onClick={() => setRejectModal({ id: r.id })}
                    title="Reject" aria-label="Reject request" className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-red-200 bg-red-50 text-red-600 transition-colors hover:bg-red-100"><XCircle className="h-4 w-4" /></button>
                  {/* Exactly one primary approval action is shown for the current stage. */}
                  {r.status === 'hr_approved' && isDepotAdmin ? (
                    <button onClick={() => handleApprove(r.id)}
                      className="inline-flex h-8 w-[132px] items-center justify-center gap-1.5 rounded-md bg-green-600 px-3 text-xs font-bold text-white transition-colors hover:bg-green-700"><CheckCircle className="h-4 w-4" />Final Approve</button>
                  ) : ['pending', 'manager_approved'].includes(r.status) && isDepotAdmin ? (
                    <button onClick={() => handleApprove(r.id)}
                      className="inline-flex h-8 w-[132px] items-center justify-center gap-1.5 rounded-md bg-green-600 px-3 text-xs font-bold text-white transition-colors hover:bg-green-700"><CheckCircle className="h-4 w-4" />Finalize</button>
                  ) : r.status === 'pending' && (r.can_approve_manager || isDirectManagerOf(r)) ? (
                    <button onClick={() => handleManagerApprove(r.id)}
                      className="inline-flex h-8 w-[132px] items-center justify-center gap-1.5 rounded-md bg-green-600 px-3 text-xs font-bold text-white transition-colors hover:bg-green-700"><CheckCircle className="h-4 w-4" />Approve</button>
                  ) : (r.can_approve_hr || ((r.status === 'manager_approved' || (r.status === 'pending' && requestHasNoDirectManager(r))) && isHrApprover)) ? (
                    <button onClick={() => handleHrApprove(r.id)}
                      className="inline-flex h-8 w-[132px] items-center justify-center gap-1.5 rounded-md bg-purple-600 px-3 text-xs font-bold text-white transition-colors hover:bg-purple-700"><CheckCircle className="h-4 w-4" />HR Approve</button>
                  ) : null}
                </div>
              </div>
              </div>
            ))}
            {visiblePendingRequests.length === 0 && (
              <div className="px-6 py-8 text-center text-sm font-semibold text-neutral-400">
                No requests match the selected filters.
              </div>
            )}
          </div>
          </div>
        </div>
      )}

      {/* ═══ Active Requests — always visible (small count) ═══ */}
      {(() => {
        const active = typeFiltered.filter(r =>
          !r.archived_by_me && (
            r.status === 'cancellation_pending' ||
            r.status === 'approved'
          )
        )
        if (active.length === 0) return null
        return (
          <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between bg-blue-50/30">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                <h2 className="text-sm font-bold text-secondary-700">
                  {showOnly === 'otr' ? 'Active Overtime Requests' : showOnly === 'lrf' ? 'Active Leave Requests' : 'Active Requests'}
                </h2>
                <span className="px-2 py-0.5 bg-blue-100 text-blue-700 text-xs font-bold rounded-full">{active.length}</span>
              </div>
              <p className="text-[11px] text-neutral-400">Approved, current or upcoming</p>
            </div>
            <div className="divide-y divide-neutral-50 overflow-x-auto">
              <RequestTableHeader sort={columnSorts.active} onSort={key => toggleColumnSort('active', key)} />
              {sortRequests(active, columnSorts.active || {}).map(r => renderRequestRow(r, { showArchiveAction: canManagePrintArchive }))}
            </div>
          </div>
        )
      })()}

      {(() => {
        if (!canManagePrintArchive) return null
        const archived = selectedMonth === 'all'
          ? archivedRequests
          : archivedRequests.filter(request => requestMonth(request) === selectedMonth)
        if (archivedRequests.length === 0) return null
        return (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setArchiveExpanded(value => !value)}
              className="w-full px-6 py-4 flex items-center justify-between gap-3 bg-neutral-50 hover:bg-neutral-100 transition-colors text-left"
              aria-expanded={archiveExpanded}
            >
              <div className="flex items-center gap-2">
                <ArchiveRestore className="h-4 w-4 text-neutral-500" />
                <h2 className="text-sm font-bold text-secondary-700">
                  {showOnly === 'otr' ? 'Archived Overtime Requests' : showOnly === 'lrf' ? 'Archived Leave Requests' : 'Archived Requests'}
                </h2>
                <span className="px-2 py-0.5 bg-neutral-200 text-neutral-600 text-xs font-bold rounded-full">{archived.length}</span>
              </div>
              <span className="flex items-center gap-2 text-[11px] text-neutral-400">
                Printed requests
                <ChevronDown className={`h-4 w-4 transition-transform ${archiveExpanded ? 'rotate-180' : ''}`} />
              </span>
            </button>
            {archiveExpanded && (
              <div className="border-t border-neutral-100">
                <div className="flex items-center justify-end border-b border-neutral-100 bg-white px-4 py-3">
                  <label className="relative">
                    <span className="sr-only">Filter archived requests by month</span>
                    <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                    <select
                      value={selectedMonth}
                      onChange={event => setSelectedMonth(event.target.value)}
                      className="h-9 min-w-[170px] cursor-pointer appearance-none rounded-lg border border-neutral-200 bg-white pl-9 pr-8 text-xs font-bold text-secondary-700 outline-none transition-colors hover:border-primary/40 focus:border-primary"
                    >
                      <option value="all">All months</option>
                      {availableMonths.map(month => (
                        <option key={month} value={month}>{monthLabel(month)}</option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                  </label>
                </div>
                <div className="divide-y divide-neutral-50 overflow-x-auto">
                  <RequestTableHeader sort={columnSorts.archived} onSort={key => toggleColumnSort('archived', key)} />
                  {archived.length > 0
                    ? sortRequests(archived, columnSorts.archived || {}).map(request => renderRequestRow(request, { showRestoreAction: true }))
                    : <p className="px-6 py-8 text-center text-xs text-neutral-400">No archived requests for this month.</p>}
                </div>
              </div>
            )}
          </div>
        )
      })()}

      {/* ═══ Requests History — paginated, filtered ═══ */}
      <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden">
        <button
          type="button"
          onClick={() => setHistoryExpanded(value => !value)}
          className="w-full px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-neutral-50 transition-colors"
          aria-expanded={historyExpanded}
        >
          <div>
            <h2 className="text-sm font-bold text-secondary-700">
              {showOnly === 'otr' ? 'Completed Overtime Requests' : showOnly === 'lrf' ? 'Completed Leave Requests' : 'Completed Requests'}
            </h2>
            <p className="text-xs text-neutral-400 mt-0.5">Closed, approved & past requests</p>
          </div>
          <div className="flex items-center gap-2 text-xs text-neutral-400">
            {loadingReqs && <Loader2 className="w-4 h-4 animate-spin text-neutral-300" />}
            <span>{historyExpanded ? 'Hide' : 'Show'}</span>
            <ChevronDown className={`h-4 w-4 transition-transform ${historyExpanded ? 'rotate-180' : ''}`} />
          </div>
        </button>

        {historyExpanded && (() => {
          // Completed is workflow-closed only. Approved requests stay Active
          // until HR marks them Printed, then they live exclusively in Archive.
          const historyPool = typeFiltered.filter(r => {
            return r.status === 'rejected' ||
              r.status === 'cancelled' ||
              r.status === 'rescheduled'
          })

          // Apply period filter
          let periodFiltered = historyPool
          if (historyPeriod !== 'all') {
            const { from } = historyRange(historyPeriod)
            const cutoff = new Date(from)
            periodFiltered = historyPool.filter(r => new Date(r.created_at) >= cutoff)
          }

          // Apply type + status filter
          const filtered = periodFiltered.filter(r =>
            (historyType   === 'all' || r.type   === historyType) &&
            (historyStatus === 'all' || r.status === historyStatus)
          )

          // Pagination
          const totalPages = Math.max(1, Math.ceil(filtered.length / HISTORY_PER_PAGE))
          const safePage   = Math.min(historyPage, totalPages)
          const pageStart  = (safePage - 1) * HISTORY_PER_PAGE
          const pageItems  = sortRequests(filtered, columnSorts.history || {}).slice(pageStart, pageStart + HISTORY_PER_PAGE)

          return (
            <>
              {/* Filters bar */}
              <div className="px-6 py-3 border-b border-neutral-50 bg-neutral-50/50 flex flex-wrap items-center gap-2">
                {/* Type pills — hidden when showing single type */}
                {!showOnly ? (
                  <>
                    <div className="flex items-center gap-1 bg-white rounded-lg border border-neutral-200 p-0.5">
                      {[
                        ['all', 'All',      periodFiltered.length],
                        ['lrf', 'Leave',    periodFiltered.filter(r => r.type === 'lrf').length],
                        ['otr', 'Overtime', periodFiltered.filter(r => r.type === 'otr').length],
                      ].map(([key, label, n]) => (
                        <button key={key} onClick={() => { setHistoryType(key); setHistoryPage(1) }}
                          className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${
                            historyType === key ? 'bg-primary text-white' : 'text-neutral-500 hover:bg-neutral-100'
                          }`}>
                          {label} <span className={`ml-1 ${historyType === key ? 'text-white/80' : 'text-neutral-300'}`}>({n})</span>
                        </button>
                      ))}
                    </div>
                    <span className="w-px h-5 bg-neutral-200 mx-1" />
                  </>
                ) : null}

                {/* Status pills */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    ['all',         'All',         'bg-neutral-100 text-neutral-600 border-neutral-200', 'bg-neutral-700 text-white'],
                    ['approved',    'Approved',    'bg-green-50 text-green-700 border-green-200',        'bg-green-600 text-white'],
                    ['rejected',    'Rejected',    'bg-red-50 text-red-700 border-red-200',              'bg-red-500 text-white'],
                    ['cancelled',   'Cancelled',   'bg-neutral-50 text-neutral-500 border-neutral-200',  'bg-neutral-500 text-white'],
                    ['rescheduled', 'Rescheduled', 'bg-purple-50 text-purple-700 border-purple-200',     'bg-purple-500 text-white'],
                  ].map(([key, label, idle, active]) => {
                    const count = key === 'all' ? periodFiltered.length : periodFiltered.filter(r => r.status === key).length
                    if (key !== 'all' && count === 0) return null
                    return (
                      <button key={key} onClick={() => { setHistoryStatus(key); setHistoryPage(1) }}
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md border transition-all ${
                          historyStatus === key ? active : idle + ' hover:bg-white'
                        }`}>
                        {label} <span className="opacity-75 ml-0.5">{count}</span>
                      </button>
                    )
                  })}
                </div>

                <span className="w-px h-5 bg-neutral-200 mx-1" />

                {/* Period dropdown */}
                <select
                  value={historyPeriod}
                  onChange={e => { setHistoryPeriod(e.target.value); setHistoryPage(1) }}
                  className="px-3 py-1 text-xs font-bold bg-white border border-neutral-200 rounded-md outline-none focus:border-primary cursor-pointer">
                  <option value="current_month">This month</option>
                  <option value="last_30">Last 30 days</option>
                  <option value="last_90">Last 90 days</option>
                  <option value="last_year">Last year</option>
                  <option value="all">All time</option>
                </select>
              </div>

              {/* List */}
              {historyPool.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-neutral-300">
                  <Calendar className="w-10 h-10 mb-3" />
                  <p className="text-sm font-semibold">No history yet</p>
                  <p className="text-xs mt-1">Closed requests will appear here</p>
                </div>
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-neutral-300">
                  <Calendar className="w-8 h-8 mb-2" />
                  <p className="text-sm font-semibold">No matching requests</p>
                  <p className="text-xs mt-1">Try a different filter or period</p>
                </div>
              ) : (
                <>
                  <div className="divide-y divide-neutral-50 overflow-x-auto">
                    <RequestTableHeader sort={columnSorts.history} onSort={key => { toggleColumnSort('history', key); setHistoryPage(1) }} />
                    {pageItems.map(r => renderRequestRow(r))}
                  </div>

                  {/* Pagination footer */}
                  {totalPages > 1 && (
                    <div className="px-6 py-3 border-t border-neutral-100 flex items-center justify-between bg-neutral-50/50">
                      <p className="text-xs text-neutral-400">
                        Showing <span className="font-bold text-secondary-700">{pageStart + 1}</span>–<span className="font-bold text-secondary-700">{Math.min(pageStart + HISTORY_PER_PAGE, filtered.length)}</span> of <span className="font-bold text-secondary-700">{filtered.length}</span>
                      </p>
                      <div className="flex items-center gap-1">
                        <button onClick={() => setHistoryPage(p => Math.max(1, p - 1))}
                          disabled={safePage === 1}
                          className="px-3 py-1 text-xs font-bold rounded-md border border-neutral-200 text-neutral-500 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-all">
                          ← Prev
                        </button>
                        <span className="px-3 py-1 text-xs font-bold text-secondary-700">
                          {safePage} / {totalPages}
                        </span>
                        <button onClick={() => setHistoryPage(p => Math.min(totalPages, p + 1))}
                          disabled={safePage === totalPages}
                          className="px-3 py-1 text-xs font-bold rounded-md border border-neutral-200 text-neutral-500 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-all">
                          Next →
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )
        })()}
      </div>

      {/* Detail / approval modal */}
      {viewReq && (
        <RequestDetailModal
          req={viewReq}
          onClose={() => setViewReq(null)}
          onManagerApprove={handleManagerApprove}
          onHrApprove={handleHrApprove}
          onApprove={handleApprove}
          onReject={(id) => { setRejectModal({ id }); setViewReq(null) }}
          onReschedule={(id) => { setRescheduleModal({ id }); setViewReq(null) }}
          onCancel={(id) => { setCancelModal({ id, status: viewReq.status, type: viewReq.type }); setViewReq(null) }}
          onRequestCancellation={(id) => { setCancelModal({ id, status: 'approved', type: viewReq.type, hrRequest: true }); setViewReq(null) }}
          onCancelApproved={(id) => { setCancelModal({ id, status: 'approved', type: viewReq.type, direct: true }); setViewReq(null) }}
          onApproveCancellation={handleApproveCancellation}
          onRejectCancellation={(id) => { setCancellationRejectModal({ id }); setViewReq(null) }}
          userRole={user?.role}
          userDepartment={user?.department}
          currentUserId={user?.id}
          isDirectManager={Boolean(viewReq.is_direct_manager || viewReq.can_approve_manager || isDirectManagerOf(viewReq))}
          hasHrApprovalAccess={Boolean(viewReq.can_approve_hr || isHrApprover)}
          hasFinalApprovalAccess={Boolean(viewReq.can_approve_depot || (viewReq.type === 'otr'
            ? permissions.includes('overtime.finalize')
            : permissions.includes('leaves.finalize')))}
          onUpdated={handleRequestUpdated}
          focusApproval={focusApproval}
        />
      )}

      {/* Reject reason modal */}
      {rejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setRejectModal(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold text-secondary-700">Reject Request</p>
              <button onClick={() => setRejectModal(null)} className="p-1 rounded-lg hover:bg-neutral-100 text-neutral-400"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">Rejection reason <span className="text-red-500">*</span></label>
              <textarea
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 text-sm border border-neutral-200 rounded-lg outline-none focus:border-red-400 resize-none"
                placeholder="Explain why this request is being rejected…"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setRejectModal(null)} className="px-4 py-2 text-sm font-semibold text-neutral-500 hover:bg-neutral-100 rounded-lg transition-all">Cancel</button>
              <button onClick={handleReject} disabled={rejectReason.trim().length < 5} className="px-5 py-2 text-sm font-bold text-white bg-red-500 hover:bg-red-600 rounded-lg transition-all disabled:cursor-not-allowed disabled:opacity-40">Confirm Reject</button>
            </div>
          </div>
        </div>
      )}

      {/* Reschedule modal */}
      {rescheduleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => { setRescheduleModal(null); setRescheduleReason('') }} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-50 flex items-center justify-center shrink-0">
                <CalendarClock className="w-5 h-5 text-amber-500" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-bold text-secondary-700">Request Reschedule</p>
                <p className="text-xs text-neutral-400">The employee will be notified to pick another date.</p>
              </div>
              <button onClick={() => { setRescheduleModal(null); setRescheduleReason('') }} className="p-1 rounded-lg hover:bg-neutral-100 text-neutral-400 shrink-0"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">Reason (optional)</label>
              <textarea
                value={rescheduleReason}
                onChange={e => setRescheduleReason(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 text-sm border border-neutral-200 rounded-lg outline-none focus:border-amber-400 resize-none"
                placeholder="Why does this date not work? (e.g. operational requirements)…"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => { setRescheduleModal(null); setRescheduleReason('') }} className="px-4 py-2 text-sm font-semibold text-neutral-500 hover:bg-neutral-100 rounded-lg transition-all">Cancel</button>
              <button onClick={handleReschedule} className="px-5 py-2 text-sm font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-lg transition-all">Send for Reschedule</button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel / Withdraw modal */}
      {cancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => { setCancelModal(null); setCancelReason('') }} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-neutral-100 flex items-center justify-center shrink-0">
                <Ban className="w-5 h-5 text-neutral-500" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-bold text-secondary-700">{cancelModal.direct ? `Cancel Fully Approved ${cancelModal.type === 'lrf' ? 'Leave' : 'Overtime'}` : (cancelModal.status === 'approved' ? 'Request Cancellation' : 'Cancel Request')}</p>
                <p className="text-xs text-neutral-400">
                  {cancelModal.direct
                    ? (cancelModal.type === 'lrf'
                      ? 'The leave will be cancelled immediately, its balance will be released, and attendance can be recorded for its dates.'
                      : 'The overtime request will be cancelled immediately.')
                    : cancelModal.status === 'approved'
                    ? 'The request remains approved until the Depot Manager makes a final decision.'
                    : 'This request has not reached final approval and will be cancelled immediately.'}
                </p>
              </div>
              <button onClick={() => { setCancelModal(null); setCancelReason('') }} className="p-1 rounded-lg hover:bg-neutral-100 text-neutral-400 shrink-0"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">Reason {(cancelModal.direct || cancelModal.hrRequest) ? '(required)' : '(optional)'}</label>
              <textarea
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 text-sm border border-neutral-200 rounded-lg outline-none focus:border-neutral-400 resize-none"
                placeholder="Why do you want to cancel this request?"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => { setCancelModal(null); setCancelReason('') }} className="px-4 py-2 text-sm font-semibold text-neutral-500 hover:bg-neutral-100 rounded-lg transition-all">Close</button>
              <button onClick={handleCancel} disabled={(cancelModal.direct || cancelModal.hrRequest) && cancelReason.trim().length < 3} className="px-5 py-2 text-sm font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed">
                {cancelModal.direct
                  ? (cancelModal.type === 'lrf' ? 'Cancel Leave & Release Balance' : 'Cancel Overtime Request')
                  : (cancelModal.status === 'approved' ? 'Submit Cancellation Request' : 'Confirm Cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {cancellationRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => { setCancellationRejectModal(null); setCancellationRejectReason('') }} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold text-secondary-700">Reject Cancellation</p>
              <button onClick={() => { setCancellationRejectModal(null); setCancellationRejectReason('') }} className="p-1 rounded-lg hover:bg-neutral-100 text-neutral-400"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1">Reason</label>
              <textarea value={cancellationRejectReason} onChange={e => setCancellationRejectReason(e.target.value)} rows={3}
                className="w-full px-3 py-2 text-sm border border-neutral-200 rounded-lg outline-none focus:border-red-400 resize-none"
                placeholder="Why is the cancellation being rejected?" />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => { setCancellationRejectModal(null); setCancellationRejectReason('') }} className="px-4 py-2 text-sm font-semibold text-neutral-500 hover:bg-neutral-100 rounded-lg">Close</button>
              <button onClick={handleRejectCancellation} disabled={!cancellationRejectReason.trim()} className="px-5 py-2 text-sm font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50">Reject Cancellation</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
