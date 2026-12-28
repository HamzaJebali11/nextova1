import GlideTabs from './GlideTabs'

// the two tabs of the "Weekly routine" card and of the "Tests" pill panel: "Test products x/3" and "Ad spend"
// (a "Due" tag while due). One tablist row that wraps on narrow widths; the blue pill glides (GlideTabs).
export default function RoutineTabs({ tab, onTab, running = 0, due = false, idBase = 'nx-routine' }) {
  const items = [
    { key: 'tests', attrs: { 'data-tab': 'tests' }, label: <>Test products <span className="tabular-nums">{running}/3</span></> },
    {
      key: 'adspend',
      attrs: { 'data-tab': 'adspend' },
      label: (on) => (
        <>
          Ad spend
          {due && <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none tracking-wide ${on ? 'bg-white text-[#2563EB]' : 'bg-[#2563EB] text-white'}`} data-due-tag>Due</span>}
        </>
      ),
    },
  ]
  return <GlideTabs items={items} value={tab} onChange={onTab} idBase={idBase} label="Weekly routine" className="self-start" />
}
