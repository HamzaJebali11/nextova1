import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import { CheckCircle2, Phone, ShoppingBag, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { money, fmtDate } from '../../lib/constants'
import { WhatsAppIcon } from '../../store/components/icons'
import { FilterChip, ListTable, PageHeader, Pager, SearchBox, SidePanel, Tag, Th, Toolbar } from '../components/ListKit'
import { btn } from '../components/listStyles'

const TABS = [
  ['new', 'To follow up'],
  ['contacted', 'Contacted'],
  ['converted', 'Converted'],
  ['ordered', 'Ordered'],
  ['ignored', 'Ignored'],
  ['all', 'All'],
]
const TONE = { new: 'ink', contacted: 'soft', ordered: 'outline', ignored: 'muted', converted: 'outline' }
// the "Contacted" mark: outcome + a short note
const OUTCOMES = [['agreed', 'Agreed'], ['no_answer', 'No answer'], ['not_interested', 'Not interested'], ['other', 'Other']]
const outcomeLabel = (v) => OUTCOMES.find((o) => o[0] === v)?.[1] || v
const idOf = (v) => String(v?._id || v || '')

// mark a lead as contacted: when (now), the outcome and a short note
function ContactForm({ lead, onSaved }) {
  const [outcome, setOutcome] = useState(lead.contact?.outcome || 'agreed')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function save(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setErr('')
    try {
      onSaved(await api(`/leads/${lead._id}/contact`, { method: 'PATCH', body: { outcome, ...(note.trim() ? { note: note.trim() } : {}) } }))
      setNote('')
    } catch (e2) {
      setErr(e2.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={save} className="mb-5 space-y-2 rounded-xl border p-3 text-sm" data-contact-form>
      <div className="font-semibold">Mark as contacted</div>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Outcome</legend>
        {OUTCOMES.map(([v, l]) => (
          <label key={v} className={`cursor-pointer rounded-full border px-3 py-1 ${outcome === v ? 'border-ink bg-ink text-white' : 'bg-white hover:bg-gray-50'}`}>
            <input type="radio" name="outcome" value={v} checked={outcome === v} onChange={() => setOutcome(v)} className="sr-only" /> {l}
          </label>
        ))}
      </fieldset>
      <label className="block">
        <span className="sr-only">Short note</span>
        <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Short note (optional), e.g. will order tomorrow"
          className="w-full rounded-lg border px-3 py-2 outline-none focus:ring-2 focus:ring-gray-900" />
      </label>
      {err && <p className="text-xs text-red-600" role="alert">{err}</p>}
      <button disabled={busy} className={btn.dark}><CheckCircle2 size={14} /> {busy ? 'Saving…' : 'Save contact'}</button>
    </form>
  )
}

function ago(date) {
  const mins = Math.max(1, Math.round((Date.now() - new Date(date).getTime()) / 60000))
  if (mins < 60) return `${mins} min ago`
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`
  return `${Math.round(mins / 1440)} d ago`
}

const itemsText = (lead) =>
  lead.items.map((i) => `${i.qty} × ${i.name}${i.variantName ? ` (${i.variantName})` : ''}`).join(', ')

function message(lead, lang, store) {
  const list = itemsText(lead)
  const name = lead.name ? ` ${lead.name}` : ''
  return lang === 'ar'
    ? `مرحبًا${name}، معك ${store}. لاحظنا أنك كنت تطلب ${list} من موقعنا ولم تكمل الطلب. هل تحتاج أي مساعدة، أو تحب أن نكمل لك الطلب؟ (الدفع عند الاستلام)`
    : `Hello${name}, this is ${store}. We noticed you were ordering ${list} on our website but did not finish. Can we help, or would you like us to place the order for you? (Cash on delivery)`
}

export default function Leads() {
  const [tab, setTab] = useState('new')
  const [outcome, setOutcome] = useState('') // filter by the contact outcome
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [data, setData] = useState({ items: [], pages: 1, total: 0, newCount: 0 })
  const [loading, setLoading] = useState(true)
  const [store, setStore] = useState('Nextova')
  const [open, setOpen] = useState(null)

  const load = useCallback(async () => {
    const params = new URLSearchParams({ status: tab, page })
    if (q.trim()) params.set('q', q.trim())
    if (outcome) params.set('outcome', outcome)
    setLoading(true)
    try {
      setData(await api(`/leads?${params}`))
    } catch {
      // keep the current list
    } finally {
      setLoading(false)
    }
  }, [tab, page, q, outcome])

  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  useEffect(() => {
    api('/settings').then((s) => s.storeName && setStore(s.storeName)).catch(() => {})
  }, [])

  // the side panel loads the full record (which products still exist, for "Convert to order")
  async function openLead(l) {
    setOpen(l)
    try {
      const full = await api(`/leads/${l._id}`)
      setOpen((cur) => (cur && cur._id === l._id ? full : cur))
    } catch {
      // keep the row's data
    }
  }
  function contactSaved(updated) {
    setOpen((cur) => (cur && cur._id === updated._id ? { ...cur, ...updated, items: cur.items } : cur))
    load()
  }

  async function setStatus(lead, status) {
    try {
      const updated = await api(`/leads/${lead._id}/status`, { method: 'PATCH', body: { status } })
      if (open?._id === lead._id) setOpen({ ...open, status: updated.status })
      await load()
    } catch (e) {
      alert(e.message)
    }
  }

  async function remove(lead) {
    if (!confirm('Delete this lead?')) return
    try {
      await api(`/leads/${lead._id}`, { method: 'DELETE' })
      setOpen(null)
      await load()
    } catch (e) {
      alert(e.message)
    }
  }

  function chat(lead, lang) {
    const phone = lead.phone.replace(/\D/g, '')
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message(lead, lang, store))}`, '_blank', 'noopener')
    if (lead.status === 'new') setStatus(lead, 'contacted')
  }

  const actions = (l) => (
    <div className="flex flex-wrap gap-2">
      {l.status !== 'converted' && (
        <Link to={`/admin/leads/${l._id}/convert`} className={btn.dark} data-convert-lead><ShoppingBag size={15} aria-hidden="true" /> Convert to order</Link>
      )}
      <button onClick={() => chat(l, 'en')} className={btn.whatsapp}><WhatsAppIcon size={15} /> WhatsApp (English)</button>
      <button onClick={() => chat(l, 'ar')} className={btn.whatsapp}><WhatsAppIcon size={15} /> واتساب (عربي)</button>
      <a href={`tel:${l.phone}`} className={btn.ghost}><Phone size={15} /> Call</a>
      {!['ignored', 'converted'].includes(l.status) && <button onClick={() => setStatus(l, 'ignored')} className={btn.ghost}>Ignore</button>}
      {!['new', 'converted'].includes(l.status) && <button onClick={() => setStatus(l, 'new')} className={btn.ghost}>Back to follow-up</button>}
      <button onClick={() => remove(l)} className={btn.danger}><Trash2 size={14} /> Delete</button>
    </div>
  )

  return (
    <div>
      <PageHeader
        title="Unfinished orders"
        subtitle={'People who typed their phone number but did not place the order. A short, helpful WhatsApp often turns them into orders; "Convert to order" registers the order for them. Leads delete themselves 30 days after their last activity, and become "Ordered" automatically if they order.'}
      />

      <Toolbar>
        {TABS.map(([value, label]) => (
          <FilterChip key={value} active={tab === value} onClick={() => { setTab(value); setPage(1) }}
            count={value === 'new' ? data.newCount : 0} alert={value === 'new'}>
            {label}
          </FilterChip>
        ))}
        <label className="w-full sm:w-auto md:ms-auto">
          <span className="sr-only">Contact outcome</span>
          <select value={outcome} onChange={(e) => { setOutcome(e.target.value); setPage(1) }} data-outcome-filter
            className="h-10 w-full rounded-lg border bg-white px-3 text-sm outline-none focus:ring-2 focus:ring-gray-900 sm:w-auto">
            <option value="">Any contact result</option>
            <option value="none">Not contacted yet</option>
            {OUTCOMES.map(([v, l]) => <option key={v} value={v}>Contacted: {l}</option>)}
          </select>
        </label>
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1) }} placeholder="Name or phone" className="w-full md:w-64" />
      </Toolbar>

      <ListTable colSpan={6} loading={loading && data.items.length === 0} empty={data.items.length === 0 && 'Nothing here.'} minWidth="56rem"
        head={<><Th>Customer</Th><Th>Items</Th><Th>Area · last activity</Th><Th end>Total</Th><Th>Status</Th><Th end><span className="sr-only">WhatsApp</span></Th></>}>
        {data.items.map((l) => (
          <tr key={l._id} onClick={() => openLead(l)} className="cursor-pointer align-top hover:bg-gray-50">
            <td className="p-3">
              <div className="font-semibold">{l.name || 'No name yet'}</div>
              <div className="text-xs text-gray-500" dir="ltr">{l.phone}</div>
            </td>
            <td className="max-w-[18rem] p-3"><div className="line-clamp-2">{itemsText(l)}</div></td>
            <td className="p-3 text-gray-700">
              {l.area || '–'}
              <div className="text-xs text-gray-500">{ago(l.updatedAt)}</div>
              {(l.utm?.campaign || l.angle?.slug) && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {l.utm?.campaign && <Tag tone="muted">ad: {l.utm.campaign}</Tag>}
                  {l.angle?.slug && <Tag tone="muted">angle: {l.angle.slug}</Tag>}
                </div>
              )}
            </td>
            <td className="p-3 text-end font-semibold">{l.total !== undefined ? money(l.total) : '–'}</td>
            <td className="p-3">
              <Tag tone={TONE[l.status]}>{l.status}</Tag>
              {l.contact?.outcome && <div className="mt-1 text-xs text-gray-600">{outcomeLabel(l.contact.outcome)} · {ago(l.contact.at)}</div>}
              {l.converted?.orderNumber && <div className="mt-1 text-xs font-semibold">→ {l.converted.orderNumber}</div>}
            </td>
            <td className="whitespace-nowrap p-3 text-end" onClick={(e) => e.stopPropagation()}>
              {l.status !== 'converted' && (
                <Link to={`/admin/leads/${l._id}/convert`} aria-label={`Convert ${l.name || l.phone} to an order`} title="Convert to order"
                  className="me-1.5 inline-grid h-9 w-9 place-items-center rounded-full border bg-white text-ink hover:bg-gray-100"><ShoppingBag size={16} /></Link>
              )}
              <button onClick={() => chat(l, 'en')} aria-label={`WhatsApp ${l.name || l.phone}`} title="WhatsApp (English)"
                className="inline-grid h-9 w-9 place-items-center rounded-full bg-[#25D366] text-white hover:brightness-110">
                <WhatsAppIcon size={18} />
              </button>
            </td>
          </tr>
        ))}
      </ListTable>

      <Pager page={page} pages={data.pages} total={data.total} label="lead(s)" onPage={setPage} />

      <AnimatePresence>
        {open && (
          <SidePanel key={open._id} title={open.name || open.phone} onClose={() => setOpen(null)}>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Tag tone={TONE[open.status]}>{open.status}</Tag>
              {open.utm?.campaign && <Tag tone="muted">ad: {open.utm.campaign}</Tag>}
              {open.angle?.slug && <Tag tone="muted">angle: {open.angle.slug}</Tag>}
            </div>
            {open.converted?.orderNumber && (
              <div className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900" data-lead-converted>
                {open.status === 'converted' ? 'Converted' : 'Converted before'} to order{' '}
                <Link className="font-semibold underline" to={`/admin/orders?open=${idOf(open.converted.order)}`}>{open.converted.orderNumber}</Link>
                {open.converted.at && <> on {fmtDate(open.converted.at)}</>}{open.converted.by ? ` by ${open.converted.by}` : ''}.
              </div>
            )}
            {open.contact?.outcome && (
              <div className="mb-4 rounded-xl bg-gray-50 p-3 text-sm" data-lead-contact>
                <b>Contacted: {outcomeLabel(open.contact.outcome)}</b> · {fmtDate(open.contact.at)}{open.contact.by ? ` · ${open.contact.by}` : ''}
                {open.contact.note && <div className="mt-1 text-gray-700">{open.contact.note}</div>}
              </div>
            )}
            <dl className="mb-5 space-y-2 rounded-xl bg-gray-50 p-4 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Phone</dt><dd dir="ltr" className="font-semibold">{open.phone}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Area</dt><dd>{open.area || '–'}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Last activity</dt><dd>{fmtDate(open.updatedAt)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Cart total</dt><dd className="font-semibold">{open.total !== undefined ? money(open.total) : '–'}</dd></div>
            </dl>
            <h3 className="mb-2 font-semibold">Items</h3>
            <ul className="mb-5 divide-y text-sm">
              {open.items.map((i, idx) => (
                <li key={idx} className="py-2">{i.qty} × {i.name}{i.variantName ? ` (${i.variantName})` : ''}
                  {i.missing && <span className="ms-2 rounded bg-red-50 px-1.5 text-[11px] font-semibold text-red-700">product deleted</span>}
                  {i.inactive && <span className="ms-2 rounded bg-amber-50 px-1.5 text-[11px] font-semibold text-amber-800">switched off</span>}
                </li>
              ))}
            </ul>
            {open.status !== 'converted' && <ContactForm key={open._id} lead={open} onSaved={contactSaved} />}
            {actions(open)}
          </SidePanel>
        )}
      </AnimatePresence>
    </div>
  )
}
