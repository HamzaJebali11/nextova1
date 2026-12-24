import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Check, ChevronDown } from 'lucide-react'
import { useMedia } from '../../lib/useMedia'
import { DUR, EASE, useCountUp } from '../motion'
import { useTestWeek, isEmptySlot, pickerSlot, adDue, defaultTab, routineDone } from '../lib/testWeek'
import TestRow, { EmptyRow } from './TestRow'
import CatalogPicker from './CatalogPicker'
import RoutineTabs from './RoutineTabs'
import AdSpendTab from './AdSpendTab'

// WEEKLY ROUTINE (option R1): ONE card under the greeting with two tabs, "Test products x/3" and "Ad spend" (a blue
// "Due" tag and a blue border while the weekly ad spend is due). The default tab is the one that needs attention.
// When everything is done (3 slots decided and ad spend saved) the card folds to one line. Calm: no pop-ups, no
// sounds, no red. No separate ad spend card and no floating button.

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const resultText = (r) => (r.result === 'win' ? 'Winner' : 'Not winning')

export default function WeeklyTestsCard({ onAddNew }) {
  const { data, error } = useTestWeek()
  const [params] = useSearchParams()
  const [chosenTab, setChosenTab] = useState(() => (params.get('tab') === 'adspend' ? 'adspend' : null))
  const [open, setOpen] = useState(false) // a folded card opened by a click
  const [picking, setPicking] = useState(-1) // the slot whose catalog panel is open
  const [notice, setNotice] = useState('') // a refused choice ("already in one of this week's slots")
  const phone = useMedia('(max-width: 767px)')
  const added = useCountUp(data?.added ?? 0)
  const running = useCountUp(data?.running ?? 0)

  if (!data) {
    return error
      ? <section className="rounded-2xl border border-[#E7E5E4] bg-white p-5 text-sm text-[#57534E]" data-weekly-card>{error}</section>
      : <section className="h-64 animate-pulse rounded-2xl border border-[#E7E5E4] bg-white" aria-label="Loading the weekly routine" data-weekly-card />
  }
  const due = adDue(data)
  const tab = chosenTab || defaultTab(data)

  // everything done: one line (a click opens it again)
  if (routineDone(data) && !open) {
    return (
      <section className="rounded-2xl border border-[#E7E5E4] bg-white" data-weekly-card data-folded>
        <button type="button" onClick={() => setOpen(true)} aria-expanded="false"
          className="flex min-h-12 w-full items-center gap-2.5 rounded-2xl px-4 text-start text-sm text-[#111111] hover:bg-[#F5F5F4] sm:px-5">
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#2563EB] text-white" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>
          <span className="flex-1 font-semibold">Weekly routine: tests 3/3 - ad spend saved</span>
          <ChevronDown size={16} className="text-[#78716C]" aria-hidden="true" />
        </button>
      </section>
    )
  }

  const pct = Math.round(((data.added + data.running) / 6) * 100)
  const at = pickerSlot(data.slots, picking)
  if (picking !== -1 && at === -1) setPicking(-1) // every slot is full now: the panel closes (the notice stays)
  const openPicker = (i) => { setNotice(''); setPicking(picking === i ? -1 : i) }
  const closePicker = () => { setPicking(-1); setNotice('') }

  return (
    <section className={`flex flex-col gap-3.5 rounded-2xl border bg-white p-4 transition-colors duration-200 sm:p-5 ${due ? 'border-[#2563EB]' : 'border-[#E7E5E4]'}`}
      data-weekly-card data-due={due ? '1' : '0'} aria-labelledby="nx-weekly-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="nx-weekly-title" className="text-base font-semibold text-[#111111]">Weekly routine</h2>
        {routineDone(data) && (
          <button type="button" onClick={() => setOpen(false)} className="min-h-11 text-xs font-semibold text-[#57534E] hover:underline sm:min-h-8">Fold</button>
        )}
      </div>
      <RoutineTabs tab={tab} onTab={setChosenTab} running={data.running} due={due} idBase="nx-weekly" />

      <div id="nx-weekly-panel" role="tabpanel" aria-labelledby={`nx-weekly-tab-${tab}`} className="flex flex-col gap-3.5" data-panel={tab}>
        {tab === 'adspend' ? <AdSpendTab state={data.adSpend} /> : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="text-sm font-semibold text-[#111111]">Add and test 3 new products this week</div>
                <div className="text-[13px] text-[#78716C]" data-week-label>{data.week.label}</div>
              </div>
              <div className="flex flex-col items-end gap-0.5 text-xs text-[#57534E]" data-counters>
                <div>Added <span className="font-bold tabular-nums text-[#111111]" data-added>{Math.round(added)}/3</span></div>
                <div>Ads running <span className="font-bold tabular-nums text-[#2563EB]" data-running>{Math.round(running)}/3</span></div>
              </div>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-[#E7E5E4]" role="progressbar" aria-label="This week's progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <motion.div className="h-full origin-left rounded-full bg-[#2563EB] rtl:origin-right" initial={{ scaleX: 0 }} animate={{ scaleX: pct / 100 }}
                transition={{ duration: DUR.count, ease: EASE }} />
            </div>

            {data.allRunning && (
              <div className="flex items-center gap-3.5 rounded-2xl border border-[#E7E5E4] bg-[#F5F5F4] p-4" data-week-done role="status">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#2563EB] text-white" aria-hidden="true"><Check size={15} strokeWidth={3} /></span>
                <div className="flex flex-col gap-0.5">
                  <div className="text-[15px] font-semibold text-[#111111]">This week is done: 3 new products with ads running.</div>
                  <div className="text-[13px] text-[#57534E]">Mark each one Winner or Not winning when the ads have run. Next 3 slots appear on {DAYS[data.settings.weekStartsOn]}.</div>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2" data-slots>
              {data.slots.map((row, i) => (!isEmptySlot(row)
                ? <TestRow key={row.id} row={row} n={i + 1} data={data} />
                : (
                  <div key={`empty-${i}`} className="flex flex-col gap-2">
                    <EmptyRow n={i + 1} removed={row?.removed ? row : null} onAdd={() => { closePicker(); onAddNew() }}
                      choosing={at === i} onChoose={() => openPicker(i)} />
                    {at === i && <CatalogPicker sheet={phone} initialError={notice} onNotice={setNotice} onClose={closePicker} />}
                  </div>
                )))}
              {at === -1 && notice && <p className="rounded-lg bg-[#F5F5F4] px-3 py-2 text-xs text-[#111111]" role="status" data-catalog-notice>{notice}</p>}
            </div>

            {data.extras.length > 0 && (
              <div className="flex flex-col gap-2" data-extras>
                <div className="text-xs font-semibold text-[#57534E]">+{data.extras.length} extra</div>
                {data.extras.map((row) => <TestRow key={row.id} row={row} n={0} data={data} />)}
              </div>
            )}

            <div className="text-xs text-[#78716C]">Missed slots do not carry over. Next week is again 3.</div>

            {data.waiting.total > 0 && (
              <div className="flex flex-col gap-2 border-t border-[#E7E5E4] pt-3" data-waiting>
                <div className="text-sm font-semibold text-[#111111]">Waiting for a result</div>
                <p className="-mt-1 text-xs text-[#78716C]">Test products of earlier weeks with ads running for more than {data.settings.reminderDays} days and no result yet.</p>
                {data.waiting.items.map((row) => <TestRow key={row.id} row={row} n={0} data={data} waiting />)}
                {data.waiting.total > data.waiting.items.length && (
                  <div className="text-xs text-[#78716C]" data-waiting-more>and {data.waiting.total - data.waiting.items.length} more</div>
                )}
              </div>
            )}

            <div className="flex min-w-0 flex-col gap-0.5 text-xs text-[#78716C]" data-history>
              <div>Weeks with 3 products running: {data.history.full} of the last {data.history.of}</div>
              {data.results?.length > 0 && (
                <div className="truncate" data-last-results>
                  Last results: {data.results.map((r) => `${r.name} (${resultText(r)})`).join(' · ')}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
