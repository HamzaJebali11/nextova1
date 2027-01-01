import { useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { money } from '../../lib/constants'
import { pctChange } from '../chartStyle'
import CountUp from './CountUp'
import NearScreen from './NearScreen'

// change versus the comparison period: arrow + % (mint = better, red = worse, grey = equal; goodWhenUp=false for
// costs, failures and refusals). With `format`: also the previous value and the difference. A previous value of 0
// (or none) shows "n/a", never infinity or a fake 100%.
export function Delta({ now, before, prevLabel, goodWhenUp = true, format }) {
  if (before === undefined) return null // compare is off
  const d = pctChange(now, before)
  const diff = Math.round(((Number(now) || 0) - (Number(before) || 0)) * 100) / 100
  const same = diff === 0
  const up = diff > 0
  const Icon = same ? Minus : up ? ArrowUpRight : ArrowDownRight
  const bad = !same && (up !== goodWhenUp)
  const tone = same ? 'text-gray-600' : bad ? 'text-red-700' : 'text-a-mint-text'
  const verdict = same ? 'no change' : bad ? 'worse' : 'better'
  return (
    <div className={`mt-1 flex flex-wrap items-center gap-x-1 text-xs font-semibold ${tone}`} data-delta={verdict}>
      <Icon size={14} aria-hidden="true" />
      <span>{d === null ? 'n/a' : `${d > 0 ? '+' : ''}${d}%`}</span>
      {format && before !== null && <span>({diff > 0 ? '+' : diff < 0 ? '−' : ''}{format(Math.abs(diff))})</span>}
      <span className="sr-only">{verdict}</span>
      <span className="font-normal text-gray-500">vs {format && before !== null ? `${format(before)} ` : ''}{prevLabel ? `in ${prevLabel}` : ''}</span>
    </div>
  )
}

// a tiny trend line (no axes), with a text alternative
export function Sparkline({ values = [], color = 'var(--a-chart-blue)', label = 'trend' }) {
  if (values.length < 2) return null
  const min = Math.min(...values), max = Math.max(...values)
  const span = max - min || 1
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - min) / span) * 26}`).join(' ')
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-2 h-7 w-full" role="img" aria-label={`${label}: from ${values[0]} to ${values[values.length - 1]}`}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

// KPI card: value counts up once, sparkline, change versus the previous period. hero: the ONE key number of the page
// (blue gradient card, white text and sparkline)
// note: a short line under the title that is also its tooltip (e.g. "Includes the full cost of stock bought in this period")
// tip: the title's tooltip (else the note); extra: shown under the change (Round 19: the Profit card's line and Details)
export function Kpi({ title, value, format = money, now, before, prevLabel, negative, spark, sparkColor, goodWhenUp = true, hero = false, note = '', tip = '', extra = null }) {
  return (
    <div className={`nx-card${hero ? ' nx-card-hero' : ''}`} data-kpi data-hero={hero || undefined}>
      <div className="text-xs font-medium text-gray-500" title={tip || note || undefined} data-kpi-title>{title}</div>
      {note && <div className="text-[11px] leading-snug text-gray-500" data-kpi-note>{note}</div>}
      <div className={`mt-1 text-2xl font-extrabold ${negative ? 'text-red-700' : ''}`}><CountUp value={value} format={format} /></div>
      <Delta now={now} before={before} prevLabel={prevLabel} goodWhenUp={goodWhenUp} format={format} />
      {extra}
      {spark && <Sparkline values={spark} color={hero ? '#FFFFFF' /* white on the blue hero card, both themes */ : sparkColor} label={title} />}
    </div>
  )
}

// legend: each series is a button that hides / shows it (aria-pressed)
// items: [key, name, color, kind] with kind 'line' | 'dashed' | 'bar' (default) | 'outline'
export function Legend({ items, hidden = new Set(), onToggle }) {
  return (
    <ul className="flex flex-wrap gap-x-2 gap-y-1 text-xs font-medium text-gray-800">
      {items.map(([key, name, color, kind = 'bar']) => {
        const off = hidden.has(key)
        const mark = kind === 'line' || kind === 'dashed'
          ? <svg width="22" height="10" aria-hidden="true"><line x1="1" x2="21" y1="5" y2="5" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={kind === 'dashed' ? '5 3' : undefined} /></svg>
          : <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ background: kind === 'outline' ? 'var(--a-card)' : color, boxShadow: `inset 0 0 0 1px ${kind === 'outline' ? color : 'rgba(0,0,0,0.08)'}` }} />
        return (
          <li key={key}>
            {onToggle ? (
              <button type="button" aria-pressed={!off} onClick={() => onToggle(key)} title={off ? `Show ${name}` : `Hide ${name}`}
                className={`flex min-h-8 items-center gap-1.5 rounded-full px-2 hover:bg-gray-100 ${off ? 'opacity-40 line-through' : ''}`}>{mark}{name}</button>
            ) : <span className="flex items-center gap-1.5 px-2">{mark}{name}</span>}
          </li>
        )
      })}
    </ul>
  )
}

// tooltip: exact values and the date
export function ChartTip({ active, payload, label: title, format = money, titleFormat = (t) => t }) {
  if (!active || !payload?.length) return null
  return (
    <div className="nx-pop px-3 py-2 text-xs">
      <div className="mb-1 font-semibold">{titleFormat(title)}</div>
      {payload.filter((p) => p.type !== 'none').map((p) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-gray-600">
            <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ background: p.color || p.payload?.fill, boxShadow: p.color === 'var(--a-card)' ? 'inset 0 0 0 1px var(--a-chart-blue)' : undefined }} />
            {p.name}
          </span>
          <b>{(p.payload?.fmt?.[p.dataKey] || format)(p.value)}</b>
        </div>
      ))}
    </div>
  )
}

// a chart card with a "Table" view (the text alternative) and a clickable legend.
// children: the chart, or a function (hidden series set) => the chart
export function ChartCard({ title, hint, legend, columns, rows, children, height = 'h-64 md:h-72', empty, action }) {
  const [table, setTable] = useState(false)
  const [hidden, setHidden] = useState(() => new Set())
  const toggle = (k) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n })
  return (
    <section className="nx-card min-w-0" data-chart-card>
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold">{title}</h2>
          {hint && <p className="text-xs text-gray-500">{hint}</p>}
        </div>
        <div className="flex items-center gap-2">
          {action}
          {columns && (
            <div className="flex rounded-full border border-a-line p-0.5 text-xs" role="group" aria-label="View">
              {[['Chart', false], ['Table', true]].map(([txt, v]) => (
                <button key={txt} type="button" onClick={() => setTable(v)} aria-pressed={table === v}
                  className={`min-h-8 rounded-full px-3 py-1 ${table === v ? 'bg-a-action text-white' : 'text-gray-600 hover:bg-a-inset'}`}>{txt}</button>
              ))}
            </div>
          )}
        </div>
      </div>
      {legend && !table && <div className="mb-2"><Legend items={legend} hidden={hidden} onToggle={toggle} /></div>}
      {empty ? (
        <p className="py-8 text-center text-sm text-gray-500">{empty}</p>
      ) : table ? (
        <div className="max-h-80 overflow-auto">
          <table className="w-full min-w-[24rem] text-sm">
            <thead className="sticky top-0 bg-a-card">
              <tr className="border-b text-xs text-gray-500">
                {columns.map(([key, name], i) => <th key={key} className={`py-2 ${i === 0 ? 'text-start' : 'text-end'}`}>{name}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, j) => (
                <tr key={j} className="border-b last:border-0">
                  {columns.map(([key, , fmt], i) => (
                    <td key={key} className={`py-1.5 ${i === 0 ? 'text-start font-medium' : 'text-end'}`}>{fmt ? fmt(r[key]) : r[key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        // the chart is built when it comes near the screen (same height before: no jump)
        <NearScreen className={height}>{typeof children === 'function' ? children(hidden) : children}</NearScreen>
      )}
    </section>
  )
}

// loading placeholder with the size of a chart card
export function ChartSkeleton({ height = 'h-64 md:h-72' }) {
  return (
    <div className="nx-card" aria-label="Loading chart">
      <div className="nx-a-skel mb-4 h-4 w-40 rounded" />
      <div className={`nx-a-skel rounded-xl ${height}`} />
    </div>
  )
}
