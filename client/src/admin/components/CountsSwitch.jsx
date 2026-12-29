// Round 19: "Real purchase (money spent)" / "Test only (no money spent)", the same two-option switch wherever a purchase or
// an ad spend entry is recorded (product form, Product costs, Ads & costs). value: true = real (counts in cost).
// A test-only record is listed (grey "Test only") but never summed as cost; its units never count as units purchased.
const TXT = {
  en: {
    purchase: ['Real purchase (I paid for this stock)', 'Test only (no money spent)'],
    ads: ['Real ad spend', 'Test only'],
    help: {
      purchase: 'Test only: kept on record, but not counted in base cost, units purchased or profit.',
      ads: 'Test only: kept on record, but not counted in ad spend or profit.',
    },
    tag: 'Test only',
  },
  ar: {
    purchase: ['شراء حقيقي (دفعت ثمن هذا المخزون)', 'تجريبي فقط (لم يُنفق مال)'],
    ads: ['إنفاق إعلاني حقيقي', 'تجريبي فقط'],
    help: {
      purchase: 'تجريبي فقط: يبقى مسجلاً، لكنه لا يُحسب في التكلفة الأساسية ولا في الوحدات المشتراة ولا في الربح.',
      ads: 'تجريبي فقط: يبقى مسجلاً، لكنه لا يُحسب في الإنفاق الإعلاني ولا في الربح.',
    },
    tag: 'تجريبي فقط',
  },
}

export function CountsSwitch({ value, onChange, kind = 'purchase', lang = 'en', name, help = true, disabled = false }) {
  const t = TXT[lang] || TXT.en
  const [real, test] = t[kind]
  const opt = (v, label) => (
    <label className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-lg px-3 py-2 text-center text-sm font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#2563EB] ${value === v ? (v ? 'bg-[#2563EB] text-white' : 'bg-[#6B7280] text-white') : 'text-[#374151] hover:bg-white'} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}>
      <input type="radio" className="sr-only" name={name} checked={value === v} disabled={disabled} onChange={() => onChange(v)} data-counts={v ? 'real' : 'test'} />
      {label}
    </label>
  )
  return (
    <div data-counts-switch={kind}>
      <div role="radiogroup" aria-label={`${real} / ${test}`} className="flex gap-1 rounded-xl border border-[#E7EAF3] bg-[#F1F4FA] p-1">
        {opt(true, real)}
        {opt(false, test)}
      </div>
      {help && <p className="mt-1 text-xs text-gray-500">{t.help[kind]}</p>}
    </div>
  )
}

// the grey tag on a test-only row
export function TestTag({ lang = 'en' }) {
  return <span className="ms-1 inline-block rounded-full bg-[#E5E7EB] px-2 py-px text-[11px] font-semibold text-[#4B5563]" data-test-tag>{(TXT[lang] || TXT.en).tag}</span>
}

// the per-row switch "Counts in cost" (Product costs tables): on = real, off = test only. 44px tap area.
export function CountsToggle({ on, onChange, busy = false, lang = 'en', label }) {
  const text = label || (lang === 'ar' ? 'يُحسب في التكلفة' : 'Counts in cost')
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={text} title={text} disabled={busy} onClick={() => onChange(!on)}
      className="inline-flex min-h-11 items-center gap-2 rounded-xl px-1 text-xs font-medium text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] disabled:opacity-60" data-counts-toggle={on ? 'on' : 'off'}>
      <span className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${on ? 'bg-[#2563EB]' : 'bg-[#D1D5DB]'}`} aria-hidden="true">
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[inset-inline-start] ${on ? 'start-[1.125rem]' : 'start-0.5'}`} />
      </span>
      <span className="hidden sm:inline">{text}</span>
    </button>
  )
}
