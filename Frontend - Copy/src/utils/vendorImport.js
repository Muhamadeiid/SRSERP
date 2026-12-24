// Vendor import file for Procurement → Vendors, built from the Vendor Master
// List SRS-PRC-P01-F03 plus the F01 assessment answers and the F02 ratings.
// The same layout is read back from an .xlsx or from rows pasted out of Excel
// (pasting works even when ShadowCube has encrypted the saved workbook).

export const CRITERIA = [
  ['valid_commercial_registration', 'Valid Commercial Registration'],
  ['valid_tax_registration', 'Tax ID / Valid Certificate'],
  ['technical_support_available', 'Technical Support Team'],
  ['timely_competitive_quotations', 'Timely Competitive Quotations'],
  ['clear_payment_lead_time', 'Clear Payment Terms & Lead Time'],
  ['clear_warranty_terms', 'Clear Warranty Terms'],
  ['ehs_compliant', 'EHS Requirements'],
]
export const RATINGS = [
  ['c01', 'C-01', 0.15, 'Lead time between the quotation response and the quotation requisition'],
  ['c02', 'C-02', 0.15, 'Adhering with the lead time for delivery'],
  ['c03', 'C-03', 0.10, 'Quality of supplied Parts/Products/Material'],
  ['c04', 'C-04', 0.10, 'Invoice response after sending PO'],
  ['c05', 'C-05', 0.05, 'Payment process'],
  ['c06', 'C-06', 0.10, 'Competitiveness of price'],
  ['c07', 'C-07', 0.05, 'Reputation of company'],
  ['c08', 'C-08', 0.10, 'Level of assistance in research and technical support'],
  ['c09', 'C-09', 0.05, 'After sale services quality'],
  ['c10', 'C-10', 0.15, 'Inherent to the EHS requirements'],
]

// [key, header, width, kind]
export const COLUMNS = [
  ['company_name', 'Supplier Name', 32, 'text'],
  ['specialties', 'Specialities', 36, 'text'],
  ['business_type', 'Interface / Type of Business', 30, 'text'],
  ['lead_time', 'Lead Time', 11, 'text'],
  ['origin', 'Origin', 11, 'text'],
  ['interface_person', 'Contact Person', 18, 'text'],
  ['contact_number', 'Contact No.', 15, 'text'],
  ['phone_email', 'E-mail', 24, 'text'],
  ['company_address', 'Company Address', 28, 'text'],
  ...CRITERIA.map(([k, h]) => [k, h, 14, 'yesno']),
  ['evaluation_date', 'Evaluation Date', 14, 'date'],
  ...RATINGS.map(([k, h]) => [k, h, 7, 'rating']),
]
const HEADERS = COLUMNS.map(c => c[1])
const TEMPLATE_NAME = 'SRS Vendors Import.xlsx'

