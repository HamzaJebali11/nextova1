import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Search, ShoppingBag, User, Package, LayoutGrid } from 'lucide-react'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { GROUPS } from '../navGroups'
import { DUR, EASE, SPRING } from '../motion'

// Ctrl+K (Cmd+K on Mac): one input finds orders (number, phone, name), customers, products and admin pages.
// 8 results per type, 250 ms debounce, arrow keys + Enter, Esc closes, focus stays inside while open.
const PAGES = GROUPS.flatMap((g) => g.items.map((it) => ({ to: it.to, label: it.label, group: g.title })))

export default function QuickSearch() {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [res, setRes] = useState({ orders: [], customers: [], products: [] })
  const [busy, setBusy] = useState(false)
  const [sel, setSel] = useState(0)
  const navigate = useNavigate()
  const input = useRef(null)
  const box = useRef(null)
  const back = useRef(null)
  const listId = useId()

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        back.current = document.activeElement
        setOpen((o) => !o)
      }
    }
    const openIt = () => setOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('nx:quick-search', openIt)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('nx:quick-search', openIt) }
  }, [])

  // 250 ms after the last key: ask the server (2 characters or more)
  const term = q.trim()
  useEffect(() => {
    if (!open || term.length < 2) return undefined
    let off = false
    const t = setTimeout(() => {
      setBusy(true)
      api('/quick-search', { method: 'POST', body: { q: term } })
        .then((d) => { if (!off) { setRes(d); setSel(0) } })
        .catch(() => {})
        .finally(() => { if (!off) setBusy(false) })
    }, 250)
    return () => { off = true; clearTimeout(t) }
  }, [term, open])

  const pages = useMemo(() => (term ? PAGES.filter((p) => p.label.toLowerCase().includes(term.toLowerCase())).slice(0, 8) : PAGES.slice(0, 8)), [term])
  const show = term.length >= 2 ? res : { orders: [], customers: [], products: [] }
  const items = [
    ...show.orders.map((o) => ({ key: `o${o.id}`, type: 'Orders', icon: ShoppingBag, title: `${o.number} · ${o.name}`, sub: `${o.phone} · ${money(o.total)} · ${o.status}`, to: `/admin/orders?open=${o.id}` })),
    ...show.customers.map((c) => ({ key: `c${c.phone}`, type: 'Customers', icon: User, title: c.name, sub: `${c.phone} · ${c.orders} order(s)`, to: `/admin/customers?q=${encodeURIComponent(c.phone)}` })),
    ...show.products.map((p) => ({ key: `p${p.id}`, type: 'Products', icon: Package, title: p.name, sub: `${money(p.price)}${p.active ? '' : ' · hidden'}`, to: `/admin/products?q=${encodeURIComponent(p.name)}` })),
    ...pages.map((p) => ({ key: `g${p.to}`, type: 'Admin pages', icon: LayoutGrid, title: p.label, sub: p.group, to: p.to })),
  ]
  const close = () => { setOpen(false); setQ(''); setRes({ orders: [], customers: [], products: [] }); back.current?.focus?.() }
  const go = (it) => { if (!it) return; close(); navigate(it.to) }

  function onKeyDown(e) {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[sel]) }
    else if (e.key === 'Tab') {
      // focus trap: Tab stays in the dialog
      const f = [...box.current.querySelectorAll('input, button')]
      const i = f.indexOf(document.activeElement)
      e.preventDefault()
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus()
    }
  }

  let lastType = ''
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 pt-[12vh]" onKeyDown={onKeyDown}>
          <motion.div className="absolute inset-0 bg-black/40" aria-hidden="true" onClick={close}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.press, ease: EASE }} />
          <motion.div ref={box} role="dialog" aria-modal="true" aria-label="Quick search" data-quick-search
            className="relative w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl"
            initial={{ opacity: 0, y: -12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8, scale: 0.98 }} transition={SPRING}>
            <div className="flex items-center gap-2 border-b px-4">
              <Search size={18} className="text-gray-400" aria-hidden="true" />
              <input ref={input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search orders, phones, customers, products, pages…"
                role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={items[sel] ? `${listId}-${sel}` : undefined}
                className="min-h-14 flex-1 bg-transparent text-sm outline-none" />
              {busy && <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-gray-700" aria-label="Searching" />}
              <kbd className="rounded border px-1.5 text-[11px] text-gray-500">Esc</kbd>
            </div>
            <ul id={listId} role="listbox" className="max-h-[60vh] overflow-y-auto p-2">
              {items.length === 0 && <li className="p-4 text-center text-sm text-gray-500">{term.length < 2 ? 'Type 2 letters or more' : 'Nothing found'}</li>}
              {items.map((it, i) => {
                const head = it.type !== lastType
                lastType = it.type
                const Icon = it.icon
                return (
                  <li key={it.key} role="presentation">
                    {head && <div className="px-2 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wider text-gray-400">{it.type}</div>}
                    <button type="button" role="option" id={`${listId}-${i}`} aria-selected={i === sel} tabIndex={-1}
                      onMouseEnter={() => setSel(i)} onClick={() => go(it)}
                      className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-start ${i === sel ? 'bg-gray-900 text-white' : 'hover:bg-gray-100'}`}>
                      <Icon size={16} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{it.title}</span>
                        <span className={`block truncate text-xs ${i === sel ? 'text-white/70' : 'text-gray-500'}`}>{it.sub}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
