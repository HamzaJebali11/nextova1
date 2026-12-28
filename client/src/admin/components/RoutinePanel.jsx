import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import { useMedia } from '../../lib/useMedia'
import { useCountUp } from '../lib/motion'
import { isEmptySlot, pickerSlot, adDue, defaultTab } from '../lib/testWeek'
import TestRow, { EmptyRow } from './TestRow'
import CatalogPicker from './CatalogPicker'
import RoutineTabs from './RoutineTabs'
import AdSpendTab from './AdSpendTab'
import { TabFade } from './GlideTabs'

// THE weekly routine panel: tabs "Test products x/3" / "Ad spend", then the content of the tab. ONE component for
// both places it can open: the Dashboard "Weekly routine" bar (variant 'card', everything) and the top-bar "Tests"
// pill (variant 'pill': the 3 slots and their quick actions, with a link to the Dashboard). Only one of the two is
// open at a time (lib/testWeek.js claimRoutine), so the panel is never in the page twice.
// Everything is in normal flow (no absolute positions, no fixed heights): text blocks, then the slot cards 12 px apart.

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const resultText = (r) => (r.result === 'win' ? 'Winner' : 'Not winning')

export default function RoutinePanel({ data, variant = 'card', idBase, initialTab = null, onAddNew, onLeave }) {
  const card = variant === 'card'
  const [chosenTab, setChosenTab] = useState(initialTab)
  const [picking, setPicking] = useState(-1) // the slot whose catalog panel is open
  const [notice, setNotice] = useState('') // a refused choice ("already in one of this week's slots")
  const phone = useMedia('(max-width: 767px)')
  const added = useCountUp(data.added)
  const running = useCountUp(data.running)
  const due = adDue(data)
  const tab = chosenTab || defaultTab(data)
  const pct = Math.round(((data.added + data.running) / 6) * 100)
  const at = pickerSlot(data.slots, picking)
  if (picking !== -1 && at === -1) setPicking(-1) // every slot is full now: the panel closes (the notice stays)
  const openPicker = (i) => { setNotice(''); setPicking(picking === i ? -1 : i) }
  const closePicker = () => { setPicking(-1); setNotice('') }

  const tests = (
    <div className="flex flex-col gap-3">
      {/* plain block text under the tabs: it can wrap, it never overlaps anything */}
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="m-0 text-sm font-semibold leading-snug text-[#111111]">Add and test 3 new products this week</h3>
        <p className="m-0 text-[13px] leading-snug text-[#78716C]" data-week-label>
          {data.week.label} · Added <b className="tabular-nums text-[#111111]" data-added>{Math.round(added)}/3</b> · Ads running <b className="tabular-nums text-[#2563EB]" data-running>{Math.round(running)}/3</b>
        </p>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-[#E7EAF3]" role="progressbar" aria-label="This week's progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className="h-full origin-left rounded-full bg-[#2563EB] transition-transform duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] rtl:origin-right" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>

      {card && data.allRunning && (
        <div className="nx-inset flex items-center gap-3.5 rounded-2xl p-4" data-week-done role="status">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#2563EB] text-white" aria-hidden="true"><Check size={15} strokeWidth={3} /></span>
          <div className="flex flex-col gap-0.5">
            <div className="text-[15px] font-semibold text-[#111111]">This week is done: 3 new products with ads running.</div>
            <div className="text-[13px] text-[#57534E]">Mark each one Winner or Not winning when the ads have run. Next 3 slots appear on {DAYS[data.settings.weekStartsOn]}.</div>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3" data-slots>
        {data.slots.map((row, i) => (!isEmptySlot(row)
          ? <TestRow key={row.id} row={row} n={i + 1} data={data} compact={!card} />
          : (
            <div key={`empty-${i}`} className="flex flex-col gap-2">
              <EmptyRow n={i + 1} removed={row?.removed ? row : null} compact={!card} onAdd={() => { closePicker(); onAddNew?.() }}
                choosing={at === i} onChoose={() => openPicker(i)} />
              {/* in the card on a phone: its own sheet; in the pill panel: inside the panel (never a second sheet) */}
              {at === i && <CatalogPicker sheet={card && phone} initialError={notice} onNotice={setNotice} onClose={closePicker} />}
            </div>
          )))}
        {at === -1 && notice && <p className="m-0 rounded-lg bg-[#F1F4FA] px-3 py-2 text-xs text-[#111111]" role="status" data-catalog-notice>{notice}</p>}
      </div>

      {data.extras.length > 0 && (card ? (
        <div className="flex flex-col gap-2" data-extras>
          <div className="text-xs font-semibold text-[#57534E]">+{data.extras.length} extra</div>
          {data.extras.map((row) => <TestRow key={row.id} row={row} n={0} data={data} />)}
        </div>
      ) : <div className="text-xs text-[#78716C]">+{data.extras.length} extra on the Dashboard</div>)}

      {card && <div className="text-xs text-[#78716C]">Missed slots do not carry over. Next week is again 3.</div>}

      {card && data.waiting.total > 0 && (
        <div className="flex flex-col gap-2 border-t border-[#E7EAF3] pt-3" data-waiting>
          <div className="text-sm font-semibold text-[#111111]">Waiting for a result</div>
          <p className="m-0 text-xs text-[#78716C]">Test products of earlier weeks with ads running for more than {data.settings.reminderDays} days and no result yet.</p>
          {data.waiting.items.map((row) => <TestRow key={row.id} row={row} n={0} data={data} waiting />)}
          {data.waiting.total > data.waiting.items.length && (
            <div className="text-xs text-[#78716C]" data-waiting-more>and {data.waiting.total - data.waiting.items.length} more</div>
          )}
        </div>
      )}

      {card && (
        <div className="flex min-w-0 flex-col gap-0.5 text-xs text-[#78716C]" data-history>
          <div>Weeks with 3 products running: {data.history.full} of the last {data.history.of}</div>
          {data.results?.length > 0 && (
            <div className="truncate" data-last-results>
              Last results: {data.results.map((r) => `${r.name} (${resultText(r)})`).join(' · ')}
            </div>
          )}
        </div>
      )}
    </div>
  )

  return (
    <div className="flex min-w-0 flex-col gap-3.5" data-routine-content={variant}>
      <RoutineTabs tab={tab} onTab={setChosenTab} running={data.running} due={due} idBase={idBase} />
      <TabFade k={tab} id={`${idBase}-panel`} role="tabpanel" aria-labelledby={`${idBase}-tab-${tab}`} className="min-w-0" data-panel={tab}>
        {tab === 'adspend' ? <AdSpendTab state={data.adSpend} compact={!card} /> : tests}
      </TabFade>
      {!card && (
        <Link to="/admin" onClick={onLeave} className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-[#2563EB] hover:underline" data-open-dashboard>
          Open on Dashboard
        </Link>
      )}
    </div>
  )
}
