import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Plus } from 'lucide-react'
import { optimizeImg } from '../../lib/image'
import { actions, run, siteOf, copyText, addedText, daysLeft } from '../lib/testWeek'

// ONE row of the weekly test card (Dashboard) and of the "Tests 1/3" panel (compact). Design board "Weekly: add and
// test 3 new products": white rows, #E7E5E4 borders, one blue #2563EB, no red. Every button waits for the server
// (a second click while busy does nothing); "Not winning" asks first, on the row itself.

const btn = 'inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-xs font-semibold transition-colors duration-150 disabled:opacity-50 sm:min-h-9'
const linkBtn = `${btn} border border-[#E7E5E4] bg-white text-[#111111] hover:bg-[#F5F5F4]`

// an empty slot (or one whose product was deleted / archived: "Product removed"): two ways to fill it
export function EmptyRow({ n, onAdd, onChoose, choosing = false, removed = null, compact }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed border-[#D6D3D1] bg-white px-3 ${compact ? 'py-2' : 'min-h-14 py-2.5'}`}
      data-test-slot={n} data-empty data-removed={removed ? '1' : undefined}>
      <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-dashed border-[#A8A29E] text-[#A8A29E]" aria-hidden="true"><Plus size={16} /></div>
      <div className="min-w-0 flex-1 basis-32">
        <div className="text-sm font-semibold text-[#57534E]">{removed ? 'Product removed' : `Product ${n}`}</div>
        <div className="truncate text-xs text-[#78716C]">{removed ? `${removed.name ? `“${removed.name}” ` : ''}was deleted or archived` : 'Not added yet'}</div>
      </div>
      <div className={`grid grid-cols-2 gap-1.5 ${compact ? 'w-full' : 'w-full sm:w-auto'}`}>
        <button type="button" onClick={onAdd} data-add-new
          className={`${btn} gap-1 border border-[#2563EB] bg-white text-[#2563EB] hover:bg-[#2563EB]/5`}><Plus size={14} aria-hidden="true" />Create new product</button>
        <button type="button" onClick={onChoose} data-choose-catalog aria-expanded={choosing}
          className={`${btn} border border-[#D6D3D1] bg-white text-[#44403C] hover:bg-[#F5F5F4] ${choosing ? 'bg-[#F5F5F4]' : ''}`}>Choose from catalog</button>
      </div>
    </div>
  )
}

function note(row) {
  if (row.visibility === 'archived') return { text: 'Not winning, archived (kept for old orders and reports)', blue: false }
  if (row.result === 'lose') {
    const d = daysLeft(row.deleteAfter)
    return { text: `Not winning, deleted in ${d} day${d === 1 ? '' : 's'} unless restored`, blue: false }
  }
  if (row.result === 'win') return { text: 'Winner, now visible in the shop', blue: true }
  if (row.days !== undefined) return { text: `Ads running for ${row.days} days`, blue: false }
  if (row.adsRunning) return { text: 'Ads running', blue: true }
  if (row.from === 'catalog') return { text: 'Chosen from the catalog, tick when the ad is live', blue: false }
  return { text: `${addedText(row.addedAt)}, tick when the ad is live`, blue: false }
}

export default function TestRow({ row, n, data, compact = false, waiting = false }) {
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const site = siteOf(data)
  const decided = !!row.result || row.visibility === 'archived'
  const live = row.visibility !== 'pending' && row.visibility !== 'archived'
  // a draft (hidden) product: its page does not open, so no page link / ad link, but a note and the way to fix it
  const draft = row.visibility === 'hidden' && !decided
  const nt = note(row)

  const act = (key, fn) => async () => {
    if (busy) return
    setBusy(key)
    setError('')
    try { await run(fn) } catch (e) { setError(e.message || 'Something went wrong') } finally { setBusy(''); if (key === 'lose') setConfirm(false) }
  }
  const copy = async () => {
    if (await copyText(`${site}${row.adPath}`)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } else setError('Could not copy: open the page and copy its address')
  }

  const tone = row.result === 'lose' || row.visibility === 'archived'
    ? 'border-[#E7E5E4] bg-[#FAFAF9]'
    : row.adsRunning ? 'border-[#2563EB] bg-[#F5F5F4]' : 'border-[#E7E5E4] bg-white'
  const boxOn = row.adsRunning
  const boxColor = decided ? 'border-[#A8A29E] bg-[#A8A29E]' : boxOn ? 'border-[#2563EB] bg-[#2563EB]' : 'border-[#A8A29E] bg-white'

  return (
    <div className="flex flex-col gap-1.5" data-test-row={row.id} data-test-slot={n} data-visibility={row.visibility} data-result={row.result || ''} data-ads={row.adsRunning ? '1' : '0'}>
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 ${compact ? 'py-2' : 'min-h-14 py-2.5'} ${tone}`}>
        {/* tick box "Ads running": 44 px tap area, 22 px box; locked once a result exists */}
        {!waiting && (
          <button type="button" role="checkbox" aria-checked={boxOn} aria-label={`Ads running: ${row.name}`} data-ads-tick
            disabled={decided || !!busy} onClick={act('ads', () => actions.ads(row.id, !boxOn))}
            title={decided ? 'A result is saved: the tick stays' : boxOn ? 'Untick if the ad is not live' : 'Tick when the ad is live in Meta'}
            className="-m-2.5 grid h-11 w-11 shrink-0 place-items-center rounded-lg disabled:cursor-default">
            <span className={`grid h-[22px] w-[22px] place-items-center rounded-[7px] border-2 text-white transition-colors duration-150 ${boxColor}`}>
              {boxOn && <Check size={14} strokeWidth={3} aria-hidden="true" />}
            </span>
          </button>
        )}
        <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-[#F5F5F4]">
          {row.image && <img src={optimizeImg(row.image, 80)} alt="" className="h-full w-full object-cover" loading="lazy" />}
        </div>
        <div className="min-w-0 flex-1 basis-40">
          <div className="truncate text-sm font-semibold text-[#111111]">{row.name}</div>
          <div className={`text-xs ${nt.blue ? 'text-[#2563EB]' : 'text-[#78716C]'}`} data-row-note>{nt.text}</div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {/* before the ad runs: check the page, copy the link for Meta */}
          {!decided && !row.adsRunning && live && !draft && (
            <>
              <a href={`${site}${row.pagePath}`} target="_blank" rel="noopener noreferrer" className={linkBtn} data-open-page>Open page</a>
              <button type="button" onClick={copy} className={linkBtn} data-copy-link aria-live="polite">{copied ? 'Copied' : 'Copy ad link'}</button>
            </>
          )}
          {/* ads running, no result yet: the two results */}
          {!decided && row.adsRunning && (
            <>
              <button type="button" disabled={!!busy} onClick={act('win', () => actions.win(row.id))} data-win
                className={`${btn} border border-[#2563EB] bg-[#2563EB] text-white hover:bg-[#1D4ED8]`}>{busy === 'win' ? 'Saving…' : 'Winner'}</button>
              <button type="button" disabled={!!busy} onClick={() => { setError(''); setConfirm(true) }} data-lose aria-expanded={confirm}
                className={`${btn} border border-[#D6D3D1] bg-white text-[#111111] hover:bg-[#F5F5F4]`}>Not winning</button>
            </>
          )}
          {row.result === 'win' && (
            <>
              <span className="whitespace-nowrap rounded-full border border-[#2563EB] px-2.5 py-1 text-xs font-semibold text-[#2563EB]" data-winner-chip>Winner</span>
              <button type="button" disabled={!!busy} onClick={act('undo', () => actions.undoWin(row.id))} data-undo-win
                className={`${btn} text-[#57534E] underline-offset-2 hover:underline`}>{busy === 'undo' ? 'Undoing…' : 'Undo'}</button>
            </>
          )}
          {row.result === 'lose' && row.visibility === 'pending' && (
            <button type="button" disabled={!!busy} onClick={act('restore', () => actions.restore(row.id))} data-restore
              className={`${btn} border border-[#E7E5E4] bg-white text-[#57534E] hover:bg-[#F5F5F4]`}>{busy === 'restore' ? 'Restoring…' : 'Restore'}</button>
          )}
        </div>
      </div>

      {draft && !waiting && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E7E5E4] bg-[#FAFAF9] px-3 py-2" data-draft-note>
          <span className="min-w-0 flex-1 basis-48 text-xs text-[#44403C]"><span className="font-semibold text-[#111111]">Draft:</span> set it to Visible or Hidden (ads only) before running ads</span>
          <button type="button" onClick={() => navigate(`/admin?edit=${row.id}&focus=visibility`)} data-set-visibility className={linkBtn}>Set visibility</button>
        </div>
      )}

      {confirm && !decided && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-[#E7E5E4] bg-white p-3.5 shadow-[0_8px_24px_rgba(17,17,17,0.08)]" role="group" aria-label={`Delete ${row.name}?`} data-confirm-lose>
          <div className="text-sm font-semibold text-[#111111]">Delete “{row.name}”?</div>
          <p className="text-[13px] leading-relaxed text-[#57534E]">
            The product page and its pictures are hidden now and removed after {data?.settings?.restoreDays || 7} days. You can restore it until then. Orders already received keep all their details.
          </p>
          <p className="text-[13px] font-medium leading-relaxed text-[#111111]">Pause the ad in Meta first, a deleted page shows an error to people who click it.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!busy} onClick={act('lose', () => actions.lose(row.id))} data-confirm-yes
              className={`${btn} min-h-11 border border-[#111111] bg-[#111111] px-4 text-[13px] text-white hover:bg-[#292524]`}>{busy === 'lose' ? 'Deleting…' : 'Yes, delete'}</button>
            <button type="button" disabled={busy === 'lose'} onClick={() => setConfirm(false)} data-confirm-cancel
              className={`${btn} min-h-11 border border-[#E7E5E4] bg-white px-4 text-[13px] text-[#111111] hover:bg-[#F5F5F4]`}>Cancel</button>
          </div>
        </div>
      )}
      {error && <p className="px-1 text-xs text-[#57534E]" role="status">{error}</p>}
    </div>
  )
}
