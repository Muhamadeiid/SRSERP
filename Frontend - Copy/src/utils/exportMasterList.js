// Excel export shared by the PO and IGI master lists (same look as the PRF one).
export async function exportMasterList({ sheet, columns, rows, fileName }) {
  const [{ default: ExcelJS }, { saveAs }] = await Promise.all([import('exceljs'), import('file-saver')])
  const wb = new ExcelJS.Workbook()
  wb.creator = 'SRS Procurement'
  const ws = wb.addWorksheet(sheet, { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = columns
  rows.forEach(row => ws.addRow(row))

  const head = ws.getRow(1)
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B5E38' } }
  head.alignment = { vertical: 'middle', horizontal: 'center' }
  head.height = 22

  const thin = { style: 'thin', color: { argb: 'FFE5E7EB' } }
  ws.eachRow({ includeEmpty: false }, (row, rowNum) => {
    row.alignment = { vertical: 'middle', horizontal: rowNum === 1 ? 'center' : 'left', wrapText: true }
    row.eachCell(cell => { cell.border = { top: thin, left: thin, bottom: thin, right: thin } })
  })
  columns.forEach((col, i) => { if (col.numFmt) ws.getColumn(i + 1).numFmt = col.numFmt })

  const buffer = await wb.xlsx.writeBuffer()
  saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `${fileName}-${new Date().toISOString().slice(0, 10)}.xlsx`)
}
