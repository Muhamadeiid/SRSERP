// PRF, PO and IGI numbers: PRF-EG1-0225-2026 (sequence, then year).
const PATTERN = /^([A-Z]+-EG1)-(\d+)-(20\d\d)/i

/** Sequence part of a PRF, PO or IGI number, or null when it is written another way. */
export const trackingSequence = number => {
  const m = String(number || '').match(PATTERN)
  return m ? Number(m[2]) : null
}

/** A PO gets its number at the last approval. */
export const poNumber = po => po?.po_number || 'No number yet'

/** Sort key: by year, then by sequence. */
export const trackingKey = number =>
  (number || '~~~~ZZZZ').replace(PATTERN, '$1-$3-$2').replace(/(\d+)/g, d => d.padStart(6, '0'))
