import { useId } from 'react'
import { Check } from 'lucide-react'
import { optimizeImg } from '../../lib/image'
import { addonMax, addonPictures, addonSoldOut, declineLabelOf, isMust } from '../../lib/addons'
import { useStore } from '../storeContext'
import QtyStepper from './QtyStepper'

// Paid add-ons on the product page. choice = { addonId: qty (with) | 'no' (without) }.
// - "Customer must choose": two equal cards, nothing pre-selected ("With <name> + QAR 30" / "Without <name>").
// - otherwise: the optional tick box, unticked by default (as before).
// Places for the stepper and the message are kept, so choosing never moves the page.
export default function AddonPicker({ addons, choice, onChange, productTotal, alert = false, showTotal = true, extraTotal = 0 }) {
  const { t } = useStore()
  if (!addons.length) return null
  const set = (id, v) => {
    const next = { ...choice }
    if (v === 'no' || v > 0) next[id] = v
    else delete next[id]
    onChange(next)
  }
  const must = addons.filter(isMust)
  const optional = addons.filter((a) => !isMust(a))
  return (
    <div className="flex flex-col gap-3" data-addons>
      {must.map((a) => <MustChoose key={a._id} a={a} value={choice[a._id]} set={set} alert={alert && choice[a._id] === undefined} />)}
      {optional.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold">{t('addonsTitle')}</legend>
          {optional.map((a) => <Optional key={a._id} a={a} qty={typeof choice[a._id] === 'number' ? choice[a._id] : 0} set={set} />)}
        </fieldset>
      )}
      {showTotal && <AddonTotal productTotal={productTotal} extra={extraTotal} />}
    </div>
  )
}

// product total with the extras: always one line high, so choosing never moves the buttons below
export function AddonTotal({ productTotal, extra }) {
  const { t, money } = useStore()
  return (
    <p className="min-h-5 text-sm text-gray-700" aria-live="polite" data-addons-total>
      {extra > 0 && t('withExtras').replace('{base}', money(productTotal)).replace('{extra}', money(extra))
        .replace('{total}', money(Math.round((productTotal + extra) * 100) / 100))}
    </p>
  )
}

function MustChoose({ a, value, set, alert }) {
  const { t, pick, money, lang } = useStore()
  const titleId = useId()
  const msgId = useId()
  const name = pick(a.name)
  const desc = pick(a.description)
  const max = addonMax(a)
  const yes = typeof value === 'number' && value > 0
  const no = value === 'no'
  const pic = addonPictures(a)[0]
  const card = (on) => `glass relative flex h-full min-h-11 cursor-pointer flex-col gap-1.5 rounded-2xl p-3 transition ${on ? 'ring-2 ring-accent' : ''} has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent`
  const dot = (on) => (
    <span aria-hidden="true" className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${on ? 'border-accent bg-accent text-white' : 'border-gray-400 bg-white'}`}>
      {on && <Check size={12} strokeWidth={3.5} />}
    </span>
  )
  return (
    <div role="radiogroup" aria-labelledby={titleId} aria-describedby={msgId} data-addon-group={a._id}
      className={`-m-1 rounded-3xl p-1 transition ${alert ? 'ring-2 ring-accent ring-offset-2' : ''}`}>
      <div id={titleId} className="mb-2 text-sm font-semibold">{t('addonChooseTitle').replace('{name}', name)}</div>
      <div className="grid grid-cols-2 gap-2">
        <label className={card(yes)} data-addon-with>
          <input type="radio" name={`addon-${a._id}`} className="sr-only" checked={yes} onChange={() => set(a._id, 1)} />
          <span className="flex items-start gap-2">
            {dot(yes)}
            <span className="text-sm font-semibold">{t('addonWith').replace('{name}', name)}</span>
          </span>
          {(pic || desc) && (
            <span className="flex items-start gap-2">
              {pic && <img src={optimizeImg(pic, 120)} alt="" width={44} height={44} loading="lazy" className="h-11 w-11 shrink-0 rounded-xl bg-quiet object-cover" />}
              {desc && <span className="text-xs text-gray-600">{desc}</span>}
            </span>
          )}
          <span className={`mt-auto text-sm font-bold ${yes ? 'text-accent' : 'text-ink'}`}>+ {money(a.price)}</span>
        </label>
        <label className={card(no)} data-addon-without>
          <input type="radio" name={`addon-${a._id}`} className="sr-only" checked={no} onChange={() => set(a._id, 'no')} />
          <span className="flex items-start gap-2">
            {dot(no)}
            <span className="text-sm font-semibold">{declineLabelOf(a, lang)}</span>
          </span>
        </label>
      </div>
      {max > 1 && (
        <div className={`mt-2 ${yes ? '' : 'invisible'}`} aria-hidden={!yes}>
          <QtyStepper value={yes ? value : 1} max={max} onChange={(q) => set(a._id, q)} />
        </div>
      )}
      {/* the message text is always there (hidden until needed), so it keeps its height: choosing never moves the page */}
      <p id={msgId} role={alert ? 'alert' : undefined} aria-hidden={!alert} className={`mt-1 text-sm font-semibold text-red-700 ${alert ? '' : 'invisible'}`} data-addon-msg>
        {t('addonChooseMsg').replace('{name}', name)}
      </p>
    </div>
  )
}

function Optional({ a, qty, set }) {
  const { t, pick, money } = useStore()
  const out = addonSoldOut(a)
  const max = addonMax(a)
  const on = qty > 0 && !out
  const name = pick(a.name)
  const desc = pick(a.description)
  const pic = addonPictures(a)[0]
  return (
    <div data-addon={a._id}
      className={`glass flex flex-wrap items-center gap-3 rounded-2xl p-3 transition ${on ? 'ring-2 ring-accent' : ''} ${out ? 'opacity-60' : ''}`}>
      <label className={`flex min-h-11 min-w-0 flex-1 items-center gap-3 ${out ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
        <input type="checkbox" className="peer sr-only" checked={on} disabled={out}
          onChange={(e) => set(a._id, e.target.checked ? 1 : 0)} />
        <span aria-hidden="true"
          className={`grid h-6 w-6 shrink-0 place-items-center rounded-md border-2 transition peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 ${on ? 'border-accent bg-accent text-white' : 'border-gray-400 bg-white'}`}>
          {on && <Check size={16} strokeWidth={3} />}
        </span>
        {pic && (
          <img src={optimizeImg(pic, 120)} alt="" width={48} height={48} loading="lazy"
            className="h-12 w-12 shrink-0 rounded-xl bg-quiet object-cover" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{name}</span>
          {desc && <span className="block text-xs text-gray-600">{desc}</span>}
          {out && <span className="mt-0.5 block text-xs font-semibold text-red-700">{t('addonSoldOut')}</span>}
        </span>
        <span className={`shrink-0 text-sm font-bold ${on ? 'text-accent' : 'text-ink'}`} dir="ltr">+ {money(a.price)}</span>
      </label>
      {max > 1 && !out && (
        <div className={on ? '' : 'invisible'} aria-hidden={!on}>
          <QtyStepper value={Math.max(1, qty)} max={max} onChange={(q) => set(a._id, q)} />
        </div>
      )}
    </div>
  )
}
