// CONFIRMATION TOASTS (order saved, ad spend saved, product saved, goal reached): toast('Order saved') from anywhere
// in the admin; <Toasts /> in AdminLayout shows them (slide in from the side, 3 s, fade out). tone: 'ok' (blue
// tick) or 'good' (mint: good news only, e.g. goal reached). Nothing is stored; a toast with the same text shown in
// the last 1.5 s is not shown twice.
const listeners = new Set()
let last = { text: '', at: 0 }
let n = 0
export function toast(text, { tone = 'ok' } = {}) {
  const now = Date.now()
  if (!text || (text === last.text && now - last.at < 1500)) return
  last = { text, at: now }
  const t = { id: ++n, text: String(text), tone }
  listeners.forEach((f) => f(t))
}
export function onToast(f) {
  listeners.add(f)
  return () => listeners.delete(f)
}
