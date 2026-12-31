import { API_BASE_URL as BASE_URL } from '../config/api'

async function request(path, options = {}) {
  const token = localStorage.getItem('srs_token')
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers },
    ...options,
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) {
    if (payload.errors) throw new Error(Object.values(payload.errors).flat()[0])
    throw new Error(payload.message || 'Request failed')
  }
  return payload
}

export const getSuppliers = (params = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString()
  return request(`/procurement/suppliers${qs ? `?${qs}` : ''}`)
}
export const createSupplier = data => request('/procurement/suppliers', { method: 'POST', body: JSON.stringify(data) })
export const importSuppliers = rows => request('/procurement/suppliers/import', { method: 'POST', body: JSON.stringify({ rows }) })
export const updateSupplier = (id, data) => request(`/procurement/suppliers/${id}`, { method: 'PUT', body: JSON.stringify(data) })
export const getEvaluationSuggestion = id => request(`/procurement/suppliers/${id}/evaluation-suggestion`)
export const evaluateSupplier = (id, data) => request(`/procurement/suppliers/${id}/evaluations`, { method: 'POST', body: JSON.stringify(data) })
export const getQuotations = prfId => request(`/procurement/prfs/${prfId}/quotations`)
export const createQuotation = (prfId, data) => request(`/procurement/prfs/${prfId}/quotations`, { method: 'POST', body: JSON.stringify(data) })
export const getBudgets = () => request('/procurement/budgets')
export const createBudget = data => request('/procurement/budgets', { method: 'POST', body: JSON.stringify(data) })
export const decideBudget = (id, data) => request(`/procurement/budgets/${id}/decision`, { method: 'POST', body: JSON.stringify(data) })
export const getRejectedGoods = () => request('/procurement/rejected-goods')
export const createRejectedGood = data => request('/procurement/rejected-goods', { method: 'POST', body: JSON.stringify(data) })
export const updateRejectedGood = (id, data) => request(`/procurement/rejected-goods/${id}`, { method: 'PUT', body: JSON.stringify(data) })
export const getControlLog = (params = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString()
  return request(`/procurement/control-log${qs ? `?${qs}` : ''}`)
}
export const deleteQuotation = (prfId, quotationId) => request(`/procurement/prfs/${prfId}/quotations/${quotationId}`, { method: 'DELETE' })
// SRS-PRC-P01-F09 Master List PR PO Control Sheet
export const getMasterControl = () => request('/procurement/master-control')
export const importMasterControl = rows => request('/procurement/master-control/import', { method: 'POST', body: JSON.stringify({ rows }) })
export const updateQuotationReceived = (itemId, date) => request(`/procurement/master-control/items/${itemId}/quotation-received`, { method: 'PATCH', body: JSON.stringify({ date }) })
export const updatePrfDepartment = (prfId, department) => request(`/procurement/master-control/prfs/${prfId}/department`, { method: 'PATCH', body: JSON.stringify({ department }) })
