import { saveAs } from 'file-saver'
import { poApprovalCycle } from './poApprovalCycle'
import { poTotals } from './poTax'

// Purchase Order in the exact layout of the standard form SRS-PRC-P01-F07 Rev.02
// (sheet "SE", columns A-K, landscape A4 on one page). Rows 1-16 are fixed;
// every extra item row pushes the rows below it down by one.

const FONT = 'Malgun Gothic'
const GREY = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } }
const WHITE = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } }
const THIN = { style: 'thin', color: { argb: 'FF000000' } }
const THICK = { style: 'thick', color: { argb: 'FF000000' } }
const EGP = '_([$EGP] * #,##0.00_);_([$EGP] * (#,##0.00);_([$EGP] * "-"??_);_(@_)'
const DATE = '[$-409]d-mmm-yyyy;@'

// Column widths (characters) and fixed row heights (points) of the standard.
const WIDTHS = [4.57, 55.14, 8.29, 38.43, 17.43, 12.57, 20.86, 24, 46.57, 7.43, 8.14]
const TOP_HEIGHTS = [13.25, 13.25, 11.5, 16.5, 17.25, 17.25, 17.25, 17.25, 17.25, 17.25, 17.25, 17.25, 17.25, 17.25, 17.25]
// Rows 17-30 of the standard (after the first item row).
const LOW_HEIGHTS = [17.25, 17.25, 17.25, 19.25, 34.25, 17.25, 17.25, 25.25, 18.5, 0, 17.25, 42, 17.25, 17.25]

const FOOTER = '&L&"-,Bold"&12Document No: SRS-PRC-P01-F07 | Rev.: 02  | Rev. Date 04/05/2025&R&"-,Bold"&12 |     Page &P of &N'

const COL = 'ABCDEFGHIJK'
const at = (c, r) => `${COL[c - 1]}${r}`
const pxWidth = chars => Math.round(chars * 7 + 5)
const num = v => (v === null || v === undefined || v === '' ? null : Number(v))

function dataUriImage(value) {
  if (!value || typeof value !== 'string' || !value.startsWith('data:image/')) return null
  const ext = value.slice(11, value.indexOf(';')).replace('jpg', 'jpeg')
  if (!['png', 'jpeg', 'gif'].includes(ext)) return null
  return { base64: value, extension: ext }
}

async function logoImage() {
  try {
    const res = await fetch('/logo.png')
    if (!res.ok) return null
    return { buffer: await res.arrayBuffer(), extension: 'png' }
  } catch { return null }
}

const shortDate = d => {
  if (!d) return ''
  const x = new Date(d)
  return `${x.getDate()}/${x.getMonth() + 1}/${x.getFullYear()}`
}

// "PRF-EG1-2026-0254" -> "PRF (254)", as the standard writes it.
const prfLabel = number => {
  const clean = String(number || '').replace(/-VOID.*$/, '')
  const seq = clean.match(/(\d+)$/)
  return seq ? `PRF (${Number(seq[1])})` : clean
}

