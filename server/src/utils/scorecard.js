// PRODUCT SCORECARD (Round 18): the ONE place that holds the verdict rules, their thresholds and their validation.
// The Product scorecard page, the badge on the Product costs page and the Dashboard "Next actions" widget all get their
// verdict from verdictOf() below (through modules/scorecard/scorecard.js), so they can never disagree.
// Advice only: nothing here ever changes a product, a price, an ad or a stock.
//
// No money formula is written here. The numbers a verdict reads come from the existing shared functions:
//   batch (whole current batch, all time): utils/batch.js batchReport -> batchOf + trackerOf
//     profit per piece purchased = batch profit / units purchased      (trackerOf.profitPerPiece)
//     cost recovered %           = delivered revenue / full cost x 100 (trackerOf.recoveredPct)
//     average selling price      = delivered revenue / delivered pieces, else the current piece price (trackerOf.avgPrice)
//   range (the chosen dates): utils/reportData.js profitReport (the Reports numbers): delivered orders, failed / returned
//     orders, delivered pieces, delivered revenue, ad spend of the product
//   conversion: utils/conversion.js rateOf (the site definition)
import { httpError } from './httpError.js'

export const VERDICTS = ['stop', 'restock', 'scale', 'keep', 'add_cost'] // = the default sort priority
export const VERDICT_LABEL = {
  stop: { en: 'Stop', ar: 'أوقف' },
  restock: { en: 'Restock', ar: 'أعد التخزين' },
  scale: { en: 'Scale', ar: 'وسّع' },
  keep: { en: 'Keep testing', ar: 'تابع الاختبار' },
  add_cost: { en: 'Add purchase cost', ar: 'أضف تكلفة الشراء' },
}

// the thresholds: default, limits (validation) and whether a whole number is required
export const RULES = {
  stopSpendMultiple: { def: 2, min: 0.5, max: 20, int: false, en: 'Stop: ad spend at least this many times the price with 0 delivered orders' },
  returnRateStop: { def: 35, min: 1, max: 100, int: false, en: 'Stop: return rate above (%)' },
  minOrders: { def: 5, min: 1, max: 1000, int: true, en: 'Minimum orders for a judgement' },
  restockDays: { def: 7, min: 1, max: 365, int: true, en: 'Restock when days of stock left is at most' },
  returnRateOk: { def: 20, min: 1, max: 100, int: false, en: 'Scale: return rate at most (%)' },
  adCostShare: { def: 40, min: 1, max: 100, int: false, en: 'Scale: ad cost per order at most this share of the price (%)' },
}
export const DEFAULT_RULES = Object.freeze(Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, v.def])))

// the saved rules (Settings.scorecardRules), each missing / broken value replaced by its default
export function rulesOf(saved) {
  const out = {}
  for (const [k, spec] of Object.entries(RULES)) {
    const v = Number(saved?.[k])
    out[k] = Number.isFinite(v) && v >= spec.min && v <= spec.max && (!spec.int || Number.isInteger(v)) ? v : spec.def
  }
  return out
}

// STRICT validation of a save (PUT /settings/scorecard-rules): every rule, a plain number inside its limits
export function parseRules(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'Send the rules as an object')
  const unknown = Object.keys(body).filter((k) => !(k in RULES))
  if (unknown.length) throw httpError(400, `Unknown rule: ${unknown.join(', ')}`)
  const out = {}
  const errors = []
  for (const [k, spec] of Object.entries(RULES)) {
    const raw = body[k]
    const v = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(raw) ? Number(raw) : NaN
    if (!Number.isFinite(v)) errors.push(`${spec.en}: give a number`)
    else if (v < spec.min || v > spec.max) errors.push(`${spec.en}: between ${spec.min} and ${spec.max}`)
    else if (spec.int && !Number.isInteger(v)) errors.push(`${spec.en}: a whole number`)
    else out[k] = v
  }
  if (!errors.length && out.returnRateOk > out.returnRateStop) errors.push('The Scale return rate cannot be above the Stop return rate')
  if (errors.length) throw Object.assign(httpError(400, errors[0]), { errors })
  return out
}

// ---- numbers as written in a reason (Western digits in both languages, like the rest of the admin)
const fmt = (n, d = 0) => (Math.round(n * 10 ** d) / 10 ** d + 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d })
const qar = (n, d = 0) => `QAR ${fmt(n, d)}`
const qarAr = (n, d = 0) => `${fmt(n, d)} ر.ق`

