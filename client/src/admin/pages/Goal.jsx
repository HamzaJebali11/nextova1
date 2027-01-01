import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronLeft, Target } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../lib/api'
import { useAdminLang } from '../lib/adminLang'
import { useFirstDraw } from '../lib/motion'
import { axisProps } from '../chartStyle'
import CountUp from '../components/CountUp'
import YearGoalChart from '../components/YearGoalChart'
import { GoalLegend, GoalMessage, GoalProgress, GoalStats, StockTip } from '../components/YearGoalParts'
import { KIND, TARGET_BLUE, TX, monthName, monthTick, qar, short, withLang } from '../lib/yearGoalUi'
import { useMedia } from '../../lib/useMedia'

// /admin/goal: THE YEARLY PROFIT GOAL in detail (from the Dashboard card, Settings > Goals and the menu). Any year
// (earlier years too). Everything comes from GET /goal?year= (the server's rules), nothing is counted here.

// the "forecast QAR X" label at the end (December) of the dashed forecast line
function FcLabel({ x, y, index, end, rtl, text }) {
  if (index !== 12 || end === null || end === undefined) return null
  return <text x={x + (rtl ? 6 : -6)} y={y - 8} textAnchor={rtl ? 'start' : 'end'} fontSize={11} fontWeight={700} fill="var(--a-above-text)" stroke="var(--a-card)" strokeWidth={3} paintOrder="stroke" data-forecast-label>{text}</text>
}

function RunningChart({ d, lang }) {
  const t = TX[lang]
  const T = d.totals
  const goal = d.goal.amount
  const lastShown = d.months.reduce((n, m) => (m.kind !== 'none' ? m.month : n), 0)
  const narrow = useMedia('(max-width: 559px)')
  const rows = useMemo(() => {
    let cum = 0
    const out = [{ m: 0, plan: 0, actual: lastShown ? 0 : null, forecast: null }] // the start of the year
    for (const x of d.months) {
      if (x.month <= lastShown) cum += x.profit
      out.push({
        m: x.month, plan: Math.round((goal * x.month) / 12),
        actual: x.month <= lastShown ? Math.round(cum) : null,
        forecast: T.done > 0 && T.done < 12 && x.month >= T.done ? Math.round(T.completed + (T.average || 0) * (x.month - T.done)) : null,
      })
    }
    return out
  }, [d.months, goal, lastShown, T])
  const anim = useFirstDraw(rows.length > 0)
  const rtl = lang === 'ar'
  const fcEnd = rows[12]?.forecast
  return (
    <div className="h-[260px]" data-running-chart>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 22, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--a-grid)" />
          <XAxis dataKey="m" {...axisProps} reversed={rtl} tickFormatter={(m) => (m ? monthTick(lang, m, narrow) : '')} interval={0} />
          <YAxis {...axisProps} orientation={rtl ? 'right' : 'left'} width={44} tickFormatter={(v) => short(v)} />
          <Tooltip formatter={(v, k) => [qar(v, lang), k === 'plan' ? t.plan : k === 'actual' ? t.actual : t.forecast]} labelFormatter={(m) => (m ? monthName(lang, m) : '')} />
          <Line type="linear" dataKey="plan" stroke={TARGET_BLUE} strokeWidth={1.75} strokeDasharray="2 5" strokeLinecap="round" dot={false} {...anim} />
          <Line type="monotone" dataKey="forecast" stroke={KIND.above.fill} strokeWidth={2} strokeDasharray="6 4" dot={false} connectNulls={false} label={(p) => <FcLabel {...p} end={fcEnd} rtl={rtl} text={fcEnd === null || fcEnd === undefined ? '' : t.fcLine(qar(fcEnd, lang))} />} {...anim} />
          <Line type="monotone" dataKey="actual" stroke="var(--a-chart-blue)" strokeWidth={2.5} dot={{ r: 2.5, fill: 'var(--a-chart-blue)' }} connectNulls={false} {...anim} />
        </LineChart>
      </ResponsiveContainer>
      <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-a-muted-2">
        <li className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-a-action" aria-hidden="true" />{t.actual}</li>
        <li className="inline-flex items-center gap-1.5"><svg width="18" height="6" aria-hidden="true"><line x1="1" x2="17" y1="3" y2="3" stroke={TARGET_BLUE} strokeWidth="1.5" strokeDasharray="2 4" strokeLinecap="round" /></svg>{t.plan}</li>
        <li className="inline-flex items-center gap-1.5"><svg width="18" height="6" aria-hidden="true"><line x1="1" x2="17" y1="3" y2="3" stroke={KIND.above.fill} strokeWidth="2" strokeDasharray="6 4" /></svg>{t.forecast}</li>
      </ul>
    </div>
  )
}

