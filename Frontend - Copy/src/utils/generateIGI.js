import {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, Header, Footer,
  AlignmentType, BorderStyle, WidthType, ShadingType, VerticalAlign, HeightRule, ImageRun,
  TableLayoutType, TabStopType, PageNumber, PageOrientation,
} from 'docx'
import { saveAs } from 'file-saver'

// Standard form SRSHO-PF-01-06 Incoming Goods Inspection, Rev.04 (04-May-2025):
// A4 landscape, one 24-column grid table, green label cells, signature block.

const PAGE_W = 16838
const PAGE_H = 11906
const MARGIN = 851
const GRID = [638, 1172, 401, 2108, 1139, 68, 1007, 49, 1139, 482, 218, 264, 482, 488, 482, 482, 482, 482, 507, 507, 507, 6, 516, 1726]
const CONTENT_W = GRID.reduce((s, w) => s + w, 0)

const GREEN = 'E2EFD9'
const GREY = 'F2F2F2'
const line = sz => ({ style: BorderStyle.SINGLE, size: sz, color: '000000' })
const THICK = line(12)
const THIN = line(4)
const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MONTHS = MONTHS_LONG.map(m => m.slice(0, 3))
const parts = d => {
  if (!d) return null
  const [y, m, day] = String(d).slice(0, 10).split('-').map(Number)
  return y ? { y, m, day } : null
}
const longDate = d => { const p = parts(d); return p ? `${p.day}-${MONTHS_LONG[p.m - 1]}-${p.y}` : '' }
const shortDate = d => { const p = parts(d); return p ? `${String(p.day).padStart(2, '0')}-${MONTHS[p.m - 1]}-${p.y}` : '' }
const slashDate = d => {
  if (!d) return null
  const t = new Date(d)
  return Number.isNaN(t.getTime()) ? null : `${t.getDate()}/${t.getMonth() + 1}/${t.getFullYear()}`
}
const qty = v => (v === null || v === undefined || v === '' ? '' : String(Number(v)))

// Spans of the grid columns, row by row (same as the standard form).
const SPAN_INFO = [3, 1, 5, 9, 5, 1]
const SPAN_ITEM = [1, 3, 1, 3, 1]
const SPAN_CHECK = [[1, 2, 1, 1], [1, 1, 1, 1], [1, 1, 1, 2]]
const SPAN_SIG = [2, 4, 1, 7, 8, 2]

function gridWidth(start, span) {
  return GRID.slice(start, start + span).reduce((s, w) => s + w, 0)
}

function run(text, o = {}) {
  return new TextRun({ text: String(text ?? ''), font: o.font ?? 'Calibri', bold: o.bold, size: o.size ?? 22, color: o.color })
}
function p(children, o = {}) {
  return new Paragraph({
    children: Array.isArray(children) ? children : [children],
    alignment: o.align ?? AlignmentType.LEFT,
    spacing: { before: o.before ?? 0, after: 0, line: o.line ?? 240 },
    keepNext: o.keepNext,
    keepLines: o.keepNext,
  })
}

/** Lays out cells on the 24-column grid, working out each width from its span. */
function row(cells, o = {}) {
  let col = 0
  return new TableRow({
    height: o.height ? { value: o.height, rule: HeightRule.ATLEAST } : undefined,
    cantSplit: true,
    children: cells.map(c => {
      const w = gridWidth(col, c.span)
      col += c.span
      return new TableCell({
        children: c.children,
        columnSpan: c.span > 1 ? c.span : undefined,
        width: { size: w, type: WidthType.DXA },
        verticalAlign: c.vAlign ?? VerticalAlign.CENTER,
        shading: c.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: c.fill } : undefined,
        borders: { top: c.top ?? THIN, bottom: c.bottom ?? THIN, left: c.left ?? THIN, right: c.right ?? THIN },
        margins: { left: 108, right: 108 },
      })
    }),
  })
}

