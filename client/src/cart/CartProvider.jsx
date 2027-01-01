import { useEffect, useMemo, useState } from 'react'
import { CartCtx } from './cartContext'
import { MAX_LINE, repriceCart } from '../lib/pricing'
import { lineAddonsTotal } from '../lib/addons'
import { cartProblem, mergeLines } from './cartLines'
import { useStore } from '../store/storeContext'
import { local } from '../lib/safeStorage.js'

const KEY = 'nx_cart'

function read() {
  try {
    // a damaged saved cart (not a list, or lines without a product) is ignored rather than breaking the shop
    const v = JSON.parse(local.get(KEY))
    return Array.isArray(v) ? v.filter((i) => i && typeof i === 'object' && i.productId && Number(i.qty) > 0) : []
  } catch {
    return []
  }
}

// adds lines and prices the cart again (merging: cart/cartLines.js)
const merge = (prev, lines) => repriceCart(mergeLines(prev, lines))

// a change is refused when it would break the anti-spam quantity rule for a product (the steppers and the product page
// already stop there with a message; this also covers the quick "Add" buttons). Never blocks a cart that was already
// above it (an older cart): the server checks it again at checkout and says what to change.
const keepRule = (prev, next, settings) => {
  const now = cartProblem(next, settings)
  return now && !cartProblem(prev, settings) ? prev : next
}

// Prices here are for display only: the server recalculates everything when an order is placed.
export function CartProvider({ children }) {
  const [items, setItems] = useState(() => repriceCart(read()))
  const [open, setOpen] = useState(false)
  const { settings } = useStore()

  useEffect(() => {
    local.set(KEY, JSON.stringify(items))
  }, [items])

  const value = useMemo(() => ({
    items,
    open,
    setOpen,
    count: items.reduce((n, i) => n + i.qty, 0),
    // products + their paid add-ons (add-ons count toward free delivery like any paid item)
    subtotal: Math.round(items.reduce((s, i) => s + i.price * i.qty + lineAddonsTotal(i), 0) * 100) / 100,
    add: (item, qty = 1) => setItems((prev) => keepRule(prev, merge(prev, [{ ...item, qty }]), settings)),
    addMany: (lines) => setItems((prev) => keepRule(prev, merge(prev, lines), settings)),
    // would these lines break the quantity rule once in the cart? (null = no) The product page asks before adding.
    problemWith: (lines) => cartProblem(mergeLines(items, lines), settings),
    setQty: (key, qty) =>
      setItems((prev) => {
        const n = Math.max(1, Math.min(MAX_LINE, Math.floor(Number(qty)) || 1))
        const next = prev.map((i) => (i.key === key ? { ...i, qty: n } : i))
        // going DOWN is always allowed (it can only fix a cart); going up must keep the rule
        const down = n < (prev.find((i) => i.key === key)?.qty || 0)
        return down ? repriceCart(next) : keepRule(prev, repriceCart(next), settings)
      }),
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
  }), [items, open, settings])

  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>
}