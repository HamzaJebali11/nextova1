import { useState } from 'react'
import { motion } from 'framer-motion'
import { CircleCheck, Info } from 'lucide-react'
import { EASE, M, useReducedMotion } from '../lib/motion'
import { KIND, TARGET_BLUE, TONE, TX, qar } from '../lib/yearGoalUi'

// the pieces shared by the Dashboard card and the /admin/goal page (one look, one set of words)

// progress bar: the filled part = profit so far / goal; the thin black mark = where you should be by now
// (target x completed months). light: on the blue gradient card.
export function GoalProgress({ totals, lang, light = false }) {
  const reduce = useReducedMotion()
  const [play] = useState(() => !reduce)
  const t = TX[lang]
  return (
    <div data-goal-progress>
      <div className={`relative h-3 overflow-hidden rounded-full ${light ? 'bg-white/25' : 'bg-a-grey-soft'}`}
        role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(totals.progress * 100)}>
        <motion.div className="absolute inset-y-0 start-0 rounded-full" style={{ width: `${totals.progress * 100}%`, background: light ? '#FFFFFF' /* on the blue hero card */ : TARGET_BLUE, transformOrigin: lang === 'ar' ? '100% 50%' : '0% 50%' }}
          initial={play ? { scaleX: 0 } : false} animate={{ scaleX: 1 }} transition={{ duration: M.goalWipe / 1000, ease: EASE, delay: M.goalWipeDelay / 1000 }} data-goal-fill />
      </div>
      {totals.done > 0 && (
        <div className="relative h-0" aria-hidden="true">
          <span className={`absolute -top-[15px] h-[18px] w-[2px] rounded-full ${light ? 'bg-a-navy' : 'bg-a-ink-2'}`} style={{ insetInlineStart: `calc(${totals.marker * 100}% - 1px)` }} data-goal-marker />
        </div>
      )}
      {totals.done > 0 && <p className={`mt-1.5 text-[11px] ${light ? 'text-white/85' : 'text-a-muted-2'}`} data-goal-marker-caption>{t.marker(qar(totals.pace, lang))}</p>}
    </div>
  )
}

function Stat({ label, value, tone, data, light }) {
  const color = light ? 'text-white' : tone === 'good' ? 'text-a-above-text' : tone === 'bad' ? 'text-a-below-text' : 'text-a-ink-2'
  return (
    <div className={`min-w-0 rounded-2xl px-3 py-2.5 ${light ? 'bg-white/12' : tone === 'good' ? 'bg-a-above-soft' : tone === 'bad' ? 'bg-a-below-soft' : 'bg-a-inset'}`} data-goal-stat={data}>
      <div className={`text-[11px] leading-tight ${light ? 'text-white/80' : 'text-a-muted-2'}`}>{label}</div>
      <div className={`mt-0.5 truncate text-sm font-bold tabular-nums ${color}`} dir="ltr" style={{ textAlign: 'start' }}>{value}</div>
    </div>
  )
}

// card: target | ahead / behind | average | needed (or "Goal reached"); page: target | average | needed | forecast
export function GoalStats({ totals, lang, page = false, light = false }) {
  const t = TX[lang]
  const money = (v) => (v === null || v === undefined ? t.dash : qar(v, lang))
  const needed = totals.reached
    ? <Stat key="n" label={t.needed} value={t.reached} tone="good" data="reached" light={light} />
    : <Stat key="n" label={t.needed} value={money(totals.needed)} data="needed" light={light} />
  const list = page
    ? [<Stat key="t" label={t.target} value={qar(totals.targetRounded, lang)} data="target" light={light} />,
      <Stat key="a" label={t.avg} value={money(totals.average)} data="average" light={light} />, needed,
      <Stat key="f" label={t.forecast} value={money(totals.forecast)} data="forecast" light={light} />]
    : [<Stat key="t" label={t.target} value={qar(totals.targetRounded, lang)} data="target" />,
      totals.done
        ? <Stat key="p" label={totals.ahead >= 0 ? t.ahead : t.behind} value={`${totals.ahead >= 0 ? '+' : ''}${qar(totals.ahead, lang)}`} tone={totals.ahead >= 0 ? 'good' : 'bad'} data={totals.ahead >= 0 ? 'ahead' : 'behind'} />
        : <Stat key="p" label={t.ahead} value={t.dash} data="ahead" />,
      <Stat key="a" label={t.avg} value={money(totals.average)} data="average" />, needed]
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{list}</div>
}

// the one message line (text from the server, in both languages)
export function GoalMessage({ message, lang }) {
  if (!message) return null
  const c = TONE[message.tone] || TONE.neutral
  return (
    <p className="flex items-start gap-2 rounded-2xl px-3 py-2.5 text-sm leading-snug" style={{ background: c.bg, color: c.text }} data-goal-message={message.tone}>
      <CircleCheck size={17} className="mt-0.5 shrink-0" style={{ color: c.icon }} aria-hidden="true" />
      <span>{message[lang] || message.en}</span>
    </p>
  )
}

export function GoalLegend({ lang }) {
  const t = TX[lang].legend
  const dot = (k) => <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: KIND[k].fill }} aria-hidden="true" />
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-a-muted-2" data-goal-legend>
      {['above', 'on', 'below', 'prog'].map((k) => <li key={k} className="inline-flex items-center gap-1.5">{dot(k)}{t[k]}</li>)}
      <li className="inline-flex items-center gap-1.5">
        <svg width="18" height="6" aria-hidden="true"><line x1="1" x2="17" y1="3" y2="3" stroke={TARGET_BLUE} strokeWidth="1.5" strokeDasharray="1.5 4" strokeLinecap="round" /></svg>
        {t.line}
      </li>
    </ul>
  )
}

// "Stock you buy counts in full ..." (a title on the card, where nothing inside the link may be a button; a real
// button with the text on the detail page)
export function StockTip({ lang, button = false }) {
  const text = TX[lang].stockTip
  const [open, setOpen] = useState(false)
  if (!button) {
    return (
      <span className="inline-flex text-a-none-text" title={text} data-stock-tip>
        <Info size={14} aria-hidden="true" /><span className="sr-only">{text}</span>
      </span>
    )
  }
  return (
    <span className="relative inline-flex">
      <button type="button" className="grid h-11 w-11 place-items-center rounded-full text-a-none-text hover:bg-a-inset focus-visible:outline-2 focus-visible:outline-a-blue"
        aria-label={text} aria-expanded={open} title={text} onClick={() => setOpen((v) => !v)} onBlur={() => setOpen(false)} data-stock-tip>
        <Info size={16} aria-hidden="true" />
      </button>
      {open && <span role="tooltip" className="absolute end-0 top-11 z-[var(--z-dropdown)] w-64 rounded-xl border border-a-line bg-a-card p-2.5 text-xs text-a-muted-2 shadow-[0_10px_28px_rgba(30,64,175,0.10)]">{text}</span>}
    </span>
  )
}