async function fetchBytes(url) {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    return new Uint8Array(await res.arrayBuffer())
  } catch { return null }
}

// Photo (data URL) → bytes, type and a size that fits the photo row.
async function photo(dataUrl, maxH = 115) {
  try {
    const [head, b64] = String(dataUrl).split(',')
    if (!b64) return null
    let type = (head.match(/data:image\/(\w+)/) ?? [])[1] ?? 'png'
    if (type === 'jpeg') type = 'jpg'
    if (!['png', 'jpg', 'gif', 'bmp'].includes(type)) return null
    const data = Uint8Array.from(atob(b64), ch => ch.charCodeAt(0))
    const size = await new Promise(resolve => {
      const img = new Image()
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight })
      img.onerror = () => resolve({ w: 4, h: 3 })
      img.src = dataUrl
    })
    const h = maxH
    const w = Math.min(Math.round((size.w / (size.h || 1)) * h), 330)
    return { data, type, w, h }
  } catch { return null }
}

const box = on => run(on ? '☒' : '☐', { font: 'MS Gothic', size: 20 })

const STAGES = [
  ['Requester:', 'requester'],
  ['Inventory:', 'inventory'],
  ['EHS:', 'ehs'],
  ['Quality Control:', 'quality_control'],
  ['Procurement:', 'procurement'],
  ['Management:', 'management'],
]
const ROLE_TITLES = {
  admin: 'Administrator', depot_manager: 'Depot Manager', procurement: 'Procurement', purchasing: 'Purchasing',
  store_staff: 'Store Keeper', ehs: 'EHS', manager: 'Manager', staff: 'Engineer',
}
const titleOf = u => (u ? (ROLE_TITLES[u.role] || String(u.role || '').replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase())) : '')

