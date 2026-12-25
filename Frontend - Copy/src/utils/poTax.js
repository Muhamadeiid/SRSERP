// PO taxes: VAT 14% is added by default (can be switched off) and the
// Egyptian withholding tax is deducted from the subtotal (before VAT).
// Must match PurchaseOrder::VAT_RATE / WITHHOLDING_RATES on the backend.

export const VAT_RATE = 14

export const WITHHOLDING_TYPES = [
  { value: 'none',     label: 'No withholding tax',      name: '',         rate: 0 },
  { value: 'supplies', label: 'Supplies (توريدات) – 1%', name: 'Supplies', rate: 1 },
  { value: 'services', label: 'Services (خدمات) – 3%',   name: 'Services', rate: 3 },
]

export const withholdingType = (value) =>
  WITHHOLDING_TYPES.find(t => t.value === value) || WITHHOLDING_TYPES[0]

const round2 = (n) => Math.round(n * 100) / 100

/** Amounts for the PO form while it is being filled in. */
export function taxAmounts(subtotal, vatOn, whtType) {
  const vat = vatOn ? round2(subtotal * VAT_RATE / 100) : 0
  const wht = round2(subtotal * withholdingType(whtType).rate / 100)
  return { vat, wht, total: round2(subtotal + vat - wht) }
}

/**
 * Totals and labels of a saved PO. POs made before the rate choices
 * (vat_rate is null) are shown from their stored amounts as before.
 */
export function poTotals(po) {
  const items = po?.items ?? []
  const subtotal = items.reduce((s, it) => s + Number(it.total ?? (Number(it.qty || 0) * Number(it.unit_price || 0))), 0)
  const vat = Number(po?.tax || 0)
  const wht = Number(po?.withholding_tax || 0)
  const additive = !!po?.withholding_tax_additive
  const total = subtotal + vat + (additive ? wht : -wht)

  const rated = po?.vat_rate !== null && po?.vat_rate !== undefined
  const vatRate = Number(po?.vat_rate || 0)
  const vatLabel = rated ? (vatRate > 0 ? `VAT ${vatRate}%` : 'VAT (not applied)') : 'TAX'

  let whtLabel = 'Withholding tax'
  if (additive) whtLabel = 'Withholding tax (14% added)'
  else if (po?.withholding_type && po.withholding_type !== 'none') {
    const t = withholdingType(po.withholding_type)
    whtLabel = `Withholding tax – ${t.name} ${Number(po.withholding_rate ?? t.rate)}%`
  }

  return { subtotal, vat, wht, additive, total, vatLabel, whtLabel, rated, vatRate }
}