export async function generatePO_Excel(po) {
  const cycle = poApprovalCycle(po)
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Rotem SRS'

  const ws = wb.addWorksheet('SE', {
    views: [{ showGridLines: true }],
    pageSetup: {
      paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1,
      margins: { left: 0.7, right: 0.7, top: 0.75, bottom: 1.574, header: 0.3, footer: 0.8 },
    },
    headerFooter: { oddFooter: FOOTER },
  })
  ws.properties.defaultRowHeight = 17.25
  // Excel shows a stored width 0.71 smaller (cell padding), so store width + 0.71.
  WIDTHS.forEach((w, i) => { ws.getColumn(i + 1).width = w + 0.71 })

  const items = po.items?.length ? po.items : [{}]
  const d = items.length - 1            // shift for rows below the first item
  const R = n => n + d                  // standard row number -> actual row

  TOP_HEIGHTS.forEach((h, i) => { ws.getRow(i + 1).height = h })
  LOW_HEIGHTS.forEach((h, i) => {
    const row = ws.getRow(R(17 + i))
    row.height = h
    if (h === 0) row.hidden = true
  })

  const cell = (ref, { value, font = {}, fill, align, numFmt } = {}) => {
    const c = ws.getCell(ref)
    if (value !== undefined) c.value = value
    c.font = { name: FONT, size: 12, ...font }
    if (fill) c.fill = fill
    c.alignment = { vertical: 'middle', ...align }
    if (numFmt) c.numFmt = numFmt
    return c
  }
  // Sets edges on every cell of a range (outer edges only for a box).
  const edges = (from, to, sides) => {
    const a = ws.getCell(from), b = ws.getCell(to || from)
    for (let r = a.row; r <= b.row; r++) {
      for (let c = a.col; c <= b.col; c++) {
        const target = ws.getCell(r, c)
        const border = { ...(target.border || {}) }
        if (sides.top && r === a.row) border.top = sides.top
        if (sides.bottom && r === b.row) border.bottom = sides.bottom
        if (sides.left && c === a.col) border.left = sides.left
        if (sides.right && c === b.col) border.right = sides.right
        target.border = border
      }
    }
  }
  const box = (from, to) => edges(from, to, { top: THIN, bottom: THIN, left: THIN, right: THIN })
  const merged = (from, to, opts) => { ws.mergeCells(`${from}:${to}`); const c = cell(from, opts); box(from, to); return c }
  const center = { horizontal: 'center', vertical: 'middle' }

  // ── Title (rows 1-3) ──────────────────────────────────────────────────────
  ws.mergeCells('A1:A3'); ws.mergeCells('B1:H3'); ws.mergeCells('I1:J3')
  cell('A1', { font: { name: 'Arial', size: 10 }, align: { ...center, wrapText: true } })
  cell('B1', { value: cycle.isDraft ? 'Purchase Order - DRAFT' : 'Purchase Order ', font: { name: 'Calibri', size: 16, bold: true }, align: { ...center, wrapText: true } })
  cell('I1', { value: 'طلب شراء', font: { name: 'Calibri', size: 16, bold: true }, align: { horizontal: 'right', vertical: 'middle', wrapText: true, readingOrder: 'rtl' } })
  edges('A1', 'A3', { right: THICK })
  edges('B1', 'B3', { left: THICK })
  edges('A3', 'J3', { bottom: THICK })
  edges('A4', 'J4', { top: THICK })

  const logo = await logoImage()
  if (logo) {
    const id = wb.addImage(logo)
    // Standard: 115.75 x 33.1 pt, 37.4 pt from the left and 4.2 pt from the top
    // (offsets measured in Excel against the standard file).
    ws.addImage(id, { tl: { col: 1.23, row: 0.39 }, ext: { width: 154, height: 44 }, editAs: 'oneCell' })
  }

  // ── PO / Date / Category (rows 5-9) and address ─────────────────────────
  edges('I5', 'J5', { bottom: THIN })
  const info = [
    ['PO', po.po_number ?? '', undefined],
    ['Date', po.date ? new Date(po.date) : '', DATE],
    ['CATEGORY', po.category ?? '', undefined],
  ]
  info.forEach(([label, value, numFmt], i) => {
    const r = 6 + i
    cell(`H${r}`, { value: label, align: { horizontal: 'left' } })
    edges(`H${r}`, null, { right: THIN })
    merged(`I${r}`, `J${r}`, { value, align: center, numFmt: numFmt || (i === 2 ? DATE : undefined), fill: i === 2 ? WHITE : undefined })
    edges(`K${r}`, null, { left: THIN })
  })
  cell('A7', { value: 'Address: Office 211, P5, Podium 1, CFC', font: { bold: true, underline: true } })
  edges('I9', 'J9', { top: THIN })

  // ── Vendor / Ship To (rows 9-14) ─────────────────────────────────────────
  const supplier = po.selected_quotation?.supplier
  edges('A9', 'B9', { bottom: THIN }); edges('E9', 'F9', { bottom: THIN })
  merged('A10', 'B10', { value: '    Vendor :', font: { bold: true }, fill: GREY, align: { horizontal: 'left' } })
  cell('E10', { value: 'Ship To :', font: { bold: true }, fill: GREY })
  cell('F10', { font: { bold: true }, fill: GREY })
  edges('E10', 'F10', { top: THIN, bottom: THIN, left: THIN, right: THIN })
  cell('A11', { value: supplier?.company_name || po.vendor || '', font: { name: 'Calibri', size: 11, bold: true }, align: { vertical: 'bottom' } })
  edges('A11', 'B11', { top: THIN })
  ws.mergeCells('E11:F11')
  cell('E11', { value: 'Rotem SRS :', font: { bold: true }, align: { horizontal: 'left' } })
  edges('E11', 'F11', { top: THIN })
  cell('A12', { value: supplier?.company_address ? ` ${supplier.company_address}` : '', font: { name: 'Calibri', size: 11 }, align: { vertical: 'bottom' } })
  cell('E12', { value: 'Shipping Address: 250 ST-Degla ', font: { size: 11 } })
  cell('A13', { value: supplier?.contact_number ? `Phone : ${supplier.contact_number}` : 'Phone : ', fill: WHITE })
  cell('E13', { value: 'Phone no: 201060604163', numFmt: '@' })
  edges('A14', 'J14', { bottom: THIN })

  // ── Items (row 15 header, rows 16.. items) ───────────────────────────────
  ;['NO', 'Item Description ', 'Stock ', 'Average Con', 'QTY', 'Unit', 'Unit Price', 'Total '].forEach((h, i) => {
    cell(at(i + 1, 15), { value: h, fill: GREY, align: center, numFmt: [2, 4, 5].includes(i) ? DATE : undefined }); box(at(i + 1, 15))
  })
  merged('I15', 'J15', { value: 'Remark ', fill: GREY, align: center })
  edges('K15', null, { left: THIN })

  items.forEach((it, idx) => {
    const r = 16 + idx
    const qty = num(it.qty), price = num(it.unit_price)
    const desc = it.item_description ?? ''
    cell(`A${r}`, { value: it.no ?? (po.items?.length ? idx + 1 : ''), font: { size: 10 }, align: center })
    cell(`B${r}`, { value: desc, font: { name: 'Calibri' }, align: { ...center, wrapText: true } })
    cell(`C${r}`, { value: it.stock || '-', font: { name: 'Calibri' }, align: center, numFmt: '0' })
    cell(`D${r}`, { value: it.average_con || '-', font: { name: '현대하모니 L' }, align: center, numFmt: '0' })
    cell(`E${r}`, { value: qty, font: { name: '현대하모니 L' }, align: center, numFmt: '0' })
    cell(`F${r}`, { value: it.unit ?? '', font: { name: 'Calibri' }, align: { ...center, wrapText: true } })
    cell(`G${r}`, { value: price, align: { ...center, wrapText: true }, numFmt: EGP })
    cell(`H${r}`, { value: { formula: `G${r}*E${r}`, result: (qty ?? 0) * (price ?? 0) }, align: { horizontal: 'left' }, numFmt: EGP })
    for (let c = 1; c <= 8; c++) box(at(c, r))
    merged(`I${r}`, `J${r}`, { value: it.remark ?? '', font: { size: 10 }, align: { ...center, wrapText: true } })
    edges(`K${r}`, null, { left: THIN })
    // Long descriptions wrap onto more lines (about 55 characters each).
    ws.getRow(r).height = 17.25 * Math.max(1, Math.ceil(String(desc).length / 55))
  })

  // ── Totals (rows 17-20) ──────────────────────────────────────────────────
  const lastItem = 16 + d
  const subtotal = items.reduce((s, it) => s + (num(it.qty) ?? 0) * (num(it.unit_price) ?? 0), 0)
  const tax = num(po.tax) ?? 0
  const wht = num(po.withholding_tax) ?? 0
  const sub = R(17), taxRow = R(18), whtRow = R(19), totalRow = R(20)

  edges(`A${sub}`, `F${sub}`, { top: THIN }); edges(`J${sub}`, null, { top: THIN })
  edges(`G${sub}`, null, { right: THIN })
  cell(`H${sub}`, { value: { formula: `SUM(H16:H${lastItem})`, result: subtotal }, align: { horizontal: 'left' }, numFmt: EGP })

  const totals = poTotals(po)
  cell(`G${taxRow}`, { value: totals.vatLabel, align: { ...center, wrapText: true }, numFmt: EGP })
  const vatPct = totals.rated ? totals.vatRate : 14
  const standardTax = vatPct > 0 && Math.abs(tax - subtotal * vatPct / 100) < 0.01
  cell(`H${taxRow}`, { value: standardTax ? { formula: `H${sub}*${vatPct}/100`, result: tax } : tax, align: { horizontal: 'left' }, numFmt: EGP })
  edges(`A${taxRow}`, `C${taxRow}`, { bottom: THIN })

  cell(`G${whtRow}`, { value: totals.whtLabel, align: { ...center, wrapText: true }, numFmt: EGP })
  const whtPct = !totals.additive && po.withholding_rate ? Number(po.withholding_rate) : 0
  const standardWht = whtPct > 0 && Math.abs(wht - subtotal * whtPct / 100) < 0.01
  cell(`H${whtRow}`, { value: standardWht ? { formula: `H${sub}*${whtPct}/100`, result: wht } : (wht ? wht : '-'), align: { horizontal: 'left' }, numFmt: EGP })

  cell(`G${totalRow}`, { value: 'TOTAL ', align: { ...center, wrapText: true }, numFmt: EGP })
  const sign = po.withholding_tax_additive ? '+' : '-'
  cell(`H${totalRow}`, {
    value: { formula: wht ? `SUM(H${sub}:H${taxRow})${sign}H${whtRow}` : `SUM(H${sub}:H${taxRow})`, result: subtotal + tax + (wht ? (po.withholding_tax_additive ? wht : -wht) : 0) },
    align: { horizontal: 'left' }, numFmt: EGP,
  })
  ;[sub, taxRow, whtRow, totalRow].forEach(r => { box(`H${r}`); edges(`G${r}`, null, { right: THIN }); edges(`I${r}`, null, { left: THIN }) })
  edges(`H${R(21)}`, null, { top: THIN })

  // ── Delivery terms and comments (rows 19-26) ─────────────────────────────
  merged(`A${whtRow}`, `C${whtRow}`, { value: po.delivery_terms ? `Delivery terms: ${po.delivery_terms}` : 'Delivery terms:', fill: GREY, align: { horizontal: 'left' } })
  merged(`A${totalRow}`, `C${R(21)}`, {
    value: [
      `Delivery period :    ${po.delivery_period || 'Week after receipt'}`,
      `Payment Terms :  ${po.payment_terms || '100% payment after receipt'}`,
      `Receipt location :  ${po.receipt_location || 'Company Warehouse.'}`,
    ].join('\n'),
    font: { name: 'Arial' }, align: { horizontal: 'left', wrapText: true },
  })
  merged(`A${R(22)}`, `C${R(22)}`, { value: 'Comments or Special Instructions', fill: GREY, align: { horizontal: 'left' } })
  merged(`A${R(23)}`, `C${R(26)}`, { value: po.comments || 'Banking Transfer', align: { horizontal: 'left', vertical: 'top' } })
  for (let r = whtRow; r <= R(26); r++) edges(`D${r}`, null, { left: THIN })
  edges(`D${R(26)}`, `J${R(26)}`, { bottom: THIN })

  // ── Signatures (rows 27-29) ──────────────────────────────────────────────
  const sigs = [
    { range: ['A', 'C'], label: 'Requester ', approval: null, text: prfLabel(po.prf?.prf_number) },
    { range: ['D', 'D'], label: 'Procurement', approval: cycle.approval('procurement') },
    { range: ['E', 'F'], label: 'Logistics Manager / Inventory', approval: null },
    { range: ['G', 'H'], label: 'Depot Manager', approval: cycle.approval('depot_manager') },
    { range: ['I', 'J'], label: 'MD', approval: cycle.approval('managing_director') },
  ]
  const year = po.date ? new Date(po.date).getFullYear() : new Date().getFullYear()
  const head = R(27), signRow = R(28), dateRow = R(29)
  sigs.forEach(({ range: [from, to], label, approval, text }) => {
    const span = (r, opts) => (from === to ? (box(`${from}${r}`), cell(`${from}${r}`, opts)) : merged(`${from}${r}`, `${to}${r}`, opts))
    span(head, { value: label, fill: GREY, align: { ...center, wrapText: label !== 'Depot Manager' && label !== 'MD' && label !== 'Requester ' }, numFmt: label === 'Depot Manager' ? DATE : undefined })
    const image = dataUriImage(approval?.approver?.e_signature)
    span(signRow, { value: text ?? (approval && !image ? approval.approver?.name ?? '' : ''), align: center })
    span(dateRow, { value: approval?.acted_at ? shortDate(approval.acted_at) : `/${year}`, align: { horizontal: 'right', wrapText: from === 'A' } })
    if (image) {
      const c0 = COL.indexOf(from), c1 = COL.indexOf(to)
      const spanPx = WIDTHS.slice(c0, c1 + 1).reduce((s, w) => s + pxWidth(w), 0)
      const w = 110, h = 46
      const startPx = Math.max(0, (spanPx - w) / 2)
      // Walk the start offset into the right column.
      let col = c0, rest = startPx
      while (col < c1 && rest > pxWidth(WIDTHS[col])) { rest -= pxWidth(WIDTHS[col]); col++ }
      ws.addImage(wb.addImage(image), { tl: { col: col + rest / pxWidth(WIDTHS[col]), row: signRow - 1 + 0.08 }, ext: { width: w, height: h }, editAs: 'oneCell' })
    }
  })
  ;[head, signRow, dateRow].forEach(r => edges(`K${r}`, null, { left: THIN }))
  edges(`A${R(30)}`, `J${R(30)}`, { top: THIN })


  const buffer = await wb.xlsx.writeBuffer()
  saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `SRS-PRC-P01-F07 ${po.po_number ?? 'PO'}.xlsx`)
}