// THE verdict of one product. m (all already computed by the shared functions; null = n/a):
//   noPurchase, price (current piece price), avgPrice, unitCost (base cost per piece of the batch), winner inputs
//   profitPerPiece, recoveredPct, and in the range: deliveredOrders, returnedOrders, closedOrders, returnRate (%),
//   adSpend, adPerOrder; stock (pieces, never below 0), daysLeft (null = no recent sales)
// First match wins: 0 add purchase cost, 1 stop (a / b / c), 2 restock, 3 scale, 4 keep testing (with its reason).
export function verdictOf(m, rulesIn) {
  const R = rulesOf(rulesIn)
  const out = (verdict, key, en, ar) => ({ verdict, key, reason: { en, ar } })
  // Round 19: only test-only purchases (no money spent): a reason of its own, the same verdict
  if (m.noPurchase && m.onlyTest) {
    return out('add_cost', 'only_test', 'Only test purchases recorded', 'لا توجد سوى مشتريات تجريبية مسجلة')
  }
  if (m.noPurchase) {
    return out('add_cost', 'no_purchase', 'No purchase recorded, so cost and profit cannot be judged', 'لا يوجد شراء مسجل، لذلك لا يمكن تقييم التكلفة والربح')
  }
  const delivered = m.deliveredOrders || 0
  const closed = m.closedOrders || 0
  const ret = m.returnRate // % or null
  const margin = (m.avgPrice || 0) - (m.unitCost || 0) // what one piece earns before ads
  const winner = (m.recoveredPct !== null && m.recoveredPct >= 100) || (m.profitPerPiece !== null && m.profitPerPiece > 0)
  // 1a: spend with nothing delivered
  if (delivered === 0 && m.adSpend > 0 && m.adSpend >= R.stopSpendMultiple * (m.price || 0)) {
    const times = m.price > 0 ? m.adSpend / m.price : null
    return out('stop', 'spend_no_orders',
      `Spent ${qar(m.adSpend, 2)}${times !== null ? ` (${fmt(times, 1)}x the price)` : ''} with 0 delivered orders`,
      `صرفت ${qarAr(m.adSpend, 2)}${times !== null ? ` (${fmt(times, 1)} ضعف السعر)` : ''} دون أي طلب مُسلَّم`)
  }
  // 1b: too many failed / returned orders
  if (closed >= R.minOrders && ret !== null && ret > R.returnRateStop) {
    return out('stop', 'returns',
      `Return rate is ${fmt(ret)}% (${m.returnedOrders} of ${closed} orders)`,
      `نسبة الإرجاع ${fmt(ret)}% (${m.returnedOrders} من ${closed} طلبات)`)
  }
  // 1c: ads cost more per order than a piece earns
  if (delivered >= R.minOrders && m.adPerOrder !== null && m.adPerOrder > margin) {
    return out('stop', 'ads_above_margin',
      `Ads cost ${qar(m.adPerOrder, 1)} per order, more than the ${qar(margin, 2)} you earn per piece`,
      `تكلفة الإعلانات ${qarAr(m.adPerOrder, 1)} لكل طلب، أكثر من ${qarAr(margin, 2)} التي تربحها في القطعة`)
  }
  // 2: a winner running out
  const low = m.stock <= 0 || (m.daysLeft !== null && m.daysLeft <= R.restockDays)
  if (low && winner) {
    return m.stock <= 0
      ? out('restock', 'out_of_stock', 'Winner and out of stock', 'منتج رابح ونفد من المخزون')
      : out('restock', 'low_stock', `Winner with about ${fmt(m.daysLeft)} days of stock left`, `منتج رابح والمخزون يكفي حوالي ${fmt(m.daysLeft)} أيام`)
  }
  // 3: scale
  const adOk = m.adPerOrder === null || m.adPerOrder <= (R.adCostShare / 100) * (m.avgPrice || 0)
  if (delivered >= R.minOrders && winner && ret !== null && ret <= R.returnRateOk && adOk) {
    const ads = m.adPerOrder === null ? 'no ads' : `ads ${qar(m.adPerOrder, 1)} per order`
    const adsAr = m.adPerOrder === null ? 'بدون إعلانات' : `الإعلانات ${qarAr(m.adPerOrder, 1)} لكل طلب`
    return out('scale', 'winner',
      `Recovered ${fmt(m.recoveredPct ?? 0)}%, returns ${fmt(ret)}%, ${ads}`,
      `تم استرداد ${fmt(m.recoveredPct ?? 0)}%، الإرجاع ${fmt(ret)}%، ${adsAr}`)
  }
  // 4: keep testing, with the reason
  if (delivered < R.minOrders) {
    return out('keep', 'not_enough_data', `Not enough data yet (${delivered} delivered orders)`, `لا توجد بيانات كافية بعد (${delivered} طلبات مُسلَّمة)`)
  }
  if (winner && ret !== null && ret > R.returnRateOk) {
    return out('keep', 'returns_high', `Profitable but returns are high (${fmt(ret)}%)`, `مربح لكن نسبة الإرجاع مرتفعة (${fmt(ret)}%)`)
  }
  if (winner) {
    const share = m.avgPrice > 0 && m.adPerOrder !== null ? m.adPerOrder / m.avgPrice * 100 : null
    return out('keep', 'ads_expensive',
      `Ads are expensive (${qar(m.adPerOrder ?? 0, 1)} per order${share !== null ? `, ${fmt(share)}% of the price` : ''})`,
      `الإعلانات مكلفة (${qarAr(m.adPerOrder ?? 0, 1)} لكل طلب${share !== null ? `، ${fmt(share)}% من السعر` : ''})`)
  }
  return out('keep', 'paying_back',
    `Still paying back (recovered ${m.recoveredPct === null ? 'n/a' : `${fmt(m.recoveredPct)}%`})`,
    `ما زال يسترد تكلفته (تم استرداد ${m.recoveredPct === null ? 'غير متاح' : `${fmt(m.recoveredPct)}%`})`)
}
