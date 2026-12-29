// INSIGHT ALERTS and the DAILY SUMMARY e-mail (Task 6c), run by jobs/scheduler.js every 5 minutes.
// Each situation is claimed once in JobRun (unique key), so nothing is sent twice, after a restart or with two
// servers. Nothing runs when everything is switched off. E-mails never contain customer phones or addresses;
// MAIL_DRY_RUN=1 (tests) only logs them.
import Order from '../orders/order.model.js'
import AdSpend from '../adspend/adspend.model.js'
import { JobRun } from '../system/system.models.js'
import InsightAlert from './insightAlert.model.js'
import { sendEmail, esc } from '../../utils/email.js'
import { profitReport } from '../../utils/reportData.js'
import { REAL_ADS } from '../../utils/realCost.js'
import { qToday, addDays, startOf } from '../analytics/charts.js'
import { _stockRows } from './insights.js'

async function claim(key) {
  try { await JobRun.create({ key }); return true } catch { return false } // the same situation was handled already
}

async function raise(settings, { key, kind, text, link }) {
  if (!(await claim(`insight:${key}`))) return false
  await InsightAlert.create({ key, kind, text, link }).catch(() => {})
  if (settings.insights?.alertEmail && settings.alerts?.email) {
    const r = await sendEmail({ to: settings.alerts.email, subject: `[${settings.storeName || 'Nextova'}] ${text}`, html: `<p>${esc(text)}</p><p>See Admin › Insights.</p>` })
    await JobRun.updateOne({ key: `insight:${key}` }, { result: r.sent ? 'sent' : r.reason })
  }
  return true
}

export async function checkAlerts(settings, now = Date.now()) {
  const ins = settings.insights || {}
  if (ins.alertsOn === false) return []
  const raised = []
  const today = qToday(now)
  // 1) failed-delivery rate of the last 7 days above the threshold (at least 5 finished orders)
  const since = new Date(now - 7 * 86400000)
  const [fin] = await Order.aggregate([
    { $match: { $or: [{ status: 'delivered', deliveredAt: { $gte: since } }, { status: 'returned', 'failure.at': { $gte: since } }] } },
    { $group: { _id: null, delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } }, failed: { $sum: { $cond: [{ $eq: ['$status', 'returned'] }, 1, 0] } } } },
  ])
  const finished = (fin?.delivered || 0) + (fin?.failed || 0)
  const rate = finished ? Math.round((fin.failed / finished) * 1000) / 10 : 0
  if (finished >= 5 && rate > (ins.failRate ?? 25)) {
    if (await raise(settings, { key: `failrate:${today}`, kind: 'failrate', text: `Failed deliveries at ${rate}% over the last 7 days (${fin.failed} of ${finished})`, link: '/admin/insights?tab=delivery' })) raised.push('failrate')
  }
  // 2) ad spend recorded for today but no website order in the last 24 hours
  const todayStart = startOf(today)
  const ads = await AdSpend.find({ startDate: { $lte: todayStart }, ...REAL_ADS }).select('startDate days amount').lean() // Round 19: real spend only
  const spendingToday = ads.some((a) => a.amount > 0 && new Date(a.startDate).getTime() + a.days * 86400000 > todayStart.getTime())
  if (spendingToday) {
    const orders = await Order.countDocuments({ source: 'website', createdAt: { $gte: new Date(now - 86400000) } })
    if (orders === 0 && (await raise(settings, { key: `adsnoorders:${today}`, kind: 'adsnoorders', text: 'Ads are running but no website order in the last 24 hours', link: '/admin/ads' }))) raised.push('adsnoorders')
  }
  // 3) a product sold out or with fewer than N days of stock left (once per product, situation and day)
  const rows = await _stockRows()
  for (const r of rows) {
    const out = r.stock <= 0
    if (!out && !(r.daysLeft !== null && r.daysLeft < (ins.stockDays ?? 3))) continue
    const state = out ? 'soldout' : 'low'
    const text = out ? `${r.name} is sold out` : `${r.name}: about ${r.daysLeft} day(s) of stock left (${r.stock} units)`
    if (await raise(settings, { key: `stock:${r.id}:${state}:${today}`, kind: 'stock', text, link: '/admin/insights?tab=stock' })) raised.push(`stock:${r.id}`)
  }
  return raised
}

// daily summary of YESTERDAY (Qatar), once a day after the chosen time; no phone numbers or addresses
export async function dailySummary(settings, now = Date.now()) {
  const ins = settings.insights || {}
  const to = settings.reportEmail?.to || settings.alerts?.email
  if (!ins.dailySummary || !to) return null
  const q = new Date(now + 3 * 3600000)
  const hhmm = `${String(q.getUTCHours()).padStart(2, '0')}:${String(q.getUTCMinutes()).padStart(2, '0')}`
  if (hhmm < (ins.dailyTime || '08:00')) return null
  const day = addDays(qToday(now), -1)
  if (!(await claim(`daily:${day}`))) return null
  const [r, placed] = await Promise.all([
    profitReport({ from: day, to: day }),
    Order.countDocuments({ createdAt: { $gte: startOf(day), $lt: startOf(qToday(now)) } }),
  ])
  const T = r.totals
  const html = `<h3>${esc(settings.storeName || 'Nextova')} yesterday (${esc(day)})</h3>
    <p>Orders placed: <b>${placed}</b><br/>Delivered revenue: <b>QAR ${T.revenue}</b> (${T.delivered} delivered)<br/>
    Ad spend: <b>QAR ${T.adSpend}</b><br/>Failed deliveries: <b>${T.failed}</b></p>`
  const res = await sendEmail({ to, subject: `${settings.storeName || 'Nextova'} daily summary ${day}`, html })
  await JobRun.updateOne({ key: `daily:${day}` }, { result: res.sent ? 'sent' : res.reason })
  return res
}
