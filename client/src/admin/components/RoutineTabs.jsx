import { useRef } from 'react'

// the two tabs of the "Weekly routine" card and of the "Tests" pill panel: "Test products x/3" and "Ad spend"
// (a blue "Due" tag while due). ARIA tabs: Left / Right / Home / End move between them (mirrored in Arabic).
export default function RoutineTabs({ tab, onTab, running = 0, due = false, idBase = 'nx-routine' }) {
  const refs = useRef({})
  const keys = ['tests', 'adspend']
  const onKey = (e) => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl'
    const i = keys.indexOf(tab)
    let n = -1
    if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) n = (i + 1) % keys.length
    else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) n = (i - 1 + keys.length) % keys.length
    else if (e.key === 'Home') n = 0
    else if (e.key === 'End') n = keys.length - 1
    if (n < 0) return
    e.preventDefault()
    onTab(keys[n])
    refs.current[keys[n]]?.focus()
  }
  const cls = (on) => `relative inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition-colors duration-150 sm:min-h-9 ${on ? 'bg-[#F5F5F4] text-[#111111]' : 'text-[#57534E] hover:bg-[#F5F5F4]'}`
  return (
    <div role="tablist" aria-label="Weekly routine" className="flex flex-wrap gap-1" onKeyDown={onKey} data-routine-tabs>
      <button ref={(el) => { refs.current.tests = el }} type="button" role="tab" id={`${idBase}-tab-tests`} aria-controls={`${idBase}-panel`}
        aria-selected={tab === 'tests'} tabIndex={tab === 'tests' ? 0 : -1} onClick={() => onTab('tests')} className={cls(tab === 'tests')} data-tab="tests">
        Test products <span className="tabular-nums">{running}/3</span>
      </button>
      <button ref={(el) => { refs.current.adspend = el }} type="button" role="tab" id={`${idBase}-tab-adspend`} aria-controls={`${idBase}-panel`}
        aria-selected={tab === 'adspend'} tabIndex={tab === 'adspend' ? 0 : -1} onClick={() => onTab('adspend')} className={cls(tab === 'adspend')} data-tab="adspend">
        Ad spend
        {due && <span className="rounded-full bg-[#2563EB] px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none tracking-wide text-white" data-due-tag>Due</span>}
      </button>
    </div>
  )
}
