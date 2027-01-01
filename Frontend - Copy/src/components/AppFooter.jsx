/** Copyright and credit line, shown under every page and on the sign-in page. */
export default function AppFooter({ className = '' }) {
  return (
    <footer className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-neutral-500 print:hidden ${className}`}>
      <span>© {new Date().getFullYear()} Rotem Industrial SRS</span>
      <span>Designed &amp; developed by <strong className="font-semibold text-secondary-700">Mohamed Eid</strong></span>
    </footer>
  )
}
