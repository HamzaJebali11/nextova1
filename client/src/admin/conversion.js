// The conversion rate on every admin screen: the server computes it (server/src/utils/conversion.js, ONE definition);
// this file only remembers the "Include manual (WhatsApp) orders" switch and formats the number.
import { useSyncExternalStore } from 'react'
import { local } from '../lib/safeStorage.js'

export const MANUAL = [['whatsapp', 'WhatsApp'], ['messenger', 'Messenger'], ['instagram', 'Instagram'], ['phone', 'Phone'], ['other', 'Other']]
const KEY = 'nx_conv_sources'
const EXTRA = ['recovered', ...MANUAL.map(([k]) => k)]

// the remembered choice: { manual: true|false, off: [sources switched off] } (default: every source)
function parse(raw) {
  try {
    const v = JSON.parse(raw)
    return { manual: v?.manual !== false, off: Array.isArray(v?.off) ? v.off.filter((x) => EXTRA.includes(x)) : [] }
  } catch { return { manual: true, off: [] } }
}
const snapshot = () => { try { return local.get(KEY) || '' } catch { return '' } }
const subscribe = (cb) => {
  window.addEventListener('nx:conv-sources', cb)
  window.addEventListener('storage', cb) // another tab
  return () => { window.removeEventListener('nx:conv-sources', cb); window.removeEventListener('storage', cb) }
}

// the switch, remembered on this browser and shared by every card on every screen; `query` = the server's sources
export function useConvSources() {
  const state = parse(useSyncExternalStore(subscribe, snapshot, () => ''))
  const save = (next) => {
    try { local.set(KEY, JSON.stringify(next)) } catch { /* private mode: this page only */ }
    window.dispatchEvent(new Event('nx:conv-sources'))
  }
  const sources = state.manual ? ['website', ...EXTRA.filter((x) => !state.off.includes(x))] : ['website']
  return {
    manual: state.manual,
    off: state.off,
    setManual: (on) => save({ ...state, manual: on }),
    toggle: (k) => save({ ...state, off: state.off.includes(k) ? state.off.filter((x) => x !== k) : [...state.off, k] }),
    query: sources.length === EXTRA.length + 1 ? 'all' : sources.join(','),
  }
}

// the name and the info tooltip of the rate on every screen (English and Arabic)
export const RATE_NAME = 'Conversion rate (delivered)'
export const RATE_INFO = 'Delivered orders divided by unique visitors.'
export const RATE_INFO_AR = 'الطلبات المُسلَّمة مقسومة على عدد الزوار الفريدين.'
// "+ 7 orders not delivered yet (not counted)": open orders of the same days (never returned / failed / cancelled)
export const notDeliveredText = (n) => (n > 0 ? `+ ${n} order${n === 1 ? '' : 's'} not delivered yet (not counted)` : '')
export const notDeliveredTextAr = (n) => (n > 0 ? (n === 1 ? '+ طلب واحد لم يُسلَّم بعد (غير محسوب)' : `+ ${n} طلبات لم تُسلَّم بعد (غير محسوبة)`) : '')

// 12.5 -> "12.5%"; null -> "n/a" (no visitors); above 100 -> "100%+" (the real number goes in the tooltip)
export const rateLabel = (x) => (x === null || x === undefined ? 'n/a' : x > 100 ? '100%+' : `${x}%`)
export const rateTip = (x, orders, visitors) => (x === null || x === undefined
  ? 'No visitors in this period, so there is no rate.'
  : `${orders} delivered orders ÷ ${visitors} unique visitors = ${x}%.${x > 100 ? ' More delivered orders than visitors: WhatsApp or phone customers who never opened the site, or a low visitor count.' : ''}`)
