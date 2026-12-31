// SRS-PRC-P01-F02: the ten criteria, as worded on the form, and their weights.
export const EVALUATION_CRITERIA = [
  ['c01', 'Lead time between the quotation response and the quotation requisition.', 15],
  ['c02', 'Adhering to the lead time for delivery.', 15],
  ['c03', 'Quality of supplied Parts/Products/Material.', 10],
  ['c04', 'Invoice response after sending PO.', 10],
  ['c05', 'Payment process.', 5],
  ['c06', 'Competitiveness of price.', 10],
  ['c07', 'Reputation of company.', 5],
  ['c08', 'Level of assistance in research and technical support.', 10],
  ['c09', 'After sale services quality.', 5],
  ['c10', 'Inherent to the EHS requirements', 15],
]

export const grandTotal = ratings => EVALUATION_CRITERIA.reduce((sum, [key]) => sum + (Number(ratings?.[key]) || 0), 0)

export const weightedPercentage = ratings =>
  Math.round(EVALUATION_CRITERIA.reduce((sum, [key, , weight]) => sum + ((Number(ratings?.[key]) || 0) / 5) * weight, 0) * 100) / 100
