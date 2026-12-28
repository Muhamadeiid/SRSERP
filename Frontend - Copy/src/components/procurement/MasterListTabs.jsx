import { NavLink } from 'react-router-dom'
import { useSelector } from 'react-redux'
import { ClipboardCheck, FileSpreadsheet, ShoppingCart, Table2 } from 'lucide-react'

// Switches between the PRF, PO and IGI master lists and the F09 control sheet.
const LISTS = [
  { to: '/procurement/master',     label: 'PRF', icon: FileSpreadsheet, end: true },
  { to: '/procurement/master/po',  label: 'PO',  icon: ShoppingCart },
  { to: '/procurement/master/igi', label: 'IGI', icon: ClipboardCheck },
  { to: '/procurement/master/control', label: 'Control Sheet', icon: Table2 },
]

export default function MasterListTabs() {
  const { user } = useSelector(s => s.auth)
  // The Material Controller only opens the PO list (Logistics approval).
  if (user?.role === 'material_controller') return null
  return (
    <nav aria-label="Master lists" className="inline-flex items-center gap-1 rounded-xl border border-neutral-200 bg-white p-1 shadow-sm">
      {LISTS.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end}
          className={({ isActive }) => `flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
            isActive ? 'bg-primary text-white shadow-sm' : 'text-neutral-500 hover:bg-neutral-50 hover:text-secondary-700'
          }`}>
          <Icon className="h-3.5 w-3.5" />{label}
        </NavLink>
      ))}
    </nav>
  )
}
