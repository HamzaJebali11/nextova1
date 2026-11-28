// How the add-on choice of an order line is written on the admin screens and printouts.
// Older orders and lines without add-ons give no lines at all.
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

// "With Electric pump + QAR 30" / "Without Electric pump" (order list, detail, customers)
export const choiceLines = (it) => [
  ...(it?.addons || []).map((a) => `With ${a.qty > 1 ? `${a.qty} × ` : ''}${a.name} + QAR ${r2(a.price * a.qty)}`),
  ...(it?.declined || []).map((d) => `Without ${d.name}`),
]

// for packing (delivery sheet, slips, labels): "ELECTRIC PUMP: YES" / "ELECTRIC PUMP: NO", shown in bold
export const packLines = (it) => [
  ...(it?.addons || []).map((a) => `${String(a.name).toUpperCase()}: YES${a.qty > 1 ? ` × ${a.qty}` : ''}`),
  ...(it?.declined || []).map((d) => `${String(d.name).toUpperCase()}: NO`),
]
