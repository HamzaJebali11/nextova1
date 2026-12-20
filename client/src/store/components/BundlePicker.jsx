import { useState } from 'react'
import { Check } from 'lucide-react'
import { bundlesFor } from '../../lib/pricing'
import { bundleName, optionSellable, piecesText, stockOf } from '../../lib/bundles'
import { comboOf, isOn, typeLabel, valueLabel, valuesOf } from '../../lib/options'
import { useStore } from '../storeContext'
import { Chips } from './VariantPicker'
import QtyStepper from './QtyStepper'

const r2 = (n) => Math.round(n * 100) / 100

// BUNDLE-ONLY products (product page): 1) the option (when the product has options), 2) the bundle cards of that
// option, 3) the number of bundles. Prices shown are the bundle prices you set; the server prices the order again.
// Descriptions and labels are rendered as text only (never HTML).
// onCountBlocked: + pressed at the bundle limit (the page shows the polite note); note: shown under the number
export default function BundlePicker({ product, types, variantName, onVariant, size, onSize, count, onCount, maxCount, alert, onCountBlocked, note }) {
  const { t, lang, pick, money } = useStore()
  const variants = product.variants || []
  const grouped = types.length > 0
  const variant = variants.find((v) => v.name === variantName) || null
  const needOption = variants.length > 0 && !variant

  // option types: the values chosen so far (a full set = one combination)
  const [vals, setVals] = useState(() => (grouped ? (variant ? valuesOf(variant.name) : types.map(() => null)) : []))
  function chooseValue(ti, value) {
    const next = [...vals]
    next[ti] = next[ti] === value ? null : value
    setVals(next)
    const combo = comboOf(product, next)
    onVariant(combo && optionSellable(product, combo) ? combo.name : '')
  }
  // a value is available when at least one sellable combination with it (and the other values chosen) exists
  const valueState = (ti, value) => {
    const ok = variants.some((v) => {
      const parts = valuesOf(v.name)
      return parts[ti] === value && vals.every((x, j) => j === ti || !x || parts[j] === x) && optionSellable(product, v)
    })
    return ok ? 'ok' : 'soldout'
  }

  const list = needOption ? [] : bundlesFor(product, variant)
  const stock = stockOf(product, variant)
  const compareAt = Number(variant?.compareAtPrice) > 0 ? Number(variant.compareAtPrice) : Number(product.compareAtPrice) || 0

  return (
    <div className="flex flex-col gap-4" data-bundle-picker>
      {/* 1. the option first: its bundles show below */}
      {grouped && types.map((ty, ti) => (
        <div key={ti}>
          <div className="mb-2 text-sm font-semibold">{typeLabel(ty, lang)}</div>
          <Chips label={typeLabel(ty, lang)} selected={vals[ti]}
            items={ty.values.map((v) => ({ key: v.en, label: valueLabel(ty, v.en, lang), image: v.image, state: valueState(ti, v.en) }))}
            onChoose={(x) => chooseValue(ti, x.key)} />
        </div>
      ))}
      {!grouped && variants.length > 0 && (
        <div>
          <Chips label={t('bundleChooseOption')} selected={variantName}
            items={variants.filter(isOn).map((v) => ({ key: v.name, label: v.name, image: v.image, state: optionSellable(product, v) ? 'ok' : 'soldout' }))}
            onChoose={(x) => { const v = variants.find((y) => y.name === x.key); if (v && optionSellable(product, v)) onVariant(x.key) }} />
        </div>
      )}

      {/* 2. the bundle cards */}
      <div>
        <div className="mb-2 text-sm font-semibold">{t('bundleTitle')}</div>
        {needOption ? (
          <p className={`rounded-2xl border border-dashed px-4 py-3 text-sm ${alert ? 'border-red-400 text-red-700' : 'border-gray-300 text-gray-600'}`} role={alert ? 'alert' : undefined}>
            {t('bundleChooseOption')}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2" role="radiogroup" aria-label={t('bundleTitle')}>
            {list.map((b) => {
              const avail = b.pieces <= stock
              const active = avail && b.qty === size
              const label = pick(b.badge)
              const old = compareAt > 0 ? r2(compareAt * b.pieces) : 0
              const save = old > b.price ? Math.round((1 - b.price / old) * 100) : 0
              return (
                <button key={b.qty} type="button" role="radio" aria-checked={active} disabled={!avail}
                  onClick={() => onSize(b.qty)} data-bundle-card={b.qty}
                  className={`glass relative flex min-h-[7.5rem] min-w-0 flex-col items-start gap-0.5 rounded-2xl px-3.5 py-3 text-start transition disabled:cursor-not-allowed disabled:opacity-50 ${active ? 'is-selected' : 'nx-lift'}`}>
                  {active && (
                    <span aria-hidden="true" className="absolute -top-2 start-3 grid h-5 w-5 place-items-center rounded-full bg-accent text-white">
                      <Check size={13} strokeWidth={3} />
                    </span>
                  )}
                  {label && (
                    <span className="absolute -top-2.5 end-2 max-w-[calc(100%-2.5rem)] truncate rounded-full bg-ink px-2 py-0.5 text-[11px] font-semibold text-white">{label}</span>
                  )}
                  <span className="text-[17px] font-bold leading-snug text-ink [overflow-wrap:anywhere]" dir="auto">{bundleName(b, pick, t)}</span>
                  <span className="text-sm text-gray-600">{piecesText(b.pieces, t)}</span>
                  <span className="mt-auto flex flex-wrap items-baseline gap-x-1.5 pt-1">
                    <span className="text-lg font-extrabold text-ink">{money(b.price)}</span>
                    {save > 0 && <s className="text-xs text-gray-500">{money(old)}</s>}
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    {b.pieces > 1 && <span className="text-xs text-gray-500">{t('bundlePerPiece').replace('{amt}', money(r2(b.price / b.pieces)))}</span>}
                    {save > 0 && <span className="rounded-md bg-accent px-1.5 py-0.5 text-[11px] font-bold text-white">{t('bundleSave').replace('{n}', save)}</span>}
                  </span>
                  {!avail && <span className="text-xs font-semibold text-red-700">{t('bundleOut')}</span>}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* 3. the number of bundles */}
      {!needOption && list.some((b) => b.qty === size && b.pieces <= stock) && (
        <div className="flex flex-wrap items-center justify-between gap-3" data-bundle-count>
          <span className="text-sm font-semibold" id="nx-bundle-count">{t('bundleCount')}</span>
          <QtyStepper value={count} onChange={onCount} max={maxCount} onBlocked={count >= maxCount ? onCountBlocked : undefined} />
        </div>
      )}
      {note}
    </div>
  )
}
