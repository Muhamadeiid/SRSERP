// SRS-PRC-P01-F09 Master List PR PO Control Sheet (Rev.05).
// Column layout, the sheet's own formulas (worked out here for the page and the
// dashboard, and written as real formulas in the Excel file), and the export.

export const MASTER_SHEET = 'SRS-PRC-P01-F09 Master PR PO '
const Q = `'${MASTER_SHEET}'!`

const D_MMM = '[$-409]d-mmm-yy;@'
const DD_MMM = '[$-409]dd-mmm-yy;@'

// key = column letter, w = width as shown in Excel, calc = peach "do not fill" cell.
export const COLUMNS = [
  { key: 'A', header: 'No', w: 5.57, nf: 'General' },
  { key: 'B', header: 'Item description', w: 72.14, left: true },
  { key: 'C', header: 'Category', w: 25 },
  { key: 'D', header: 'Requester', w: 16.29 },
  { key: 'E', header: 'MFR No', w: 16.29 },
  { key: 'F', header: 'MRF Date', w: 13.43, nf: D_MMM, date: true },
  { key: 'G', header: 'MRF Req by Date', w: 13.14, nf: D_MMM, date: true },
  { key: 'H', header: 'Quotation Request date', w: 15, nf: D_MMM, date: true },
  { key: 'I', header: 'Quotation Recived Date', w: 14, nf: D_MMM, date: true },
  { key: 'J', header: 'Lead Time Between Qutation (7 Days)', w: 17.57, nf: '0.00', calc: true },
  { key: 'K', header: 'Supplier', w: 38.14 },
  { key: 'L', header: 'Country \nof origin', w: 13.57 },
  { key: 'M', header: 'Local / Foreign', w: 16.43 },
  { key: 'N', header: 'PO No.', w: 16.14 },
  { key: 'O', header: 'PO date', w: 15.29, nf: DD_MMM, date: true },
  { key: 'P', header: 'Department', w: 16.43 },
  { key: 'Q', header: 'MRF \nQuantity', w: 13.29, nf: '0' },
  { key: 'R', header: 'Unit', w: 8.14 },
  { key: 'S', header: 'Unit Cost', w: 14, nf: '[$EGP] #,##0.00' },
  { key: 'T', header: 'Currency', w: 12 },
  { key: 'U', header: 'MOQ', w: 10.86 },
  { key: 'V', header: 'Expected Lead Time (Week)', w: 16 },
  { key: 'W', header: 'Procurement\nResponsible', w: 16.57 },
  { key: 'X', header: 'IGI No', w: 8.43 },
  { key: 'Y', header: 'IGI date', w: 12.43, nf: DD_MMM, date: true },
  { key: 'Z', header: 'Inspector', w: 15.86, calc: true },
  { key: 'AA', header: 'IGI Accepted QTY', w: 13.57, nf: '0.0' },
  { key: 'AB', header: 'Rejected \nQTY', w: 14.71 },
  { key: 'AC', header: 'Remaining', w: 14.43, nf: '0.0' },
  { key: 'AD', header: 'Status', w: 13 },
  { key: 'AE', header: 'Supplying date', w: 16.57, nf: DD_MMM, date: true, calc: true },
  { key: 'AF', header: 'Actual Lead Time (Weeks)', w: 15.86, nf: '0.00', calc: true },
  { key: 'AG', header: 'Delay From Lead time', w: 13.29, nf: '0.00', calc: true },
  { key: 'AH', header: 'Delay from Req by date', w: 15.71, nf: '0.0', calc: true },
  { key: 'AI', header: 'Remark', w: 11.57 },
  { key: 'AJ', header: 'Lead time for Quotation index', w: 20.43, nf: '0.0', calc: true },
  { key: 'AK', header: 'Case Statues', w: 14.14, calc: true },
  { key: 'AL', header: 'MRF Present', w: 14.14, calc: true },
  { key: 'AM', header: 'Quotation Requested', w: 15.14, calc: true },
  { key: 'AN', header: 'Quotation Recived', w: 13, calc: true },
  { key: 'AO', header: 'PO Created', w: 8.57, calc: true },
  { key: 'AP', header: 'IGI Created', w: 9.57, calc: true },
  { key: 'AQ', header: 'Quotation Statues', w: 13, calc: true },
  { key: 'AR', header: 'Delivary statues', w: 17.43, calc: true },
  { key: 'AS', header: 'Vendor Statues', w: 13, calc: true },
]