// ── Main export ───────────────────────────────────────────────────────────
export async function generateIGI(igi) {
  const po = igi.po ?? {}
  const prf = po.prf ?? {}
  const items = igi.items?.length ? igi.items : [{}]
  const logo = await fetchBytes('/logo.png')

  // ── Header: logo | Incoming Goods Inspection ──
  const header = new Header({
    children: [
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        columnWidths: [3098, CONTENT_W - 3098],
        layout: TableLayoutType.FIXED,
        borders: { top: NONE, left: NONE, right: NONE, bottom: line(18), insideHorizontal: NONE, insideVertical: NONE },
        rows: [new TableRow({
          height: { value: 704, rule: HeightRule.ATLEAST },
          children: [
            new TableCell({
              width: { size: 3098, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              borders: { top: NONE, left: NONE, bottom: line(18), right: line(18) },
              children: [p(logo
                ? new ImageRun({ data: logo, type: 'png', transformation: { width: 128, height: 43 } })
                : run('Rotem SRS EGYPT', { bold: true, color: 'AD0003', size: 20 }), { align: AlignmentType.CENTER })],
            }),
            new TableCell({
              width: { size: CONTENT_W - 3098, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              borders: { top: NONE, right: NONE, bottom: line(18), left: line(18) },
              children: [p(run('Incoming Goods Inspection ', { bold: true, size: 32, color: '000000' }), { align: AlignmentType.CENTER })],
            }),
          ],
        })],
      }),
      p(run('', { size: 8 })),
    ],
  })

  // ── Footer ──
  const f = (text, color) => run(text, { bold: true, size: 21, color })
  const footer = new Footer({
    children: [new Paragraph({
      border: { top: { style: BorderStyle.SINGLE, size: 12, space: 1, color: '000000' } },
      tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_W }],
      spacing: { after: 0, line: 240 },
      children: [
        f('Document No: '), f('SRS/HO-PF-01-06 ', 'C00000'), f('| '), f('Rev.: 04', 'C00000'), f(' | Rev. Date: 04-May-2025'),
        new TextRun({ children: ['\t| Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES], bold: true, size: 21, font: 'Calibri' }),
      ],
    })],
  })

  // ── Rows 1–2: IGI / supplier / PR / PO ──
  const info = ['IGI Tracking no', 'IGI Date', 'Supplier Name', 'PR Number', 'PO Number', 'Purchases order date']
  const infoValues = [igi.igi_number, longDate(igi.date), igi.supplier_name || po.vendor, String(prf.prf_number || '').replace(/-VOID.*$/, ''), po.po_number, shortDate(po.date)]
  const rows = [
    row(info.map((t, i) => ({
      span: SPAN_INFO[i], fill: GREEN, top: THICK, bottom: THIN,
      children: [p(run(t, { bold: true }), { align: AlignmentType.CENTER })],
    })), { height: 478 }),
    row(infoValues.map((t, i) => ({
      span: SPAN_INFO[i], top: THIN, bottom: THICK,
      children: [p(run(t, { bold: true, size: 20 }), { align: AlignmentType.CENTER, line: 312 })],
    })), { height: 576 }),
  ]

  // ── Row 3: item headers ──
  const heads = [
    ['Item #'], ['Description of Goods RECEIVED '], ['Batch No. /Heat No.'], ['ACTUAL Quantity RECEIVED'], ['Shelf life time', '(Years)'],
    ['Are RECEIVED goods compliant with the Purchase Order?'], ['Are RECEIVED goods comply with the Technical Requirement in MRF?'],
    ['Are RECEIVED goods comply with the EHS requirements in MRF'], ['Remark'],
  ]
  const headSpans = [...SPAN_ITEM, 5, 4, 5, 1]
  rows.push(row(heads.map((lines, i) => ({
    span: headSpans[i], fill: GREEN, top: THICK,
    left: i === 0 ? THICK : THIN, right: i === heads.length - 1 ? THICK : THIN,
    children: lines.map(t => p(run(t, { bold: true, size: 20 }), { align: AlignmentType.CENTER })),
  })), { height: 423 }))

  // ── Item rows ──
  items.forEach((it, idx) => {
    const unit = it.unit ? ` ${it.unit}` : ''
    const cells = [
      { span: 1, left: THICK, children: [p(run(it.no ?? idx + 1, { bold: true, color: '000000' }), { align: AlignmentType.CENTER })] },
      { span: 3, children: [p(run(it.description ?? '', { bold: true, color: '000000' }), { align: AlignmentType.CENTER })] },
      { span: 1, children: [p(run(it.batch_no || '-', { bold: true, color: '000000' }), { align: AlignmentType.CENTER })] },
      { span: 3, children: [p(run(qty(it.qty_received) ? `${qty(it.qty_received)}${unit}` : '', { bold: true, color: '000000' }), { align: AlignmentType.CENTER, before: 120, line: 360 })] },
      { span: 1, children: [p(run(qty(it.shelf_life) || '-', { bold: true, size: qty(it.shelf_life) ? 22 : 28 }), { align: AlignmentType.CENTER, before: 120, line: 360 })] },
    ]
    ;[it.compliant_po, it.compliant_technical, it.compliant_ehs].forEach((v, k) => {
      const spans = SPAN_CHECK[k]
      ;[box(v === true || v === 1), run('Y', { size: 20 }), box(v === false || v === 0), run('N', { size: 20 })].forEach((r, j) => {
        cells.push({ span: spans[j], children: [p(r, { align: AlignmentType.CENTER, before: 120, line: 360 })] })
      })
    })
    cells.push({ span: 1, right: THICK, children: [p(run(it.remarks ?? '', { size: 20 }), { align: AlignmentType.CENTER })] })
    rows.push(row(cells, { height: 364 }))
  })

  // ── Photos ──
  const pics = (await Promise.all((igi.photos ?? []).slice(0, 8).map(x => photo(x)))).filter(Boolean)
  const photoParas = []
  for (let i = 0; i < pics.length; i += 4) {
    const runs = []
    pics.slice(i, i + 4).forEach((ph, j) => {
      if (j) runs.push(run('   '))
      runs.push(new ImageRun({ data: ph.data, type: ph.type, transformation: { width: ph.w, height: ph.h } }))
    })
    photoParas.push(p([run(' '), ...runs], { before: 120, line: 360 }))
  }
  if (igi.photos_notes) photoParas.push(p(run(igi.photos_notes, { size: 20 }), { before: 60 }))
  if (!photoParas.length) photoParas.push(p(run(' '), { before: 120, line: 360 }))
  rows.push(row([{ span: 24, fill: GREY, top: THICK, left: THICK, right: THICK, children: [p(run('Photos of Goods'), { before: 120, line: 360 })] }], { height: 364 }))
  rows.push(row([{ span: 24, top: THICK, left: THICK, right: THICK, children: photoParas }], { height: 1459 }))

  // ── Signature validation ──
  rows.push(row([
    { span: 7, fill: GREEN, top: THICK, children: [
      p(run('Signature Validation ', { bold: true }), { keepNext: true }),
      p(run('“Signature Box should not be separated into different pages when printing”', { size: 18, color: 'FF0000' }), { keepNext: true }),
    ] },
    { span: 4, fill: GREEN, top: THICK, children: [p(run('IGI Tracking no: '), { keepNext: true })] },
    { span: 13, top: THICK, children: [p(run(igi.igi_number ?? '', { bold: true }), { keepNext: true })] },
  ], { height: 433 }))

  const requester = prf.requester
  for (const [i, [labelText, stage]] of STAGES.entries()) {
    const a = (igi.approvals ?? []).filter(x => x.stage === stage && x.action === 'approve').at(-1)
    const who = a?.approver ?? (stage === 'requester' ? requester : null)
    const sig = a?.approver?.e_signature ? await photo(a.approver.e_signature, 26) : null
    const date = slashDate(a?.acted_at)
    const top = i === 0 ? THICK : THIN
    const bottom = i === STAGES.length - 1 ? THICK : THIN
    const keep = i < STAGES.length - 1
    rows.push(row([
      { span: SPAN_SIG[0], fill: GREEN, top, bottom, children: [p(run(labelText, { bold: true }), { keepNext: keep })] },
      { span: SPAN_SIG[1], top, bottom, children: [p(run(who?.name ?? ''), { keepNext: keep })] },
      { span: SPAN_SIG[2], fill: GREEN, top, bottom, children: [p(run('Title:', { bold: true }), { keepNext: keep })] },
      { span: SPAN_SIG[3], top, bottom, children: [p(run(titleOf(who)), { keepNext: keep })] },
      { span: SPAN_SIG[4], top, bottom, children: [p(sig
        ? [run('Sign: '), new ImageRun({ data: sig.data, type: sig.type, transformation: { width: Math.min(sig.w, 110), height: sig.h } })]
        : [run('Sign:')], { keepNext: keep })] },
      { span: SPAN_SIG[5], top, bottom, children: [p(run(date ? `Date: ${date}` : 'Date:    /     /'), { keepNext: keep })] },
    ], { height: i === 0 ? 433 : 440 }))
  }

  const table = new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: GRID,
    layout: TableLayoutType.FIXED,
    borders: { top: THICK, left: THICK, bottom: THICK, right: THICK, insideHorizontal: line(6), insideVertical: line(6) },
    rows,
  })

  const doc = new Document({
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [{
      properties: {
        page: {
          // docx swaps width and height for landscape, so give the portrait A4 size.
          size: { width: PAGE_H, height: PAGE_W, orientation: PageOrientation.LANDSCAPE },
          margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN, header: 284, footer: 567 },
        },
      },
      headers: { default: header },
      footers: { default: footer },
      children: [table, p(run(''))],
    }],
  })

  const blob = await Packer.toBlob(doc)
  saveAs(blob, `SRSHO-PF-01-06 Incoming Goods Inspection ${igi.igi_number ?? 'IGI'}.docx`)
}
