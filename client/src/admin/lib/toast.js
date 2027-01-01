// CONFIRMATION TOASTS (order saved, ad spend saved, product saved, goal reached): toast('Order saved') from anywhere
// in the admin; <Toasts /> in AdminLayout shows them (slide in from the side, 3 s, fade out). tone: 'ok' (blue
// tick) or 'good' (mint: good news only, e.g. goal reached). Nothing is stored; a toast with the same text shown in
// the last 1.5 s is not shown twice.
const listeners = new Set()
let last = { text: '', at: 0 }
let n = 0
// Round 21: action { label, onClick } adds a button (Undo); stay: how long it stays (ms), e.g. 10000 for an Undo
export function toast(text, { tone = 'ok', action = null, stay = 0 } = {}) {
  const now = Date.now()
  if (!text || (!action && text === last.text && now - last.at < 1500)) return
  last = { text, at: now }
  const t = { id: ++n, text: String(text), tone, action, stay }
  listeners.forEach((f) => f(t))
}
export function onToast(f) {
  listeners.add(f)
  return () => listeners.delete(f)
}
