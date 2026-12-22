import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'framer-motion'
import { Search, X } from 'lucide-react'
import { optimizeImg } from '../../lib/image'
import { useDialogFocus } from '../../lib/useDialogFocus'
import { DUR, EASE, SPRING } from '../motion'
import { actions, loadCatalog, run, testedText } from '../lib/testWeek'

// "CHOOSE FROM CATALOG": opened from an empty slot of the weekly card or of the "Tests 1/3" panel. A panel under the
// slot (sheet = false) or a bottom sheet on the phone (sheet = true). Search by name (debounced), 20 per page with
// "Show more", keyboard: arrows move, Enter chooses, Escape closes. A winner asks "Test it again?" first.
// The server decides what can be listed and checks every choice again (one slot per product and week).

const VIS = { visible: 'Visible in the shop', ads: 'Hidden (ads only)', draft: 'Draft' }

export default function CatalogPicker({ onClose, onNotice, initialError = '', sheet = false }) {
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  const [items, setItems] = useState(null)
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  const [loadedFor, setLoadedFor] = useState(null) // the search the list shows (page 1)
  const [moreLoading, setMoreLoading] = useState(false)
  const [active, setActive] = useState(0)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState(initialError)
  const [reload, setReload] = useState(0)
  const input = useRef(null)
  const box = useRef(null)
  const list = useRef(null)
  const uid = useId()
  useDialogFocus(box, sheet)
  useEffect(() => { if (!sheet) input.current?.focus({ preventScroll: true }) }, [sheet])

  // debounced search (250 ms)
  useEffect(() => {
    const t = setTimeout(() => setDq(q.trim()), 250)
    return () => clearTimeout(t)
  }, [q])

  // page 1 again on a new search (or after a refused choice)
  const key = `${dq}\u0000${reload}`
  useEffect(() => {
    let off = false
    loadCatalog(dq, 1)
      .then((d) => { if (off) return; setItems(d.items); setPage(1); setMore(d.hasMore); setActive(0) })
      .catch((e) => { if (!off) setError(e.message) })
      .finally(() => { if (!off) setLoadedFor(`${dq}\u0000${reload}`) })
    return () => { off = true }
  }, [dq, reload])
  const loading = loadedFor !== key || moreLoading

  const showMore = async () => {
    if (loading) return
    setMoreLoading(true)
    try {
      const d = await loadCatalog(dq, page + 1)
      setItems((old) => [...(old || []), ...d.items.filter((x) => !(old || []).some((o) => o.id === x.id))])
      setPage(page + 1)
      setMore(d.hasMore)
    } catch (e) { setError(e.message) } finally { setMoreLoading(false) }
  }

  const choose = async (p, retest = false) => {
    if (busy) return
    if (p.lastTest?.winner && !retest) { setConfirm(p.id); setError(''); return }
    setBusy(p.id)
    setError('')
    try {
      await run(() => actions.choose(p.id, retest))
      onClose()
    } catch (e) {
      // taken by another tab or admin, or changed: a clear message and a fresh list (the card keeps the message if
      // this slot was the one filled meanwhile and the panel moves or closes)
      setError(e.message || 'Something went wrong')
      onNotice?.(e.message || 'Something went wrong')
      setConfirm('')
      setReload((n) => n + 1)
    } finally { setBusy('') }
  }

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      if (confirm) setConfirm('')
      else onClose()
      return
    }
    if (!items?.length || confirm) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = e.key === 'ArrowDown' ? Math.min(items.length - 1, active + 1) : Math.max(0, active - 1)
      setActive(n)
      list.current?.querySelector(`[data-index="${n}"]`)?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter' && e.target === input.current) {
      e.preventDefault()
      if (items[active]) choose(items[active])
    }
  }

  const body = (
    <div ref={box} onKeyDown={onKey} role={sheet ? 'dialog' : 'group'} aria-modal={sheet ? 'true' : undefined} aria-labelledby={`${uid}-t`}
      className={sheet ? 'flex max-h-[85vh] flex-col' : 'flex flex-col rounded-xl border border-[#E7E5E4] bg-white p-3 shadow-[0_8px_24px_rgba(17,17,17,0.08)]'}
      data-catalog>
      <div className="flex items-center justify-between gap-2">
        <h3 id={`${uid}-t`} className="text-sm font-semibold text-[#111111]">Choose a product from your catalog</h3>
        <button type="button" onClick={onClose} aria-label="Close" data-catalog-close
          className="-me-1.5 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-[#57534E] hover:bg-[#F5F5F4]"><X size={18} /></button>
      </div>
      <label className="mt-1 flex min-h-11 items-center gap-2 rounded-lg border border-[#E7E5E4] px-3 focus-within:border-[#2563EB] focus-within:ring-2 focus-within:ring-[#2563EB]/30">
        <Search size={16} className="shrink-0 text-[#78716C]" aria-hidden="true" />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" maxLength={100}
          role="combobox" aria-expanded="true" aria-controls={`${uid}-l`} aria-autocomplete="list" aria-label="Search your products by name"
          aria-activedescendant={items?.[active] ? `${uid}-o${active}` : undefined}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none" data-catalog-search />
      </label>
      <p className="mt-2 text-xs text-[#78716C]">It takes this slot as one of this week's test products. Its visibility does not change.</p>
      {error && <p className="mt-2 rounded-lg bg-[#F5F5F4] px-3 py-2 text-xs text-[#111111]" role="status" data-catalog-error>{error}</p>}

      <ul ref={list} id={`${uid}-l`} role="listbox" aria-label="Products" aria-busy={loading}
        className={`mt-2 overflow-y-auto overscroll-contain ${sheet ? 'min-h-0 flex-1' : 'max-h-80'}`} data-catalog-list>
        {items?.length === 0 && !loading && (
          <li className="px-2 py-3 text-sm text-[#78716C]" role="presentation">No product found. Products already in a slot this week, archived, pending deletion or "Not winning" are not listed.</li>
        )}
        {items?.map((p, i) => (
          <li key={p.id} role="presentation" className="border-b border-[#F5F5F4] last:border-0">
            <div id={`${uid}-o${i}`} role="option" aria-selected={i === active} data-index={i} data-catalog-item={p.id}
              data-visibility={p.visibility} data-winner={p.lastTest?.winner ? '1' : '0'}
              onClick={() => { setActive(i); choose(p) }} onMouseMove={() => { if (active !== i) setActive(i) }}
              className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 ${i === active ? 'bg-[#F5F5F4]' : ''} ${busy && busy !== p.id ? 'opacity-60' : ''}`}>
              <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-[#F5F5F4]">
                {p.image && <img src={optimizeImg(p.image, 80)} alt="" className="h-full w-full object-cover" loading="lazy" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-[#111111]">{p.name}</span>
                <span className="block truncate text-xs text-[#78716C]">
                  <span className={p.visibility === 'draft' ? 'font-semibold text-[#57534E]' : ''}>{VIS[p.visibility]}</span>
                  {' · '}
                  <span className={p.lastTest?.winner ? 'font-semibold text-[#2563EB]' : ''} data-history-note>{testedText(p.lastTest)}</span>
                </span>
              </span>
              {p.lastTest?.winner && <span className="shrink-0 rounded-full border border-[#2563EB] px-2 py-0.5 text-[11px] font-semibold text-[#2563EB]">Winner</span>}
              <span className="shrink-0 text-xs font-semibold text-[#2563EB]">{busy === p.id ? 'Adding…' : ''}</span>
            </div>
            {confirm === p.id && (
              <div className="mx-2 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#E7E5E4] bg-white px-3 py-2" role="group" aria-label="Test it again?" data-retest-confirm>
                <span className="flex-1 text-[13px] text-[#111111]">This product already won a test. Test it again?</span>
                <button type="button" autoFocus disabled={!!busy} onClick={() => choose(p, true)} data-retest-yes
                  className="inline-flex min-h-11 items-center rounded-lg border border-[#2563EB] bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 sm:min-h-9">{busy === p.id ? 'Adding…' : 'Test again'}</button>
                <button type="button" disabled={!!busy} onClick={() => { setConfirm(''); input.current?.focus() }} data-retest-no
                  className="inline-flex min-h-11 items-center rounded-lg border border-[#E7E5E4] bg-white px-3 text-xs font-semibold text-[#111111] hover:bg-[#F5F5F4] sm:min-h-9">Cancel</button>
              </div>
            )}
          </li>
        ))}
        {items === null && <li className="px-2 py-3 text-sm text-[#78716C]" role="presentation">Loading…</li>}
      </ul>
      {more && (
        <button type="button" onClick={showMore} disabled={loading} data-catalog-more
          className="mt-2 inline-flex min-h-11 items-center justify-center rounded-lg border border-[#E7E5E4] bg-white text-xs font-semibold text-[#111111] hover:bg-[#F5F5F4] disabled:opacity-50">
          {loading ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  )

  if (!sheet) {
    return (
      <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.press, ease: EASE }}>{body}</motion.div>
    )
  }
  return createPortal(
    <div className="fixed inset-0 z-[var(--z-modal)]" data-catalog-sheet>
      <motion.div className="absolute inset-0 bg-black/30" aria-hidden="true" onClick={onClose}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.enter, ease: EASE }} />
      <motion.div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-white px-4 pt-2 shadow-[0_-10px_28px_rgba(17,17,17,0.12)]"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        initial={{ y: '100%' }} animate={{ y: 0 }} transition={SPRING}>
        <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-[#E7E5E4]" aria-hidden="true" />
        {body}
      </motion.div>
    </div>,
    document.body,
  )
}