// The sheet's formulas for row r (same text as the standard file).
const FORMULAS = {
  J: r => `I${r}-H${r}`,
  Z: r => `D${r}`,
  AD: r => `IF(AC${r}="","Cancelled",IF(AA${r}=0,"Not supplied",IF(Q${r}=AA${r},"Supplied",IF(Q${r}>AA${r},"Partily supplied",IF(AA${r}>Q${r},"Over supplied",IF(AA${r}=0,"Not supplied"))))))`,
  AE: r => `IF(AD${r}="Supplied",Y${r}," ")`,
  AF: r => `IF(ISBLANK(${Q}$Y${r}), 0, ABS(IF(${Q}$AD${r}="Supplied", (${Q}$AE${r}-${Q}$O${r})/7, 0)))`,
  AG: r => `IF(${Q}$AD${r}="supplied",IF(${Q}$AF${r}-${Q}$V${r}<0,0,${Q}$AF${r}-${Q}$V${r}),0)`,
  AH: r => `IF(ISBLANK(${Q}$Y${r}), 0, ABS(IFERROR(IF(${Q}$AD${r}="Supplied",((${Q}$AE${r}-${Q}$G${r})/7)/${Q}$V${r},0),0)))`,
  AJ: r => `${Q}$J${r}/7`,
  AK: r => `IF(${Q}$AA${r}>0,"Closed",IF(${Q}$AD${r}="Cancelled","Closed","Open"))`,
  AL: r => `IF(ISBLANK(${Q}$E${r}),"No","Yes")`,
  AM: r => `IF(ISBLANK(${Q}$H${r}),"No","Yes")`,
  AN: r => `IF(ISBLANK(${Q}$I${r}),"No","Yes")`,
  AO: r => `IF(ISBLANK(${Q}$O${r}),"No","Yes")`,
  AP: r => `IF(ISBLANK(${Q}$Y${r}),"No","Yes")`,
  AQ: r => `IF(${Q}$AJ${r}>1,"Late","On Time")`,
  AR: r => `IF(${Q}$AG${r}>1,"Late Delivary","On Time Delivary")`,
}

// Index sheet lists (dropdowns of the standard file).
export const INDEX = {
  Category: ['Components and Parts', 'Consumables', 'Tools and Equipment', 'Electronics', 'Safety equipment', 'Office Supply/ Furniture', 'IT Equipment', 'Others'],
  Department: ['PM', 'CM', 'QC', 'EHS', 'HR', 'ADM', 'WLD', 'PRC', 'INV', 'IT', 'WAR'],
  'Local / Foreign': ['Local', 'Foreign'],
  Unit: ['EA', 'gm', 'kg', 'Liter', 'ml', 'Drum', 'Set', 'm', 'cm'],
  Currency: ['EGP', 'USD', 'EUR', 'KRW'],
}

const DAY = 86400000
const EPOCH = Date.UTC(1899, 11, 30)
// Excel date serial from 'YYYY-MM-DD' (or null).
export const serial = iso => {
  if (!iso) return null
  const t = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(t) ? null : Math.round((t - EPOCH) / DAY)
}
const blank = v => v === null || v === undefined || v === ''
const num = v => (blank(v) || Number.isNaN(Number(v)) ? 0 : Number(v))

