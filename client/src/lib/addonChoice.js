// How the add-on choice of an order line is written on the admin screens and printouts.
// Older orders and lines without add-ons give no lines at all.
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

// a line of a bundle-only product (newer orders): '3 locks + 1 lock × 2 = 8 pieces', from the bundle SAVED with the order
// (never from today's product). Plain text: React and the printouts escape it.
export function bundleText(it, lang = 'en') {
  const b = it?.bundle
  if (!b) return ''
  const name = String((lang === 'ar' && (b.desc?.ar || b.label?.ar)) || b.desc?.en || b.label?.en || b.desc?.ar || `${b.qty}-bundle`).slice(0, 120)
  const n = Number(it.qty) || 0
  return `${name} × ${b.count} = ${n} ${lang === 'ar' ? 'قطعة' : n === 1 ? 'piece' : 'pieces'}`
}

// "With Electric pump + QAR 30" / "Without Electric pump" (order list, detail, customers); bundle lines first
export const choiceLines = (it) => [
  ...(it?.bundle ? [`Bundle: ${bundleText(it)}`] : []),
  ...(it?.addons || []).map((a) => `With ${a.qty > 1 ? `${a.qty} × ` : ''}${a.name} + QAR ${r2(a.price * a.qty)}`),
  ...(it?.declined || []).map((d) => `Without ${d.name}`),
]

// for packing (delivery sheet, slips, labels): "ELECTRIC PUMP: YES" / "ELECTRIC PUMP: NO", shown in bold
export const packLines = (it) => [
  ...(it?.bundle ? [`BUNDLE: ${bundleText(it)}`] : []),
  ...(it?.addons || []).map((a) => `${String(a.name).toUpperCase()}: YES${a.qty > 1 ? ` × ${a.qty}` : ''}`),
  ...(it?.declined || []).map((d) => `${String(d.name).toUpperCase()}: NO`),
]