const yes = v => {
  if (typeof v === 'boolean') return v
  const s = String(v ?? '').trim().toLowerCase()
  if (['yes', 'y', 'true', '1', '✓', 'نعم'].includes(s)) return true
  if (['no', 'n', 'false', '0', 'x', 'لا'].includes(s)) return false
  return null
}
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
const pad = n => String(n).padStart(2, '0')
function isoDate(v) {
  if (v == null || v === '') return null
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`
  if (typeof v === 'number') return isoDate(new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000))
  const s = String(v).trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)          // dd/mm/yyyy
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`
  m = s.match(/^(\d{1,2})[\s/-]([A-Za-z]{3})[A-Za-z]*[\s/-](\d{2,4})$/) // 14-Jan-2026
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`
  return 'invalid'
}

/** Excel cell values (one array per row, in COLUMNS order) → import rows + problems. */
export function rowsFromCells(table) {
  const rows = [], problems = []
  table.forEach((cells, idx) => {
    const line = idx + 2
    const get = i => {
      let v = cells[i]
      if (v && typeof v === 'object' && !(v instanceof Date)) v = v.result ?? v.text ?? (v.richText ? v.richText.map(t => t.text).join('') : null)
      return typeof v === 'string' ? v.trim() : v
    }
    const name = String(get(0) ?? '').replace(/\s+/g, ' ').trim()
    if (!name) return
    const row = { company_name: name, ratings: {} }
    COLUMNS.forEach(([key, header, , kind], i) => {
      if (i === 0) return
      const v = get(i)
      if (kind === 'text') { if (v != null && v !== '') row[key] = String(v) }
      else if (kind === 'yesno') {
        const b = yes(v)
        if (b === null && v != null && v !== '') problems.push(`Row ${line}: "${header}" must be Yes or No`)
        row[key] = b ?? false
      } else if (kind === 'date') {
        const d = isoDate(v)
        if (d === 'invalid') problems.push(`Row ${line}: "${header}" is not a date`)
        else if (d) row.evaluation_date = d
      } else if (kind === 'rating' && v != null && v !== '') {
        const n = Number(v)
        if (!Number.isInteger(n) || n < 1 || n > 5) problems.push(`Row ${line}: ${header} must be a whole number from 1 to 5`)
        else row.ratings[key] = n
      }
    })
    const given = Object.keys(row.ratings).length
    if (given && given < RATINGS.length) problems.push(`Row ${line}: fill all ten C-01..C-10 ratings or leave them all empty`)
    if (!given) delete row.ratings
    rows.push(row)
  })
  return { rows, problems }
}

/** Reads the vendor sheet of an .xlsx file. */
export async function readVendorFile(file) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(await file.arrayBuffer()) }
  catch { throw new Error('This Excel file is protected (ShadowCube) and cannot be read here. Open it in Excel, select the vendor rows and use "Paste from Excel" instead.') }
  const ws = wb.worksheets.find(s => String(s.getCell(1, 1).value ?? '').trim() === HEADERS[0]) ?? wb.worksheets[0]
  if (String(ws.getCell(1, 1).value ?? '').trim() !== HEADERS[0]) throw new Error('Use the vendor import template: the first column must be "Supplier Name".')
  const table = []
  ws.eachRow((row, n) => { if (n > 1) table.push(COLUMNS.map((_, i) => row.getCell(i + 1).value)) })
  return rowsFromCells(table)
}

/** Rows copied from Excel arrive as tab-separated text; the header row is optional. */
export function readPastedRows(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n').filter(l => l.trim())
  const table = lines.map(l => l.split('\t'))
  if (table.length && String(table[0][0]).trim() === HEADERS[0]) table.shift()
  return rowsFromCells(table)
}

/** Builds the template workbook (optionally pre-filled with vendors). */
export async function buildVendorWorkbook(ExcelJS, vendors = []) {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'SRS-ERP'
  const ws = wb.addWorksheet('Vendors', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] })
  const thin = { style: 'thin', color: { argb: 'FFBFBFBF' } }
  const border = { top: thin, left: thin, bottom: thin, right: thin }
  const groups = { text: 'FFD9D9D9', yesno: 'FFE2EFD9', date: 'FFDDEBF7', rating: 'FFFCE4D6' }
  ws.columns = [...COLUMNS.map(([key, header, width]) => ({ key, header, width })), { key: 'perf', header: 'Perf. %', width: 9 }]
  const head = ws.getRow(1)
  head.height = 45
  head.eachCell((cell, n) => {
    const kind = COLUMNS[n - 1]?.[3] ?? 'rating'
    cell.font = { bold: true, size: 10 }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: groups[kind] } }
    cell.border = border
  })
  const firstRating = COLUMNS.findIndex(c => c[3] === 'rating') + 1
  const colLetter = n => { let s = ''; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) } return s }
  const perfCol = COLUMNS.length + 1
  const rowsToWrite = Math.max(vendors.length, 1) + 200
  for (let r = 2; r <= rowsToWrite + 1; r++) {
    const v = vendors[r - 2]
    const row = ws.getRow(r)
    COLUMNS.forEach(([key, , , kind], i) => {
      const cell = row.getCell(i + 1)
      if (v) {
        if (kind === 'yesno') cell.value = v[key] === false ? 'No' : 'Yes'
        else if (kind === 'rating') cell.value = v.ratings?.[key] ?? null
        else if (kind === 'date') cell.value = v.evaluation_date ? new Date(`${v.evaluation_date}T00:00:00Z`) : null
        else cell.value = v[key] ?? null
      }
      if (kind === 'yesno') cell.dataValidation = { type: 'list', allowBlank: true, formulae: ['"Yes,No"'] }
      if (kind === 'rating') cell.dataValidation = { type: 'whole', operator: 'between', allowBlank: true, formulae: [1, 5], showErrorMessage: true, error: 'Rating from 1 to 5' }
      if (kind === 'date') cell.numFmt = 'dd-mmm-yyyy'
      if (kind === 'text') cell.numFmt = '@'
      cell.alignment = { vertical: 'middle', wrapText: kind === 'text', horizontal: kind === 'text' ? 'left' : 'center' }
      if (v) cell.border = border
    })
    // Perf. % exactly as the Vendor Master List: Σ rating / 5 × weight.
    const parts = RATINGS.map(([, , w], i) => `${colLetter(firstRating + i)}${r}/5*${w}`).join('+')
    const cell = row.getCell(perfCol)
    const result = v?.ratings && Object.keys(v.ratings).length === RATINGS.length
      ? RATINGS.reduce((s, [k, , w]) => s + v.ratings[k] / 5 * w, 0) : ''
    cell.value = { formula: `IF(COUNT(${colLetter(firstRating)}${r}:${colLetter(firstRating + RATINGS.length - 1)}${r})=10,${parts},"")`, result }
    cell.numFmt = '0%'
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    if (v) { cell.border = border; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCE4D6' } } }
  }

  const help = wb.addWorksheet('Instructions')
  help.columns = [{ width: 24 }, { width: 90 }]
  const lines = [
    ['SRS Vendors Import', ''],
    ['', ''],
    ['How to upload', 'Procurement Management → Vendors → Import Vendors. Pick this file, or select the rows in Excel (with or without the header) and use "Paste from Excel".'],
    ['Existing vendors', 'A vendor with the same name is not duplicated: only its empty details are filled, nothing already in the system is overwritten.'],
    ['Assessment (green)', 'SRS-PRC-P01-F01 criteria, Yes / No. A new vendor is Approved only when all seven are Yes; otherwise it stays Pending and is not offered in quotations.'],
    ['Ratings (peach)', 'SRS-PRC-P01-F02 vendor evaluation C-01..C-10, 1 to 5, with its date. Fill all ten or leave all empty. The same vendor + date is imported once.'],
    ['Result', '≥ 70 % Approved, below 70 % Re-evaluation (improvement within 30 days). Next evaluation is six months after the evaluation date.'],
    ['', ''],
    ['Criteria', 'Weight'],
    ...RATINGS.map(([, h, w, d]) => [h, `${d} (${Math.round(w * 100)}%)`]),
  ]
  lines.forEach((l, i) => {
    const row = help.addRow(l)
    if (i === 0) row.getCell(1).font = { bold: true, size: 14 }
    else row.getCell(1).font = { bold: true }
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' }
  })
  return wb
}

export async function downloadVendorTemplate(vendors = []) {
  const [{ default: ExcelJS }, { saveAs }] = await Promise.all([import('exceljs'), import('file-saver')])
  const wb = await buildVendorWorkbook(ExcelJS, vendors)
  const buffer = await wb.xlsx.writeBuffer()
  saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), TEMPLATE_NAME)
}
