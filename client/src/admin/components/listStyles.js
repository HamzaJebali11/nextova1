// shared admin button styles (box style B2): primary = solid blue with a small shadow (.nx-btn-primary in index.css),
// secondary (ghost) = white with a border. `dark` and `save` are primary buttons too (kept as names for older code).
const base = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm disabled:opacity-50'
export const btn = {
  primary: `${base} nx-btn-primary font-semibold`,
  ghost: `${base} border border-[#E7EAF3] bg-white hover:bg-[#F8FAFF]`,
  dark: `${base} nx-btn-primary font-semibold`,
  danger: `${base} border border-[#E7EAF3] bg-white text-red-600 hover:bg-red-50`,
  whatsapp: 'inline-flex items-center gap-1.5 rounded-lg bg-[#25D366] px-3 py-1.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-40',
  save: 'inline-flex items-center justify-center gap-1.5 rounded-lg nx-btn-primary px-4 py-2 text-sm font-bold disabled:opacity-50',
}