/** Works out the calculated columns exactly like the sheet does. */
export function calculate(d) {
  const o = { ...d }
  const H = serial(d.H), I = serial(d.I), O = serial(d.O), Y = serial(d.Y), G = serial(d.G)
  // A date typed as text that is not a real date (e.g. 30-feb-26) gives #VALUE! like in Excel.
  const badQuote = (!blank(d.H) && H === null) || (!blank(d.I) && I === null)
  o.J = badQuote ? '#VALUE!' : (I ?? 0) - (H ?? 0)
  o.Z = d.D ?? null
  const AA = num(d.AA), Qty = num(d.Q)
  o.AD = blank(d.AC) ? 'Cancelled'
    : AA === 0 ? 'Not supplied'
    : Qty === AA ? 'Supplied'
    : Qty > AA ? 'Partily supplied'
    : 'Over supplied'
  const supplied = o.AD === 'Supplied'
  o.AE = supplied ? d.Y : null
  const AE = supplied ? Y : null
  o.AF = Y === null ? 0 : Math.abs(supplied ? ((AE ?? 0) - (O ?? 0)) / 7 : 0)
  o.AG = supplied ? Math.max(o.AF - num(d.V), 0) : 0
  const V = num(d.V)
  o.AH = Y === null ? 0 : Math.abs(supplied && V !== 0 ? (((AE ?? 0) - (G ?? 0)) / 7) / V : 0)
  o.AJ = badQuote ? '#VALUE!' : o.J / 7
  o.AK = AA > 0 ? 'Closed' : o.AD === 'Cancelled' ? 'Closed' : 'Open'
  o.AL = blank(d.E) ? 'No' : 'Yes'
  o.AM = blank(d.H) ? 'No' : 'Yes'
  o.AN = blank(d.I) ? 'No' : 'Yes'
  o.AO = blank(d.O) ? 'No' : 'Yes'
  o.AP = blank(d.Y) ? 'No' : 'Yes'
  o.AQ = badQuote ? '#VALUE!' : o.AJ > 1 ? 'Late' : 'On Time'
  o.AR = o.AG > 1 ? 'Late Delivary' : 'On Time Delivary'
  o.AS = d.AS ?? null
  return o
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthKey = iso => (iso ? String(iso).slice(0, 7) : null)
const monthLabel = key => (key ? `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : '(blank)')
const label = v => (blank(v) ? '(blank)' : String(v).trim())

function distinctBy(rows, groupOf, valueOf) {
  const map = new Map()
  rows.forEach(r => {
    const g = groupOf(r); const v = valueOf(r)
    if (!map.has(g)) map.set(g, new Set())
    if (!blank(v)) map.get(g).add(String(v).trim().toUpperCase())
  })
  return [...map].map(([name, set]) => ({ name, value: set.size }))
}
const byValue = list => list.sort((a, b) => b.value - a.value)

/** The dashboard of the standard file (its 6 pivots and 2 delay charts). */
export function dashboard(rows) {
  const prf = r => r.E
  const months = rows.filter(r => r.F)
  const avgBy = (key) => {
    const map = new Map()
    rows.filter(r => r.O).forEach(r => {
      const k = monthKey(r.O); const m = map.get(k) || { s: 0, n: 0 }
      m.s += Number(r[key] || 0); m.n++; map.set(k, m)
    })
    return [...map].sort(([a], [b]) => a.localeCompare(b)).map(([k, m]) => ({ name: monthLabel(k), value: +(m.s / m.n).toFixed(2) }))
  }
  return {
    caseStatus: byValue(distinctBy(rows, r => label(r.AK), prf)),
    perMonth: distinctBy(months, r => monthKey(r.F), prf).sort((a, b) => a.name.localeCompare(b.name)).map(x => ({ ...x, name: monthLabel(x.name) })),
    perCategory: byValue([...rows.reduce((m, r) => m.set(label(r.C), (m.get(label(r.C)) || 0) + (blank(r.E) ? 0 : 1)), new Map())].map(([name, value]) => ({ name, value }))),
    lateDelivery: byValue(distinctBy(rows, r => label(r.AR), prf)),
    perDepartment: byValue(distinctBy(rows, r => label(r.P), prf)),
    supplierPerCategory: byValue(distinctBy(rows, r => label(r.C), r => r.K)),
    delayFromRequest: avgBy('AH'),
    delayFromLeadTime: avgBy('AG'),
  }
}

export const DASHBOARD_CHARTS = [
  ['caseStatus', 'PRFs Statues', 'Distinct Count of MFR No'],
  ['perMonth', 'Total PRFs per Months', 'Distinct Count of MFR No'],
  ['perCategory', 'Total PRF Per Category', 'Count of MFR No'],
  ['lateDelivery', 'Total Late Delivary', 'Distinct Count of MFR No'],
  ['perDepartment', 'Total PRF Per Department', 'Distinct Count of MFR No'],
  ['supplierPerCategory', 'Supplier Per Category', 'Distinct Count of Supplier'],
  ['delayFromRequest', 'Average Delay from request by day', 'Average of Delay from Req by date'],
  ['delayFromLeadTime', 'Average Delay from Lead Time', 'Average of Delay From Lead time'],
]

// ── Excel export ─────────────────────────────────────────────────────────
const GREY = 'FFD9D9D9'
const PEACH = 'FFFCE4D6'
const thin = { style: 'thin', color: { argb: 'FF000000' } }
const box = { top: thin, left: thin, bottom: thin, right: thin }
const font = (extra = {}) => ({ name: 'Calibri', size: 11, ...extra })
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const width = w => w + 0.71
const dateVal = iso => {
  if (!iso) return null
  const t = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(t) ? null : new Date(t)
}

function instructionsSheet(wb, today) {
  const ws = wb.addWorksheet('Instructions')
  ;[8.14, 10.29, 18.29, ...Array(15).fill(8.14)].forEach((w, i) => { ws.getColumn(i + 1).width = width(w) })
  const put = (addr, text, extra = {}) => { const c = ws.getCell(addr); c.value = text; c.font = font(extra.font); if (extra.fill) c.fill = fill(extra.fill); if (extra.border) c.border = box }
  put('B3', 'Date:', { fill: 'FFD0CECE', border: true }); put('C3', today, { border: true }); ws.getCell('C3').numFmt = 'd-mmm-yy'
  put('B4', 'Tracking No:', { fill: 'FFD0CECE', border: true }); put('C4', null, { border: true })
  put('B6', 'SRS-PRC-P01-F09 Master PR PO Instructions', { font: { bold: true } })
  put('B7', 'Category is a dropdown list with the categories mentioned in PRFs so that the Category is matched with the PRF')
  put('B8', 'MRF Date, MRF Req by Date, Quotation Request date, Quotation Recived Date, PO date, IGI date are (Date Formated Cells) so only dates should be filled in these cells')
  put('B9', 'Symbols and abriviations should not be filled in any cell the this worksheet (Ex: -, _ , *)')
  put('B10', null, { fill: PEACH }); put('C10', 'Color Coded cells are cells with automatic calculations and functions that should not be filled manually ')
  put('B11', 'In case of cancelling a PRF, the records of (IGI Accepted QTY, Rejected \nQTY, Remaining) should be removed, and the cells should be empty so that the statues will be automatically change to "Cancelled"')
  put('B13', 'Monthly Budget', { font: { bold: true } })
  put('B14', 'Category is a dropdown list with the categories mentioned in PRFs so that the Category is matched with the PRF')
  put('B15', 'The tracking number of the monthly budget record should be filled ')
  put('B16', null, { fill: PEACH }); put('C16', 'Color Coded cells are cells with automatic calculations and functions that should not be filled manually ')
  put('B18', 'Dashboard', { font: { bold: true } })
  put('B19', 'Dashboard is automated after filling the data in the Master PR PO Control sheet')
  put('B20', 'After filling the data, go to Dashboard worksheet -> Data Tab -> Refresh All, this will make the dashboard update the readings of the charts')
  put('B22', 'General Instructions', { font: { bold: true } })
  put('B23', 'Creating any other working sheets other than the 4 main working sheets will result in errors in dashboard calculation')
  put('B24', 'Freezing Pans will result in errors ')
  put('B25', 'Update the SRS-QM-P09-F02 Process Performance file with the readings from the dashboard with the subtitle "Target"')
  for (let r = 1; r <= 26; r++) ws.getRow(r).height = 15
  ws.pageSetup.printArea = 'A1:R26'
}

function masterSheet(wb, rows) {
  const ws = wb.addWorksheet(MASTER_SHEET)
  COLUMNS.forEach((c, i) => { ws.getColumn(i + 1).width = width(c.w) })
  const head = ws.getRow(1)
  COLUMNS.forEach((c, i) => {
    const cell = head.getCell(i + 1)
    cell.value = c.header
    cell.font = font({ bold: true })
    cell.fill = fill(GREY)
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = box
  })
  head.height = 45

  rows.forEach((row, idx) => {
    const r = idx + 2
    const v = calculate(row)
    const xr = ws.getRow(r)
    COLUMNS.forEach((c, i) => {
      const cell = xr.getCell(i + 1)
      const f = FORMULAS[c.key]
      if (f) {
        const raw = c.key === 'AE' ? (v.AE ? (dateVal(v.AE) ?? v.AE) : ' ') : v[c.key]
        const result = raw === '#VALUE!' ? { error: '#VALUE!' } : raw
        cell.value = { formula: f(r), result }
      } else if (c.date) {
        // Keep a date that was typed as text (as in the old sheet) rather than dropping it.
        cell.value = dateVal(v[c.key]) ?? (blank(v[c.key]) ? null : String(v[c.key]))
      } else {
        const val = v[c.key]
        cell.value = blank(val) ? null : val
      }
      if (c.nf) cell.numFmt = c.nf
      cell.font = font()
      cell.border = box
      cell.alignment = { horizontal: c.left ? 'left' : 'center', vertical: 'middle' }
      if (c.calc) cell.fill = fill(PEACH)
    })
  })

  const last = Math.max(rows.length + 1, 2)
  // Status colours (same rules and order as the standard file).
  ws.addConditionalFormatting({
    ref: `AD1:AD${last}`,
    rules: [
      ['Cancelled', 'FFFF0000'], ['Partily supplied', 'FFFFFF00'], ['Not supplied', 'FFFFFFFF'],
      ['Supplied', 'FF00B050'], ['Partially Supplied', 'FFFFC000'],
    ].map(([text, argb], i) => ({
      type: 'containsText', operator: 'containsText', text, priority: i + 1,
      style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb } } },
    })),
  })
  // Dropdowns from the Index sheet.
  const lists = { C: 'Index!$A$2:$A$9', M: 'Index!$C$2:$C$3', P: 'Index!$B$2:$B$12', R: 'Index!$D$2:$D$10', T: 'Index!$E$2:$E$5' }
  Object.entries(lists).forEach(([col, ref]) => {
    for (let r = 2; r <= last; r++) {
      ws.getCell(`${col}${r}`).dataValidation = { type: 'list', allowBlank: true, showErrorMessage: false, formulae: [ref] }
    }
  })
}

function budgetSheet(wb, budget) {
  const ws = wb.addWorksheet('Monthly Budget')
  const heads = ['#', 'Date', 'Item description', 'Category', 'Delivery Term', 'STOCK', 'AVERAGE USAGE ', 'UNIT PRICE (EGP)', 'QTY', 'Unit', 'TOTAL (EGP)', 'Monthly Budget Tracking no.']
  ;[3, 16.57, 27.57, 17.71, 15.71, 7.29, 18.14, 18.71, 5.57, 5.86, 12.57, 22.57].forEach((w, i) => { ws.getColumn(i + 1).width = width(w) })
  heads.forEach((h, i) => {
    const c = ws.getRow(1).getCell(i + 1)
    c.value = h; c.font = font({ size: 9, bold: true }); c.fill = fill(GREY); c.border = box
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
  })
  const list = budget.length ? budget : [{}]
  list.forEach((b, i) => {
    const r = i + 2
    const row = ws.getRow(r)
    const values = [budget.length ? i + 1 : null, dateVal(b.date), b.description, b.category, b.delivery_term, b.stock, b.average_usage, b.unit_price, b.quantity, b.unit, null, b.tracking]
    values.forEach((val, c) => {
      const cell = row.getCell(c + 1)
      cell.value = c === 10 ? { formula: `H${r}*I${r}`, result: Number(b.unit_price || 0) * Number(b.quantity || 0) } : (blank(val) ? null : val)
      cell.font = font({ size: 9 }); cell.border = box
    })
    row.getCell(2).numFmt = 'm/d/yyyy'
    row.getCell(11).fill = fill(PEACH)
  })
  ws.autoFilter = { from: 'A1', to: 'L1' }
}

function dashboardSheet(wb, rows) {
  const ws = wb.addWorksheet('Dashboard')
  const data = dashboard(rows.map(calculate))
  ws.getCell('A1').value = 'SRS-PRC-P01-F09 Master PR PO Dashboard'
  ws.getCell('A1').font = font({ bold: true, size: 14 })
  ws.getCell('A2').value = 'The same readings as the system dashboard (Procurement → Master List → Control Sheet).'
  ws.getCell('A2').font = font({ italic: true, color: { argb: 'FF7F7F7F' } })
  let col = 1
  DASHBOARD_CHARTS.forEach(([key, title, measure]) => {
    const list = data[key]
    ws.getColumn(col).width = 30; ws.getColumn(col + 1).width = 18; ws.getColumn(col + 2).width = 3
    const t = ws.getCell(4, col); t.value = title; t.font = font({ bold: true })
    ;['Row Labels', measure].forEach((h, i) => {
      const c = ws.getCell(5, col + i); c.value = h; c.font = font({ bold: true }); c.fill = fill(GREY); c.border = box
      c.alignment = { wrapText: true, vertical: 'middle' }
    })
    list.forEach((it, i) => {
      const a = ws.getCell(6 + i, col); a.value = it.name; a.border = box; a.font = font()
      const b = ws.getCell(6 + i, col + 1); b.value = it.value; b.border = box; b.font = font()
    })
    const isAvg = key.startsWith('delay')
    const g = ws.getCell(6 + list.length, col); g.value = isAvg ? 'Average' : 'Grand Total'; g.font = font({ bold: true }); g.border = box
    const gv = ws.getCell(6 + list.length, col + 1)
    gv.value = isAvg
      ? +(list.reduce((s, x) => s + x.value, 0) / (list.length || 1)).toFixed(2)
      : (['perCategory'].includes(key) ? list.reduce((s, x) => s + x.value, 0) : new Set(rows.map(r => String(r.E || '').toUpperCase()).filter(Boolean)).size)
    gv.font = font({ bold: true }); gv.border = box
    col += 3
  })
}

function indexSheet(wb) {
  const ws = wb.addWorksheet('Index', { state: 'hidden' })
  ;[22.14, 19, 8.43, 8.43, 8.43].forEach((w, i) => { ws.getColumn(i + 1).width = width(w) })
  Object.entries(INDEX).forEach(([head, list], i) => {
    ws.getCell(1, i + 1).value = head
    list.forEach((v, j) => { ws.getCell(j + 2, i + 1).value = v })
  })
}

/** Builds the F09 workbook: Instructions, Master PR PO, Monthly Budget, Dashboard, Index (hidden). */
export async function exportMasterControl({ rows, budget = [] }) {
  const [{ default: ExcelJS }, { saveAs }] = await Promise.all([import('exceljs'), import('file-saver')])
  const wb = new ExcelJS.Workbook()
  wb.creator = 'SRS Procurement'
  wb.calcProperties = { fullCalcOnLoad: true }
  const now = new Date()
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
  instructionsSheet(wb, today)
  masterSheet(wb, rows)
  budgetSheet(wb, budget)
  dashboardSheet(wb, rows)
  indexSheet(wb)
  wb.views = [{ activeTab: 1 }]
  const buffer = await wb.xlsx.writeBuffer()
  const stamp = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `SRS-PRC-P01-F09-EG1- Master List PR PO Control Sheet Rev.05 ${stamp}.xlsx`)
}

/**
 * Reads the old rows from an import file: the JSON prepared from the standard
 * Excel, or the Excel itself when it is not protected.
 */
export async function readLegacyFile(file) {
  const COLS = COLUMNS.map(c => c.key)
  if (/\.json$/i.test(file.name)) {
    const data = JSON.parse(await file.text())
    if (!Array.isArray(data?.rows)) throw new Error('This is not a Master List import file')
    return data.rows
  }
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(await file.arrayBuffer()) }
  catch { throw new Error('The Excel file is protected and cannot be read here. Use the JSON import file instead.') }
  const ws = wb.worksheets.find(s => s.name.trim() === MASTER_SHEET.trim())
  if (!ws) throw new Error(`Sheet "${MASTER_SHEET.trim()}" not found`)
  const iso = v => (v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'number' ? new Date(EPOCH + v * DAY).toISOString().slice(0, 10) : null)
  const out = []
  ws.eachRow((row, n) => {
    if (n === 1) return
    const o = {}
    COLUMNS.forEach((c, i) => {
      let v = row.getCell(i + 1).value
      if (v && typeof v === 'object' && !(v instanceof Date)) v = v.result ?? v.text ?? null
      if (c.date) v = iso(v)
      else if (typeof v === 'string') v = v.trim() || null
      o[COLS[i]] = v ?? null
    })
    if (o.B || o.E) out.push(o)
  })
  return out
}
