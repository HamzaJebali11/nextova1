import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, Target, X } from 'lucide-react'
import { api } from '../../lib/api'
import { useAdminLang } from '../lib/adminLang'
import CountUp from './CountUp'
import YearGoalChart from './YearGoalChart'
import { GoalLegend, GoalMessage, GoalProgress, GoalStats, StockTip } from './YearGoalParts'
import { TX, qar, withLang } from '../lib/yearGoalUi'
import { local } from '../../lib/safeStorage.js'

// DASHBOARD: THE YEARLY PROFIT GOAL (bar chart C1). The whole card is ONE link to /admin/goal (keyboard: Tab + Enter;
// focus ring; hover lift on a mouse only; pressed 0.99). Numbers from GET /goal (server rules: yearGoal.js), refreshed
// every minute without replaying the animations. A fresh goal alert (50 / 80 / 100 %, month target reached) shows a
// small banner above the card until dismissed (the bell and the sound come from the alerts system).
const REFRESH = 60000
const SEEN = 'nx_goal_banner_seen'
const seenList = () => { try { return JSON.parse(local.get(SEEN) || '[]') } catch { return [] } }

export default function YearGoalCard() {
  const lang = useAdminLang()
  const t = TX[lang]
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  const [seen, setSeen] = useState(seenList)

  const load = useCallback(() => api('/goal').then((x) => { setD(x); setErr('') }).catch((e) => setErr(e.message || 'Error')), [])
  useEffect(() => {
    load()
    const id = setInterval(() => { if (document.visibilityState === 'visible') load() }, REFRESH)
    return () => clearInterval(id)
  }, [load, tick])

  if (err && !d) {
    return (
      <section dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} className="nx-card" data-goal-card="error" role="alert">
        <p className="text-sm text-a-below-text">{t.loadError}</p>
        <button type="button" className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-a-line bg-a-card px-4 text-sm font-semibold text-a-blue hover:bg-a-inset" onClick={() => { setErr(''); setTick((n) => n + 1) }} data-goal-retry>{t.retry}</button>
      </section>
    )
  }
  if (!d) {
    return (
      <section dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} className="nx-card space-y-3" aria-busy="true" aria-label={t.loading} data-goal-card="loading">
        <div className="nx-a-skel h-5 w-48 rounded-lg" /><div className="nx-a-skel h-9 w-64 rounded-lg" /><div className="nx-a-skel h-3 rounded-full" /><div className="nx-a-skel h-40 rounded-2xl" />
      </section>
    )
  }
  if (!d.goal) {
    return (
      <section dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} className="nx-card flex flex-col items-start gap-3 sm:flex-row sm:items-center" data-goal-card="empty">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-a-info-soft text-a-blue"><Target size={20} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{t.emptyTitle}</h2>
          <p className="text-sm text-a-muted-2">{t.emptyText}</p>
        </div>
        <Link to={withLang('/admin/settings#goals', lang)} className="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-a-action px-4 text-sm font-semibold text-white hover:bg-a-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-blue" data-goal-set>{t.emptyBtn}</Link>
      </section>
    )
  }

  const T = d.totals
  const fresh = (d.alerts || []).filter((a) => !seen.includes(a.id))
  const dismiss = () => {
    const next = [...new Set([...seen, ...fresh.map((a) => a.id)])].slice(-50)
    try { local.set(SEEN, JSON.stringify(next)) } catch { /* private mode */ }
    setSeen(next)
  }
  const pct = T.pct ?? 0
  return (
    <div dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} className="space-y-2">
      {fresh.length > 0 && (
        <div className="flex items-center gap-2 rounded-2xl bg-a-above-soft px-3 py-1.5 text-sm font-semibold text-a-above-text" role="status" data-goal-banner>
          <Target size={16} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{lang === 'ar' ? fresh[0].ar : fresh[0].text}</span>
          <button type="button" onClick={dismiss} aria-label={t.dismiss} className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-a-card/60"><X size={16} aria-hidden="true" /></button>
        </div>
      )}
      <Link to={withLang('/admin/goal', lang)} aria-label={t.cardLabel(d.year, qar(T.total, lang), qar(d.goal.amount, lang), pct)}
        className="nx-card group block space-y-3 text-inherit no-underline active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-blue" data-goal-card="ready">
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 font-semibold leading-snug">{t.title(d.year)}</h2>
          <span className="inline-flex min-h-8 shrink-0 items-center gap-0.5 rounded-full border border-a-blue-line bg-a-blue-soft-2 px-3 text-xs font-semibold text-a-blue transition-colors group-hover:border-a-blue group-hover:bg-a-action group-hover:text-white" data-goal-pill>
            {t.view}<ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
          </span>
        </div>
        <div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={`text-3xl font-extrabold tracking-tight ${T.total < 0 ? 'text-a-below-text' : 'text-a-ink-2'}`} dir="ltr" data-goal-total>
              <CountUp value={Math.round(T.total)} format={(v) => qar(v, lang)} />
            </span>
            <span className="text-sm text-a-muted-2" data-goal-of>{t.of(qar(d.goal.amount, lang), pct)}</span>
          </div>
          <p className="text-xs text-a-none-text">{t.soFar}</p>
        </div>
        <GoalProgress totals={T} lang={lang} />
        <YearGoalChart months={d.months} target={T.target} height={170} lang={lang} year={d.year} aside={<StockTip lang={lang} />} />
        <GoalLegend lang={lang} />
        <GoalStats totals={T} lang={lang} />
        <GoalMessage message={d.message} lang={lang} />
      </Link>
    </div>
  )
}