function MonthTable({ d, lang }) {
  const t = TX[lang]
  const T = d.totals
  const best = T.best ? `${monthName(lang, T.best.month)} ${qar(T.best.profit, lang)}` : ''
  return (
    <>
      <p className="mb-2 text-sm text-a-muted-2" data-goal-summary>{t.summary(T.counts, best)}</p>
      <div className="-mx-1 overflow-x-auto px-1" data-goal-table-wrap>
        <table className="w-full min-w-[460px] text-sm" data-goal-table>
          <thead>
            <tr className="border-b border-a-line text-start text-xs text-a-muted-2">
              {t.cols.map((c, i) => <th key={c} scope="col" className={`py-2 font-semibold ${i === 0 || i === 4 ? 'text-start' : 'text-end'} ${i === 4 ? 'ps-4' : ''}`}>{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {d.months.map((m) => {
              const c = KIND[m.kind] || KIND.prog
              const diff = m.kind === 'on' ? '±0' : m.diff === null ? '–' : `${m.diff > 0 ? '+' : ''}${qar(m.diff, lang)}`
              return (
                <tr key={m.month} className="border-b border-a-inset last:border-0" data-goal-row={m.kind}>
                  <th scope="row" className="py-2 text-start font-medium">{monthName(lang, m.month)}</th>
                  <td className="py-2 text-end tabular-nums" dir="ltr">{qar(T.targetRounded, lang)}</td>
                  <td className={`py-2 text-end tabular-nums ${m.profit < 0 ? 'text-a-below-text' : ''}`} dir="ltr">{m.kind === 'none' ? '–' : qar(m.profit, lang)}</td>
                  <td className="py-2 text-end font-semibold tabular-nums" dir="ltr" style={{ color: m.diff === null ? 'var(--a-none-text)' : c.text }} title={m.diff === null ? undefined : qar(m.diff, lang)}>{diff}</td>
                  <td className="py-2 ps-4 text-start">
                    <span className="inline-flex rounded-full px-2 py-0.5 text-xs font-semibold" style={{ background: c.bg, color: c.text }} data-goal-status={m.kind}>{t.status[m.kind]}</span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

export default function Goal() {
  const lang = useAdminLang()
  const t = TX[lang]
  const [params, setParams] = useSearchParams()
  const qy = /^\d{4}$/.test(params.get('year') || '') ? params.get('year') : ''
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  const load = useCallback(() => api(`/goal${qy ? `?year=${qy}` : ''}`).then((x) => { setD(x); setErr('') }).catch((e) => setErr(e.message || 'Error')), [qy])
  useEffect(() => { load() }, [load, tick])
  useEffect(() => { document.title = `${t.pageTitle} · Nextova admin` }, [t.pageTitle])

  const years = d ? Array.from({ length: 7 }, (_, i) => d.currentYear + 1 - i) : []
  const pick = (y) => {
    const next = new URLSearchParams(params)
    if (Number(y) === d?.currentYear) next.delete('year'); else next.set('year', String(y))
    setParams(next, { replace: true })
  }
  const T = d?.totals
  return (
    <div className="space-y-4" dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} data-goal-page>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link to={withLang('/admin', lang)} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-a-blue hover:underline focus-visible:outline-2 focus-visible:outline-a-blue" data-goal-back>
            <ChevronLeft size={16} className="rtl:-scale-x-100" aria-hidden="true" />{t.back}
          </Link>
          <h1 className="text-2xl font-bold">{t.pageTitle}</h1>
        </div>
        {d && (
          <label className="inline-flex items-center gap-2 text-sm font-medium text-a-muted-2">
            {t.year}
            <select value={d.year} onChange={(e) => pick(e.target.value)} className="min-h-11 rounded-xl border border-a-line bg-a-card px-3 text-sm font-semibold text-a-ink-2" data-goal-year>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        )}
      </div>

      {err && !d && (
        <div className="nx-card" role="alert">
          <p className="text-sm text-a-below-text">{t.loadError}</p>
          <button type="button" className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-a-line bg-a-card px-4 text-sm font-semibold text-a-blue" onClick={() => setTick((n) => n + 1)}>{t.retry}</button>
        </div>
      )}
      {err && d && <p className="text-sm text-a-below-text" role="alert">{err}</p>}
      {!d && !err && <div className="space-y-4" aria-busy="true" aria-label={t.loading}><div className="nx-a-skel h-56 rounded-[20px]" /><div className="nx-a-skel h-72 rounded-[20px]" /></div>}

      {d && !d.goal && (
        <section className="nx-card flex flex-col items-start gap-3 sm:flex-row sm:items-center" data-goal-card="empty">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-a-info-soft text-a-blue"><Target size={20} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1"><h2 className="font-semibold">{t.noGoalYear(d.year)}</h2><p className="text-sm text-a-muted-2">{t.emptyText}</p></div>
          <Link to={withLang('/admin/settings#goals', lang)} className="inline-flex min-h-11 items-center rounded-xl bg-a-action px-4 text-sm font-semibold text-white hover:bg-a-action-hover" data-goal-set>{t.emptyBtn}</Link>
        </section>
      )}

      {d?.goal && (
        <>
          <section className="space-y-4 rounded-[20px] p-5 text-white shadow-[0_10px_28px_rgba(30,64,175,0.10)]" style={{ background: 'var(--a-hero-bg-goal)' }} data-goal-summary-card>
            <h2 className="font-semibold text-white/90">{t.title(d.year)}</h2>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-4xl font-extrabold tracking-tight" dir="ltr" data-goal-total><CountUp value={Math.round(T.total)} format={(v) => qar(v, lang)} /></span>
              <span className="text-sm text-white/85">{t.of(qar(d.goal.amount, lang), T.pct ?? 0)}</span>
            </div>
            <GoalProgress totals={T} lang={lang} light />
            <GoalStats totals={T} lang={lang} page light />
          </section>

          <GoalMessage message={d.message} lang={lang} />

          <section className="nx-card space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">{t.monthly}</h2>
              <StockTip lang={lang} button />
            </div>
            <YearGoalChart months={d.months} target={T.target} height={250} lang={lang} year={d.year} />
            <GoalLegend lang={lang} />
          </section>

          <section className="nx-card space-y-3">
            <h2 className="font-semibold">{t.running}</h2>
            <RunningChart d={d} lang={lang} />
          </section>

          <section className="nx-card">
            <h2 className="mb-1 font-semibold">{t.table}</h2>
            <MonthTable d={d} lang={lang} />
          </section>

          <div className="space-y-1 px-1 text-xs text-a-muted-2" data-goal-footer>
            <p>{t.footer(qar(d.margin, lang))}</p>
            {d.beforeGoal > 0 && <p data-goal-before>{t.beforeGoal}</p>}
            <p><Link to={withLang('/admin/settings#goals', lang)} className="font-semibold text-a-blue hover:underline">{t.settings}</Link></p>
          </div>
        </>
      )}
    </div>
  )
}
