import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeightRule, ImageRun, Packer, PageNumber, Paragraph,
  ShadingType, Table, TableCell, TableLayoutType, TableRow, TabStopType, TextRun, VerticalAlign, WidthType,
} from 'docx'
import { saveAs } from 'file-saver'
import { EVALUATION_CRITERIA, grandTotal } from './vendorEvaluation'

// Vendor Evaluation, SRS-PRC-P01-F02 Rev. 03. Column edges are the ones of the
// controlled form, so rows with different columns share one grid.
const GRID = [2632, 140, 1984, 1166, 1062, 860, 202, 1064, 1064]
const WIDTH = GRID.reduce((a, b) => a + b, 0)
const CREAM = 'FFF2CC'
const GREEN = 'E2EFD9'
const GREY = 'F2F2F2'
const LINE = { style: BorderStyle.SINGLE, size: 12, color: '000000' }
const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
const HEADER_LINE = { style: BorderStyle.SINGLE, size: 18, color: '7F7F7F' }
const CENTER = AlignmentType.CENTER

const ROLE_TITLES = { procurement: 'Procurement', purchasing: 'Procurement', depot_manager: 'Depot Manager' }

const run = (text, options = {}) => new TextRun({ text: String(text ?? ''), font: 'Arial', size: 22, ...options })
const para = (children, alignment) => new Paragraph({ alignment, spacing: { before: 0, after: 0 }, children: [].concat(children) })

/** An evaluation that is not saved yet has no number; scores nobody has given stay blank. */
export async function generateVendorEvaluation(supplier, evaluation) {
  const logo = await fetch('/logo.png').then(r => (r.ok ? r.arrayBuffer() : null)).then(b => b && new Uint8Array(b)).catch(() => null)
  const ratings = evaluation.ratings ?? {}

  /** cells: [content, grid columns, options] */
  const row = (height, cells) => {
    let at = 0
    return new TableRow({
      cantSplit: true,
      height: { value: height, rule: HeightRule.ATLEAST },
      children: cells.map(([content, span, { fill, align, ...font } = {}]) => {
        const width = GRID.slice(at, at + span).reduce((a, b) => a + b, 0)
        at += span
        return new TableCell({
          width: { size: width, type: WidthType.DXA }, columnSpan: span, verticalAlign: VerticalAlign.CENTER,
          shading: fill ? { type: ShadingType.CLEAR, color: 'auto', fill } : undefined,
          margins: { left: 108, right: 108 },
          children: [para(run(content, font), align)],
        })
      }),
    })
  }

  const date = new Date(`${String(evaluation.evaluation_date).slice(0, 10)}T00:00:00`)
    .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replaceAll(' ', '-')
  const head = { fill: CREAM, bold: true, align: CENTER }
  const info = (label, value) => row(364, [[label, 2, { fill: GREY, align: CENTER }], [value, 7, { font: 'Calibri' }]])
  // Columns 1-5 sit on grid spans 1, 1, 2, 1, 1.
  const scoreCells = (content, options) => [1, 1, 2, 1, 1].map((span, i) => [content(i + 1), span, { align: CENTER, ...options }])
  const complete = EVALUATION_CRITERIA.every(([key]) => Number(ratings[key]) > 0)
  const columnTotal = n => EVALUATION_CRITERIA.filter(([key]) => Number(ratings[key]) === n).length * n || ''

  const table = new Table({
    width: { size: WIDTH, type: WidthType.DXA }, columnWidths: GRID, layout: TableLayoutType.FIXED,
    borders: { top: LINE, bottom: LINE, left: LINE, right: LINE, insideHorizontal: LINE, insideVertical: LINE },
    rows: [
      row(478, [['VE Number', 1, head], ['Date', 2, head], ['Prepared By', 3, head], ['Title', 3, head]]),
      row(576, [
        [evaluation.evaluation_number || 'Preliminary', 1, { bold: true, align: CENTER }], [date, 2, { bold: true, align: CENTER }],
        [evaluation.preparer?.name, 3, { align: CENTER }], [ROLE_TITLES[evaluation.preparer?.role], 3, { align: CENTER }],
      ]),
      row(422, [['Vendor /Supplier Information', 9, { fill: GREEN, bold: true, align: CENTER }]]),
      info('Company name', supplier.company_name),
      info('Company address', supplier.company_address),
      info('Interface Person', supplier.interface_person),
      info('Type of business', supplier.business_type || supplier.specialties),
      info('Phone/Mail', [supplier.contact_number, supplier.phone_email].filter((v, i, all) => v && all.indexOf(v) === i).join(' / ')),
      info('Number of locations', supplier.locations_count),
      row(432, [['Vendor Evaluation', 3, { fill: GREEN }], ...scoreCells(n => n, { fill: GREEN })]),
      ...EVALUATION_CRITERIA.map(([key, label]) => row(624, [
        [label, 3, { fill: GREY, size: 20 }],
        ...scoreCells(n => (Number(ratings[key]) === n ? '☒' : '☐'), { font: 'MS Gothic' }),
      ])),
      row(720, [['Column totals', 3, { fill: GREEN }], ...scoreCells(columnTotal)]),
      row(720, [['Grand total', 3, { fill: GREEN }], [complete ? grandTotal(ratings) : '', 6, { align: CENTER }]]),
    ],
  })

  const headerCell = (width, child, right) => new TableCell({
    width: { size: width, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
    borders: { top: NONE, left: NONE, right: right || NONE, bottom: HEADER_LINE },
    children: [para(child, CENTER)],
  })
  const header = new Header({
    children: [
      new Table({
        width: { size: WIDTH, type: WidthType.DXA }, columnWidths: [2100, WIDTH - 2100], layout: TableLayoutType.FIXED,
        rows: [new TableRow({
          height: { value: 704, rule: HeightRule.ATLEAST },
          children: [
            headerCell(2100, logo
              ? new ImageRun({ data: logo, type: 'png', transformation: { width: 127, height: 38 } })
              : run('Rotem SRS EGYPT', { bold: true }), HEADER_LINE),
            headerCell(WIDTH - 2100, run('Vendor Evaluation', { font: 'Calibri', bold: true, size: 32, color: '7F7F7F' })),
          ],
        })],
      }),
      para(run('', { size: 8 })),
    ],
  })
  const foot = (text, color = '000000') => run(text, { font: 'Calibri', bold: true, size: 21, color })
  const footer = new Footer({
    children: [new Paragraph({
      border: { top: { style: BorderStyle.SINGLE, size: 12, space: 1, color: '000000' } },
      tabStops: [{ type: TabStopType.RIGHT, position: WIDTH }],
      children: [
        foot('Document No: '), foot('SRS-PRC-P01-F02', 'C00000'), foot('| '), foot('Rev.: 03', 'C00000'), foot(' | Rev. Date: 04/05/2025'),
        new TextRun({ children: ['\t| Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES], font: 'Calibri', bold: true, size: 21, color: '000000' }),
      ],
    })],
  })

  const doc = new Document({
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 851, right: 851, bottom: 851, left: 851, header: 284, footer: 567 } } },
      headers: { default: header }, footers: { default: footer }, children: [table],
    }],
  })
  const stamp = String(evaluation.evaluation_date).slice(2, 10).replaceAll('-', '')
  const safeName = String(supplier.company_name).replace(/[\\/:*?"<>|]/g, ' ').trim()
  saveAs(await Packer.toBlob(doc), `SRS-PRC-P01-F02 Vendor evaluation form ${evaluation.evaluation_number || 'Preliminary'}-${stamp} ${safeName}.docx`)
}
