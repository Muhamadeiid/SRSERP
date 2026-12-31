// Vendor details shown on a PO: what the quotation says, else the vendor record
// (same rule as PurchaseOrder::vendorDetails on the server).
export const vendorDetails = (quote, supplier = quote?.supplier) => ({
  vendor_address: quote?.supplier_address || supplier?.company_address || '',
  vendor_contact: quote?.supplier_contact || supplier?.interface_person || '',
  vendor_phone_email: [...new Set([
    quote?.supplier_phone || supplier?.contact_number,
    quote?.supplier_email || supplier?.phone_email,
  ].map(v => String(v ?? '').trim()).filter(Boolean))].join(' · '),
})

/** The older "Phone / Mail" field of a vendor can hold either one. */
export const vendorContactFields = supplier => {
  const either = supplier?.phone_email ?? ''
  const isEmail = either.includes('@')
  return {
    supplier_address: supplier?.company_address ?? '',
    supplier_contact: supplier?.interface_person ?? '',
    supplier_phone: supplier?.contact_number || (isEmail ? '' : either),
    supplier_email: isEmail ? either : '',
  }
}
