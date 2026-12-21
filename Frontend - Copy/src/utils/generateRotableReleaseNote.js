import JSZip from 'jszip'
import { saveAs } from 'file-saver'
import {
  NS, ImageStore, clearRuns, kid, kids, markRow, normalizeSignature,
  runPropsFrom, setCellText, textRun,
} from './generatePRF'

// The controlled SRS-INV-P01-F19 Rotatable Release Note is shipped as a template
// and filled in place, so the header, footer, logo, borders, colours and row
// sizes stay exactly as the official form.
const TEMPLATE_URL = '/templates/Rotatable_Release_Note_F19.docx'

// Rows of the single form table
const R_META = 1, R_ASSET = 3, R_FIRST_ITEM = 5, R_REQUESTER = 14, R_INVENTORY = 15
const FORM_ITEM_ROWS = 9
// Signature box (inches) inside the "Sign.:" cell
const SIGN_W = 1.0
const SIGN_H = 0.3

const fmtDate = (value) => {
  if (!value) return ''
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`)
  if (Number.isNaN(d.getTime())) return String(value)
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}
const twoNames = name => String(name || '').trim().split(/\s+/).slice(0, 2).join(' ')
const text = value => (value === null || value === undefined ? '' : String(value))

// Tick or clear the Word check box (content control) inside a cell
function setCheckbox(tc, on) {
  Array.from(tc.getElementsByTagNameNS(NS.w, 'sdt')).forEach(sdt => {
    const checked = sdt.getElementsByTagNameNS(NS.w14, 'checked')[0]
    if (checked) checked.setAttributeNS(NS.w14, 'w14:val', on ? '1' : '0')
    const glyph = sdt.getElementsByTagNameNS(NS.w, 't')[0]
    if (glyph) glyph.textContent = on ? '☒' : '☐'
  })
}

async function fillSignatureRow(tr, person, images) {
  const cells = kids(tr, 'tc')
  if (!person) return
  setCellText(cells[1], person.name, { bold: false })
  setCellText(cells[3], person.title, { bold: false })

  const sigUri = person.signature ? await normalizeSignature(person.signature) : null
  const sigRun = sigUri ? await images.run(tr.ownerDocument, sigUri, SIGN_W, SIGN_H) : null
  if (sigRun) {
    const p = kids(cells[4], 'p')[0]
    p.appendChild(sigRun)
  }
  if (person.date) {
    const p = kids(cells[5], 'p')[0]
    const rPr = runPropsFrom(p)
    clearRuns(p)
    p.appendChild(textRun(tr.ownerDocument, rPr, `Date:  ${fmtDate(person.date)}`))
  }
}

// Keep the last item and both signature rows on the same page
function keepWithNext(tr) {
  const doc = tr.ownerDocument
  kids(tr, 'tc').forEach(tc => kids(tc, 'p').forEach(p => {
    let pPr = kid(p, 'pPr')
    if (!pPr) { pPr = doc.createElementNS(NS.w, 'w:pPr'); p.insertBefore(pPr, p.firstChild) }
    if (kid(pPr, 'keepNext')) return
    const style = kid(pPr, 'pStyle')
    pPr.insertBefore(doc.createElementNS(NS.w, 'w:keepNext'), style ? style.nextSibling : pPr.firstChild)
  }))
}

// Extra item rows push the form down; the empty paragraphs under the table
// would then spill onto a blank second page, so keep just one.
function trimTrailingParagraphs(body, table) {
  const after = []
  for (let n = table.nextSibling; n; n = n.nextSibling) {
    if (n.namespaceURI === NS.w && n.localName === 'p') after.push(n)
  }
  after.slice(1).forEach(p => p.remove())
}

export async function buildRotableReleaseNoteDocx(note, templateBytes) {
  const zip = await JSZip.loadAsync(templateBytes)
  const parser = new DOMParser()
  const doc = parser.parseFromString(await zip.file('word/document.xml').async('string'), 'application/xml')
  const rels = parser.parseFromString(await zip.file('word/_rels/document.xml.rels').async('string'), 'application/xml')
  const body = doc.getElementsByTagNameNS(NS.w, 'body')[0]
  const table = kids(body, 'tbl')[0]
  const rows = kids(table, 'tr')
  if (rows.length < R_INVENTORY + 1) throw new Error('Rotatable release note template is missing rows')
  const images = new ImageStore(zip, rels)

  // PRN · Date · Type · Status · Return or final Release
  const meta = kids(rows[R_META], 'tc')
  setCellText(meta[0], text(note?.prn_number), { size: 18 })
  setCellText(meta[1], fmtDate(note?.date))
  setCheckbox(meta[2], note?.type === 'pm')
  setCheckbox(meta[4], note?.type === 'cm')
  setCheckbox(meta[6], true)
  const release = { return: 'Return', final: 'Final Release' }[note?.rotable_release] ?? ''
  setCellText(meta[meta.length - 1], release, { bold: Boolean(release) })

  const asset = kids(rows[R_ASSET], 'tc')
  setCellText(asset[0], text(note?.trainset_asset_name), { bold: false, align: 'center' })
  setCellText(asset[1], text(note?.work_order), { bold: false, align: 'center' })

  // Items: the form prints nine rows; more items get more rows of the same shape
  // An addition joins the form once it is approved, after the original lines
  const approvedBatchIds = new Set((note?.batches ?? []).filter(batch => ['approved', 'released'].includes(batch.status)).map(batch => batch.id))
  const items = (Array.isArray(note?.items) ? note.items : [])
    .filter(item => !item.release_note_batch_id || approvedBatchIds.has(item.release_note_batch_id))
  const proto = rows[R_FIRST_ITEM]
  for (let i = FORM_ITEM_ROWS; i < items.length; i++) {
    table.insertBefore(proto.cloneNode(true), rows[R_REQUESTER])
  }
  const itemRows = kids(table, 'tr').slice(R_FIRST_ITEM, R_FIRST_ITEM + Math.max(FORM_ITEM_ROWS, items.length))
  itemRows.forEach((tr, index) => {
    markRow(tr, { cantSplit: true })
    const item = items[index]
    if (!item) return
    const values = [
      text(index + 1), text(item.code), text(item.item_name), text(item.unit),
      text(item.qty_released), text(item.serial_no),
      twoNames(item.receiver_name ?? item.receiver?.name),
      text(item.receiver_title ?? item.receiver?.position),
    ]
    kids(tr, 'tc').forEach((tc, column) => setCellText(tc, values[column] ?? '', { align: column === 2 ? 'left' : 'center' }))
  })
  keepWithNext(itemRows[itemRows.length - 1])
  keepWithNext(rows[R_REQUESTER])
  markRow(rows[R_REQUESTER], { cantSplit: true })
  markRow(rows[R_INVENTORY], { cantSplit: true })
  if (items.length > FORM_ITEM_ROWS) trimTrailingParagraphs(body, table)

  // Engineer always signs; the Material Controller's name and signature
  // appear only once the note is approved.
  const requester = note?.requested_by ?? note?.requestedBy ?? null
  const specialist = note?.inventory_specialist ?? note?.inventorySpecialist ?? null
  const approver = note?.approver ?? null
  await fillSignatureRow(rows[R_REQUESTER], {
    name: note?.requested_by_name ?? requester?.name ?? '',
    title: note?.requested_by_title ?? requester?.position ?? '',
    signature: requester?.e_signature ?? note?.creator?.e_signature,
    date: note?.requested_by_date,
  }, images)
  if (note?.approved_at) {
    await fillSignatureRow(rows[R_INVENTORY], {
      name: note?.inventory_specialist_name ?? specialist?.name ?? '',
      title: note?.inventory_specialist_title ?? specialist?.position ?? '',
      signature: approver?.e_signature || specialist?.e_signature,
      date: note?.inventory_specialist_date,
    }, images)
  }

  const ser = new XMLSerializer()
  zip.file('word/document.xml', ser.serializeToString(doc))
  zip.file('word/_rels/document.xml.rels', ser.serializeToString(rels))
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE',
  })
}

export async function generateRotableReleaseNote(note) {
  const res = await fetch(TEMPLATE_URL)
  if (!res.ok) throw new Error('Rotatable release note template not found')
  const blob = await buildRotableReleaseNoteDocx(note, await res.arrayBuffer())
  saveAs(blob, `${note?.prn_number || 'Rotatable-Release-Note'}.docx`)
}
