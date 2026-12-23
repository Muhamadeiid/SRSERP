import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { searchInventoryItems } from '../../services/inventoryItemService'

/**
 * Item name box with suggestions from the items list. Picking a suggestion
 * hands back the catalogue entry (so the code and unit fill in); typing a
 * name that is not in the list is fine too — it simply has no code.
 */
export default function ItemNamePicker({ value, disabled, autoFocus, className, placeholder, onType, onPick, searchBy = 'name' }) {
  const [results, setResults] = useState([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(-1)
  const [typed, setTyped] = useState(false)
  const [box, setBox] = useState(null)
  const timer = useRef()
  const input = useRef()

  // The list floats over the page (position: fixed) so a table or a modal
  // that clips its overflow cannot hide it; it follows the box on scroll.
  useEffect(() => {
    if (!open) return undefined
    const place = () => {
      const rect = input.current?.getBoundingClientRect()
      if (rect) setBox({ top: rect.bottom + 4, left: rect.left, width: Math.max(rect.width, 420) })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [open, results])

  useEffect(() => {
    clearTimeout(timer.current)
    const term = (value || '').trim()
    if (!typed || term.length < 1) { setResults([]); setLoading(false); return undefined }
    setLoading(true)
    timer.current = setTimeout(() => {
      searchInventoryItems(term, searchBy)
        .then(data => { setResults(data); setOpen(true); setActive(-1) })
        .catch(() => setResults([]))
        .finally(() => setLoading(false))
    }, 250)
    return () => clearTimeout(timer.current)
  }, [value, typed, searchBy])

  const pick = item => {
    onPick(item)
    setTyped(false)
    setOpen(false)
    setResults([])
  }

  const onKeyDown = event => {
    if (!open || !results.length) return
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(i => Math.min(i + 1, results.length - 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(i => Math.max(i - 1, 0)) }
    else if (event.key === 'Enter' && active >= 0) { event.preventDefault(); pick(results[active]) }
    else if (event.key === 'Escape') setOpen(false)
  }

  return <div className="relative">
    <input
      ref={input}
      autoFocus={autoFocus}
      disabled={disabled}
      className={className}
      maxLength={searchBy === 'code' ? 100 : 500}
      placeholder={placeholder}
      value={value}
      autoComplete="off"
      onChange={event => { setTyped(true); onType(event.target.value) }}
      onKeyDown={onKeyDown}
      onFocus={() => results.length && setOpen(true)}
      onBlur={() => setTimeout(() => setOpen(false), 150)}
    />
    {loading && <Loader2 className="pointer-events-none absolute right-2 top-2 h-3.5 w-3.5 animate-spin text-neutral-400" />}
    {open && box && results.length > 0 && <div
      style={{ position: 'fixed', top: box.top, left: box.left, width: box.width }}
      className="z-[200] max-h-72 max-w-[90vw] overflow-y-auto rounded-md border border-neutral-200 bg-white shadow-xl"
    >
      {results.map((item, index) => <button
        type="button"
        key={item.id}
        onMouseDown={event => event.preventDefault()}
        onClick={() => pick(item)}
        className={`flex w-full items-start gap-3 border-b border-neutral-100 px-3 py-2 text-left last:border-0 ${index === active ? 'bg-primary/5' : 'hover:bg-neutral-50'}`}
      >
        <span className="mt-0.5 shrink-0 rounded bg-secondary/10 px-1.5 py-0.5 font-mono text-[11px] font-bold text-secondary">{item.item_code}</span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-sm text-secondary">{item.description}</strong>
          <small className="text-xs text-neutral-500">
            {item.category}{item.unit ? ` · ${item.unit}` : ''}{item.hrc_part_no ? ` · HRC ${item.hrc_part_no}` : ''}{item.supplier_part_no ? ` · Supplier ${item.supplier_part_no}` : ''}
          </small>
        </span>
      </button>)}
      {searchBy !== 'code' && <p className="bg-neutral-50 px-3 py-1.5 text-[11px] text-neutral-400">Not in the list? Keep typing — it will be saved without a code.</p>}
    </div>}
  </div>
}
