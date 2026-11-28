import { useEffect, useMemo, useState } from 'react'
import { CartCtx } from './cartContext'
import { MAX_LINE, repriceCart } from '../lib/pricing'
import { lineAddonsTotal, mergeChoices } from '../lib/addons'

const KEY = 'nx_cart'

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || []
  } catch {
    return []
  }
}

// adds lines (each with its own qty); the same product + variant becomes one line
function merge(prev, lines) {
  let next = [...prev]
  for (const line of lines) {
    const key = `${line.productId}|${line.variantName || ''}`
    const found = next.find((i) => i.key === key)
    if (found) {
      next = next.map((i) => {
        if (i.key !== key) return i
        const merged = { ...i, ...line, key, qty: Math.min(MAX_LINE, i.qty + line.qty) }
        // paid add-ons (with / without): the latest choice wins, the same add-on adds up
        // (lines without add-ons stay exactly as before)
        if (i.addons || line.addons || i.declined || line.declined) {
          const c = mergeChoices(i, line)
          delete merged.addons
          delete merged.declined
          if (c.addons) merged.addons = c.addons
          if (c.declined) merged.declined = c.declined
        }
        return merged
      })
    } else {
      next.push({ ...line, key, qty: Math.min(MAX_LINE, line.qty) })
    }
  }
  return repriceCart(next)
}

// Prices here are for display only: the server recalculates everything when an order is placed.
export function CartProvider({ children }) {
  const [items, setItems] = useState(() => repriceCart(read()))
  const [open, setOpen] = useState(false)

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(items))
  }, [items])

  const value = useMemo(() => ({
    items,
    open,
    setOpen,
    count: items.reduce((n, i) => n + i.qty, 0),
    // products + their paid add-ons (add-ons count toward free delivery like any paid item)
    subtotal: Math.round(items.reduce((s, i) => s + i.price * i.qty + lineAddonsTotal(i), 0) * 100) / 100,
    add: (item, qty = 1) => setItems((prev) => merge(prev, [{ ...item, qty }])),
    addMany: (lines) => setItems((prev) => merge(prev, lines)),
    setQty: (key, qty) =>
      setItems((prev) =>
        repriceCart(prev.map((i) => (i.key === key ? { ...i, qty: Math.max(1, Math.min(MAX_LINE, qty)) } : i)))
      ),
    remove: (key) => setItems((prev) => repriceCart(prev.filter((i) => i.key !== key))), // its add-ons go with it
    // removing an add-on the customer had to choose turns it into "Without <add-on>" (the choice stays made)
    removeAddon: (key, id) => setItems((prev) => prev.map((i) => {
      if (i.key !== key || !i.addons) return i
      const gone = i.addons.find((a) => a.id === id)
      const rest = i.addons.filter((a) => a.id !== id)
      const { addons, ...line } = i
      void addons
      const next = rest.length ? { ...line, addons: rest } : line
      if (gone?.must) next.declined = [...(i.declined || []), { id, name: gone.name }]
      return next
    })),
    clear: () => setItems([]),
  }), [items, open])

  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>
}