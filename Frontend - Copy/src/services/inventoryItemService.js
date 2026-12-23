import api from './axios'

/** Suggestions for the Release Note item picker — open to everyone. */
export const searchInventoryItems = (q, field = 'name') =>
  api.get('/inventory-items/search', { params: { q, field } }).then(r => r.data?.data ?? [])

/** Full items list — Material Controller (and admin) only. */
export const getInventoryItems = (params = {}) =>
  api.get('/inventory-items', { params }).then(r => ({ data: r.data?.data ?? [], counts: r.data?.counts ?? {} }))

export const createInventoryItem = payload =>
  api.post('/inventory-items', payload).then(r => r.data?.data)

export const updateInventoryItem = (id, payload) =>
  api.put(`/inventory-items/${id}`, payload).then(r => r.data?.data)

export const deleteInventoryItem = id =>
  api.delete(`/inventory-items/${id}`).then(r => r.data)

export const importInventoryItems = file => {
  const body = new FormData()
  body.append('file', file)
  return api.post('/inventory-items/import', body, { headers: { 'Content-Type': 'multipart/form-data' } }).then(r => r.data)
}

const saveBlob = (blob, name) => {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const downloadInventoryTemplate = () =>
  api.get('/inventory-items/template', { responseType: 'blob' })
    .then(r => saveBlob(r.data, 'Items_Master_List_Template.xlsx'))

export const exportInventoryItems = () =>
  api.get('/inventory-items/export', { responseType: 'blob' })
    .then(r => saveBlob(r.data, `Items_Master_List_${new Date().toISOString().slice(0, 10)}.xlsx`))
