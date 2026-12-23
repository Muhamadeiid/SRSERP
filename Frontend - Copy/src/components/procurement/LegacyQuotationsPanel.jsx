import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { createQuotation } from '../../services/procurementRegistryService'

const fmtShort = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

/**
 * The older whole-PRF quotation comparison (one price per supplier for the
 * whole PRF, minimum 3 suppliers). Kept for everyone who does not have the
 * item-quotations permission yet.
 */
export default function LegacyQuotationsPanel({ prfId, quotations, suppliers, onChanged }) {
  const [quoteForm, setQuoteForm] = useState(null)
  const [busy, setBusy] = useState(false)

  const saveQuote = async e => {
    e.preventDefault(); setBusy(true)
    try {
      await createQuotation(prfId, {
        ...quoteForm,
        supplier_id:Number(quoteForm.supplier_id),
        lead_time_days:quoteForm.lead_time_days?Number(quoteForm.lead_time_days):null,
        available_quantity:quoteForm.available_quantity?Number(quoteForm.available_quantity):null,
        minimum_order_quantity:quoteForm.minimum_order_quantity?Number(quoteForm.minimum_order_quantity):null,
        price_before_vat:Number(quoteForm.price_before_vat||0),
        vat:Number(quoteForm.vat||0),
      })
      setQuoteForm(null); await onChanged()
    } catch (e2) { alert(e2.message) } finally { setBusy(false) }
  }


  return (
    <>
      <div className="bg-white rounded-2xl border border-neutral-100 overflow-hidden">
        <div className="px-5 py-3 border-b bg-neutral-50 flex items-center justify-between"><div><p className="text-xs font-bold text-secondary-700">Quotation Comparison</p><p className="text-[10px] text-neutral-400">Minimum 3 different approved suppliers unless an exception is justified</p></div><button onClick={()=>setQuoteForm({supplier_id:'',reference:'',requested_date:new Date().toISOString().slice(0,10),received_date:new Date().toISOString().slice(0,10),expiry_date:'',incoterm:'',lead_time_days:'',available_quantity:'',minimum_order_quantity:'',price_before_vat:'',vat:'',technical_compliant:true,ehs_compliant:true,selected:quotations.length===0,notes:'',supporting_documents:''})} className="flex items-center gap-1 px-3 py-1.5 bg-primary text-white rounded-lg text-xs font-bold"><Plus className="w-3.5 h-3.5"/>Add Quote</button></div>
        <div className="overflow-x-auto"><table className="w-full text-xs min-w-[900px]"><thead className="bg-neutral-50"><tr>{['Supplier','Reference','Requested','Received','Response','Expiry','Incoterm','Lead Time','Before VAT','VAT','Technical','EHS','Selected'].map(h=><th key={h} className="px-3 py-2 text-left text-[10px] text-neutral-400 uppercase">{h}</th>)}</tr></thead><tbody className="divide-y">{quotations.map(q=>{const responseDays=q.requested_date&&q.received_date?Math.ceil((new Date(q.received_date)-new Date(q.requested_date))/86400000):null;return <tr key={q.id}><td className="px-3 py-2 font-bold">{q.supplier?.company_name}</td><td className="px-3 py-2">{q.reference||'—'}</td><td className="px-3 py-2">{fmtShort(q.requested_date)}</td><td className="px-3 py-2">{fmtShort(q.received_date)}</td><td className={`px-3 py-2 font-bold ${responseDays>7?'text-red-600':'text-green-600'}`}>{responseDays==null?'—':`${responseDays} days`}</td><td className="px-3 py-2">{fmtShort(q.expiry_date)}</td><td className="px-3 py-2">{q.incoterm||'—'}</td><td className="px-3 py-2">{q.lead_time_days??'—'} days</td><td className="px-3 py-2">EGP {Number(q.price_before_vat||0).toLocaleString('en-EG')}</td><td className="px-3 py-2">EGP {Number(q.vat||0).toLocaleString('en-EG')}</td><td className="px-3 py-2">{q.technical_compliant?'Yes':'No'}</td><td className="px-3 py-2">{q.ehs_compliant?'Yes':'No'}</td><td className="px-3 py-2">{q.selected?'✓':'—'}</td></tr>})}</tbody></table></div>
      </div>
      {quoteForm && <div className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4"><form onSubmit={saveQuote} className="bg-white rounded-2xl p-6 w-full max-w-2xl max-h-[92vh] overflow-y-auto space-y-4"><div className="flex justify-between"><div><h2 className="font-extrabold">Add Supplier Quotation</h2><p className="text-xs text-neutral-400">Quotation data required by SOP clause 6.2.2</p></div><button type="button" onClick={()=>setQuoteForm(null)}><X/></button></div><div className="grid sm:grid-cols-2 gap-3"><select required value={quoteForm.supplier_id} onChange={e=>setQuoteForm({...quoteForm,supplier_id:e.target.value})} className="border rounded-lg px-3 py-2 text-sm"><option value="">Approved Supplier</option>{suppliers.map(s=><option value={s.id} key={s.id} disabled={s.status!=='approved'}>{s.company_name}{s.status === 'approved' ? '' : ` — ${s.status === 'pending' ? 'assessment incomplete' : s.status.replace('_', '-')}`}</option>)}</select>{[['reference','Quotation reference'],['requested_date','Requested date'],['received_date','Received date'],['expiry_date','Expiry date'],['incoterm','Incoterm'],['lead_time_days','Lead time days'],['available_quantity','Available quantity'],['minimum_order_quantity','Minimum order quantity'],['price_before_vat','Price before VAT'],['vat','VAT amount']].map(([k,p])=><input key={k} required={k==='price_before_vat'} type={k.includes('date')?'date':['lead_time_days','available_quantity','minimum_order_quantity','price_before_vat','vat'].includes(k)?'number':'text'} step="any" value={quoteForm[k]} placeholder={p} onChange={e=>setQuoteForm({...quoteForm,[k]:e.target.value})} className="border rounded-lg px-3 py-2 text-sm"/>)}</div><div className="flex flex-wrap gap-4 text-xs"><label><input type="checkbox" checked={quoteForm.technical_compliant} onChange={e=>setQuoteForm({...quoteForm,technical_compliant:e.target.checked})}/> Technical compliant</label><label><input type="checkbox" checked={quoteForm.ehs_compliant} onChange={e=>setQuoteForm({...quoteForm,ehs_compliant:e.target.checked})}/> EHS compliant</label><label><input type="checkbox" checked={quoteForm.selected} onChange={e=>setQuoteForm({...quoteForm,selected:e.target.checked})}/> Selected quote</label></div><textarea value={quoteForm.supporting_documents} onChange={e=>setQuoteForm({...quoteForm,supporting_documents:e.target.value})} placeholder="Datasheets, QC sheets, validation tests, MSDS, manufacturing / shelf-life and packing references" className="w-full border rounded-lg p-3 text-sm"/><textarea value={quoteForm.notes} onChange={e=>setQuoteForm({...quoteForm,notes:e.target.value})} placeholder="Additional notes" className="w-full border rounded-lg p-3 text-sm"/><button disabled={busy} className="w-full py-3 bg-primary text-white rounded-xl font-bold">Save Quotation</button></form></div>}
    </>
  )
}
