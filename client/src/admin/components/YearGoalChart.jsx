import { useLayoutEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { EASE, M, useReducedMotion } from '../lib/motion'
import { useMedia } from '../../lib/useMedia'
import { KIND, TARGET_BLUE, TX, monthName, monthTick, qar, short } from '../lib/yearGoalUi'

// YEARLY GOAL BAR CHART (style C1): one bar per month = that month's profit, coloured by its status (server: above /
// on / below / in progress), upcoming months a faint empty strip, a dotted blue line at the monthly target.
// Negative months (a purchase month: the whole batch counts the day it is bought) go DOWN from the zero line. Numbers
// above each bar: the difference from the target (finished months) or the amount so far (the month in progress).
// The scale always holds the target, the highest and the lowest month, so nothing overflows. Arabic: January on the
// right. The bars grow once per page open (45 ms apart), then the numbers fade in; a refresh never replays it.

function useWidth(ref) {
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    setW(el.clientWidth)
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return w
}

export default function YearGoalChart({ months, target, height = 170, lang = 'en', year, aside = null }) {
  const box = useRef(null)
  const W = useWidth(box)
  const reduce = useReducedMotion()
  const [play] = useState(() => !reduce) // decided when the chart first appears: later data (polling) never replays it
  const narrow = useMedia('(max-width: 559px)')
  const t = TX[lang]
  const rtl = lang === 'ar'
  const fs = W && W < 400 ? 9.5 : 11
  const top = fs * 2 + 8 // room for a label moved up one line
  const bottom = 22
  const plotH = Math.max(40, height - top - bottom)

  const live = months.filter((m) => m.kind !== 'none').map((m) => m.profit)
  let hi = Math.max(target || 0, 0, ...live)
  let lo = Math.min(0, ...live)
  if (hi === lo) hi = lo + 1
  const span = hi - lo
  hi += span * 0.1
  if (lo < 0) lo -= span * 0.14 // room for the label under a negative bar
  const y = (v) => top + ((hi - v) / (hi - lo)) * plotH
  const y0 = y(0)
  const slot = W / 12
  const bw = Math.max(6, Math.min(30, slot * 0.6))
  const xOf = (i) => (rtl ? 11 - i : i) * slot + (slot - bw) / 2
  const labelDelay = (M.bars + M.stagger * M.staggerMax) / 1000
  // the numbers: above a bar (under a negative one); a number that would touch its neighbour's moves one line further
  // out, so they never overlap, even at 320 px
  const place = {}
  const boxes = []
  months.map((m, i) => ({ m, cx: xOf(i) + bw / 2 })).sort((a, b) => a.cx - b.cx).forEach(({ m, cx }) => {
    if (!m.label || m.kind === 'none') return
    const up = m.profit >= 0
    const h = Math.max(Math.abs(y(m.profit) - y0), 2)
    const by = up ? y0 - h : y0
    let ly = up ? by - 5 : by + h + fs + 2
    const half = (m.label.length * fs * 0.62) / 2 + 1
    for (let k = 0; k < 4; k++) {
      const hit = boxes.find((b) => cx - half < b.r && cx + half > b.l && Math.abs(b.y - ly) < fs + 1)
      if (!hit) break
      ly = up ? hit.y - fs - 1 : hit.y + fs + 1
    }
    boxes.push({ l: cx - half, r: cx + half, y: ly })
    place[m.month] = ly
  })

  return (
    <div data-goal-chart-wrap>
    {/* the target's label sits above the plot (never on top of a bar or a number); the info tip on the other side */}
    <div className="mb-1 flex min-h-6 items-center justify-between gap-2">
      {target > 0 ? (
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-a-info-text" data-target-label>
          <svg width="18" height="6" aria-hidden="true"><line x1="1" x2="17" y1="3" y2="3" stroke={TARGET_BLUE} strokeWidth="1.5" strokeDasharray="1.5 4" strokeLinecap="round" /></svg>
          {t.targetLine(short(target))}
        </span>
      ) : <span />}
      {aside}
    </div>
    <div ref={box} className="relative w-full" style={{ height }} data-goal-chart>
      {W > 0 && (
        <svg width={W} height={height} role="img" aria-label={t.chartLabel(year)} className="block overflow-visible">
          {/* the zero line (the bars grow from it) */}
          <line x1={0} x2={W} y1={y0} y2={y0} stroke={lo < 0 ? 'var(--a-prog)' : 'var(--a-line)'} strokeWidth={1} />
          {months.map((m, i) => {
            const x = xOf(i)
            const name = monthName(lang, m.month)
            if (m.kind === 'none') {
              return (
                <g key={m.month} data-bar="none" data-month={m.month}>
                  <title>{t.barNone(name)}</title>
                  <rect x={x} y={top} width={bw} height={plotH} rx={6} fill={KIND.none.fill} />
                </g>
              )
            }
            const v = m.profit
            const up = v >= 0
            const h = Math.max(Math.abs(y(v) - y0), 2) // a zero month still shows a thin bar
            const by = up ? y0 - h : y0
            const c = KIND[m.kind] || KIND.prog
            const ly = place[m.month] ?? (up ? by - 5 : by + h + fs + 2)
            return (
              <g key={m.month} data-bar={m.kind} data-month={m.month} data-label={m.label}>
                <title>{m.kind === 'prog' ? t.barProg(name, qar(v, lang)) : t.bar(name, qar(v, lang))}</title>
                <motion.rect x={x} y={by} width={bw} height={h} rx={Math.min(6, bw / 3)} fill={c.fill}
                  style={{ transformBox: 'fill-box', transformOrigin: up ? '50% 100%' : '50% 0%' }}
                  initial={play ? { scaleY: 0 } : false} animate={{ scaleY: 1 }}
                  transition={{ duration: M.bars / 1000, ease: EASE, delay: (Math.min(i, M.staggerMax) * M.stagger) / 1000 }} />
                {m.label && (
                  <motion.text x={x + bw / 2} y={ly} textAnchor="middle" fontSize={fs} fontWeight={700} fill={c.text} direction="ltr" stroke="var(--a-card)" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round"
                    style={{ fontVariantNumeric: 'tabular-nums' }} data-bar-label
                    initial={play ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: M.fadeIn / 1000, ease: EASE, delay: labelDelay }}>
                    {m.label}
                  </motion.text>
                )}
              </g>
            )
          })}
          {/* the monthly target: a dotted line across, its small label at the end */}
          {target > 0 && (
            <g data-target-line>
              <line x1={0} x2={W} y1={y(target)} y2={y(target)} stroke={TARGET_BLUE} strokeWidth={1.5} strokeDasharray="1.5 4" strokeLinecap="round" />
            </g>
          )}
          {months.map((m, i) => (
            <text key={`t${m.month}`} x={xOf(i) + bw / 2} y={height - 6} textAnchor="middle" fontSize={narrow ? 10 : 11}
              fontWeight={m.kind === 'prog' ? 700 : 500} fill={m.kind === 'prog' ? 'var(--a-ink-2)' : 'var(--a-muted-2)'} data-month-tick>
              {monthTick(lang, m.month, narrow)}
            </text>
          ))}
        </svg>
      )}
    </div>
    </div>
  )
}
