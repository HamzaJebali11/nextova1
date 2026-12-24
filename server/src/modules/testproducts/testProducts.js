import mongoose from 'mongoose'
import Product from '../products/product.model.js'
import Settings from '../settings/settings.model.js'
import Order from '../orders/order.model.js'
import Lead from '../leads/lead.model.js'
import Review from '../reviews/review.model.js'
import Alert from '../alerts/alert.model.js'
import AdSpend from '../adspend/adspend.model.js'
import Plan from '../plans/plan.model.js'
import Category from '../categories/category.model.js'
import AuditLog from '../system/audit.model.js'
import { httpError } from '../../utils/httpError.js'
import { visibilityChanged } from '../../utils/visibility.js'
import { assetOf, productMedia, removeAssets } from '../../utils/cloudinary.js'
import { weeklyState } from '../adspend/weekly.js'
import {
  SLOTS, testSettings, weekOf, weekLabel, weekCode, dayOfWeek, blueDot, visibilityOf, flagsFor, slotsOf,
  canDelete, deleteOrArchive, historyLine,
} from '../../utils/testWeek.js'

// WEEKLY TEST PRODUCTS: the card data (one aggregation), the actions (small, idempotent, checked inside the database
// update so two clicks or two tabs cannot clash) and the cleanup of "Not winning" products after the restore window.

const DAY = 24 * 60 * 60 * 1000
export const TEST_FIELDS = '+isTest +testWeekStart +testAddedAt +testFrom +adsRunning +adsRunningAt +testResult +testResultAt +testResultBy +prevVisibility'
const site = () => (process.env.SITE_URL || (process.env.CLIENT_URL || '').split(',')[0] || '').trim().replace(/\/+$/, '')

const settingsNow = async () => testSettings(await Settings.findOne({ key: 'main' }).select('testWeekStartsOn testBlueDotDay testResultReminderDays testRestoreDays').lean())

// one row of the card (only what the admin needs; never costs)
const ROW = {
  name: 1, slug: 1, isActive: 1, adsOnly: 1, lifecycle: 1, deleteAfter: 1, archivedAt: 1, createdAt: 1,
  isTest: 1, testWeekStart: 1, testAddedAt: 1, testFrom: 1, adsRunning: 1, adsRunningAt: 1, testResult: 1, testResultAt: 1,
  image: { $arrayElemAt: ['$images.url', 0] },
}
function rowView(p, code) {
  const slug = encodeURIComponent(p.slug || '')
  const q = new URLSearchParams({ utm_source: 'meta', utm_medium: 'paid', utm_campaign: `test-${p.slug || ''}`.slice(0, 120), utm_content: `week-${code}` })
  return {
    id: String(p._id),
    name: p.name?.en || p.name?.ar || '(no name)',
    image: p.image || '',
    slug: p.slug,
    visibility: visibilityOf(p),
    adsRunning: p.adsRunning === true,
    adsRunningAt: p.adsRunningAt || null,
    result: p.testResult || null,
    resultAt: p.testResultAt || null,
    deleteAfter: p.deleteAfter || null,
    addedAt: p.testAddedAt || p.createdAt || null,
    from: p.testFrom === 'catalog' ? 'catalog' : 'new',
    pagePath: `/product/${slug}`,
    adPath: `/product/${slug}?${q}`,
  }
}

// ---------------------------------------------------------------- the card
export async function cardData(now = Date.now()) {
  const cfg = await settingsNow()
  const week = weekOf(now, cfg.weekStartsOn)
  const code = weekCode(week.start)
  const remindBefore = new Date(now - cfg.reminderDays * DAY)
  const histFrom = new Date(week.start.getTime() - 12 * 7 * DAY)

  // ONE aggregation: the test products (index isTest + testWeekStart + adsRunning) and the audit entries of test
  // products deleted for good or chosen again in a later week (so the history still counts their week, and a slot whose
  // product was deleted this week says "Product removed")
  const [r] = await Product.aggregate([
    { $match: { isTest: true } },
    { $project: ROW },
    { $unionWith: { coll: AuditLog.collection.name, pipeline: [
      { $match: { action: { $in: ['product.deleted', 'product.retested'] }, testWeekStart: { $gte: histFrom, $lte: week.start } } },
      { $project: { _id: 0, fromAudit: { $literal: true }, action: 1, name: 1, at: 1, testWeekStart: 1, adsRunning: 1 } },
    ] } },
    { $facet: {
      // this week's products still in the store (an archived one has left its slot)
      week: [{ $match: { fromAudit: { $ne: true }, testWeekStart: week.start, lifecycle: { $ne: 'archived' } } }],
      // this week's products deleted or archived since: their slot says "Product removed" (until it is filled again)
      removed: [
        { $match: { testWeekStart: week.start, $or: [{ fromAudit: true, action: 'product.deleted' }, { fromAudit: { $ne: true }, lifecycle: 'archived' }] } },
        { $sort: { at: 1, archivedAt: 1 } },
        { $limit: SLOTS },
        { $project: { name: 1 } },
      ],
      waiting: [
        { $match: { fromAudit: { $ne: true }, testWeekStart: { $lt: week.start }, adsRunning: true, testResult: { $exists: false }, lifecycle: { $exists: false }, adsRunningAt: { $lte: remindBefore } } },
        { $sort: { adsRunningAt: 1, _id: 1 } },
        { $limit: 5 },
      ],
      waitingTotal: [
        { $match: { fromAudit: { $ne: true }, testWeekStart: { $lt: week.start }, adsRunning: true, testResult: { $exists: false }, lifecycle: { $exists: false }, adsRunningAt: { $lte: remindBefore } } },
        { $count: 'n' },
      ],
      history: [
        { $match: { testWeekStart: { $gte: histFrom, $lt: week.start }, adsRunning: true } },
        { $group: { _id: '$testWeekStart', n: { $sum: 1 } } },
      ],
    } },
  ])

  const { slots, extras } = slotsOf(r.week)
  const view = (p) => rowView(p, code)
  const filled = slots.filter(Boolean)
  // the empty slots (always after the filled ones) show "Product removed" for this week's removed products
  const gone = r.removed.map((x) => String((typeof x.name === 'string' ? x.name : x.name?.en || x.name?.ar) || '').slice(0, 300))
  const slotViews = slots.map((p) => (p ? view(p) : null))
  for (let i = 0, k = 0; i < slotViews.length && k < gone.length; i++) if (!slotViews[i]) slotViews[i] = { removed: true, name: gone[k++] }
  const running = filled.filter((p) => p.adsRunning === true).length
  const weeks = new Map(r.history.map((h) => [new Date(h._id).getTime(), h.n]))
  // the last results (history line) and the weekly ad spend reminder (second tab of the "Weekly routine" card)
  const [results, adSpend] = await Promise.all([
    Product.find({ isTest: true, testResult: { $exists: true } }).sort({ testResultAt: -1, _id: -1 }).limit(5)
      .select('name +testResult +testResultAt').lean(),
    weeklyState(now),
  ])
  return {
    now: new Date(now),
    week: {
      start: week.start, end: week.end, next: week.next, label: weekLabel(week.start), code,
      day: dayOfWeek(now, cfg.weekStartsOn),
      blueDot: blueDot(now, running, cfg),
    },
    settings: cfg,
    added: filled.length,
    running,
    allRunning: running >= SLOTS,
    slots: slotViews,
    extras: extras.map(view),
    waiting: {
      total: r.waitingTotal[0]?.n || 0,
      items: r.waiting.map((p) => ({ ...view(p), days: Math.floor((now - new Date(p.adsRunningAt).getTime()) / DAY) })),
    },
    history: historyLine(weeks, week.start, 12),
    results: results.map((p) => ({ id: String(p._id), name: p.name?.en || p.name?.ar || '(no name)', result: p.testResult, at: p.testResultAt || null })),
    // every slot filled and decided (Winner / Not winning): the card may fold to one line once ad spend is saved too
    resolved: slots.every((p) => p && (p.testResult === 'win' || p.testResult === 'lose')),
    adSpend,
    site: site(),
  }
}

// ---------------------------------------------------------------- actions
const oid = (id) => {
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id)) throw httpError(400, 'Invalid product')
  return new mongoose.Types.ObjectId(id)
}
async function load(id) {
  const p = await Product.findById(id).select(`${TEST_FIELDS} name slug isActive adsOnly lifecycle deleteAfter`).lean()
  if (!p) throw httpError(404, 'Product not found')
  return p
}
const mustBeTest = (p) => { if (p.isTest !== true) throw httpError(409, 'This product is not a weekly test product') }
// the update only happens when the product is still in the state checked (a second click finds it changed)
async function guarded(filter, update) {
  const r = await Product.updateOne(filter, update, { runValidators: true })
  return r.modifiedCount === 1
}
const done = (changed) => { if (changed) visibilityChanged(); return { ok: true, changed } }
const who = (admin) => String(admin?.name || admin?.email || 'admin').slice(0, 120)

// "Ads running" ticked (on) or unticked (off, only while there is no result)
export async function setAds(rawId, on, now = Date.now()) {
  const _id = oid(rawId)
  const p = await load(_id)
  mustBeTest(p)
  if (p.lifecycle || p.testResult) {
    if (on && p.adsRunning) return done(false)
    throw httpError(409, 'This product already has a result: "Ads running" cannot change any more')
  }
  if (on) {
    if (p.adsRunning) return done(false)
    return done(await guarded({ _id, isTest: true, testResult: { $exists: false }, lifecycle: { $exists: false }, adsRunning: { $ne: true } },
      { $set: { adsRunning: true, adsRunningAt: new Date(now) } }))
  }
  if (!p.adsRunning) return done(false)
  return done(await guarded({ _id, isTest: true, testResult: { $exists: false }, lifecycle: { $exists: false }, adsRunning: true },
    { $unset: { adsRunning: 1, adsRunningAt: 1 } }))
}

// "Winner": visible everywhere; the previous visibility is kept for one Undo
export async function markWin(rawId, admin, now = Date.now()) {
  const _id = oid(rawId)
  const p = await load(_id)
  mustBeTest(p)
  if (p.testResult === 'win') return done(false)
  if (p.testResult || p.lifecycle) throw httpError(409, 'This product is marked "Not winning": restore it first')
  if (!p.adsRunning) throw httpError(409, 'Tick "Ads running" first')
  return done(await guarded(
    { _id, isTest: true, adsRunning: true, testResult: { $exists: false }, lifecycle: { $exists: false } },
    { $set: { testResult: 'win', testResultAt: new Date(now), testResultBy: who(admin), prevVisibility: visibilityOf(p), isActive: true }, $unset: { adsOnly: 1 } },
  ))
}

// a mis-tap: Winner undone (the previous visibility comes back, the result is cleared)
export async function undoWin(rawId) {
  const _id = oid(rawId)
  const p = await load(_id)
  mustBeTest(p)
  if (p.testResult !== 'win') return done(false)
  const prev = p.prevVisibility || 'ads'
  const flags = flagsFor(prev)
  return done(await guarded(
    { _id, isTest: true, testResult: 'win', lifecycle: { $exists: false } },
    { $set: flags, $unset: { testResult: 1, testResultAt: 1, testResultBy: 1, prevVisibility: 1, ...(flags.adsOnly ? {} : { adsOnly: 1 }) } },
  ))
}

// "Not winning" (after the confirmation): hidden at once, deleted (or archived) after the restore window
export async function markLose(rawId, admin, now = Date.now()) {
  const _id = oid(rawId)
  const p = await load(_id)
  mustBeTest(p)
  if (p.testResult === 'lose' && p.lifecycle === 'pending_delete') return done(false)
  if (p.testResult === 'win') throw httpError(409, 'A winner cannot be deleted: undo "Winner" first')
  if (p.testResult || p.lifecycle) throw httpError(409, 'This product cannot be changed any more')
  if (!p.adsRunning) throw httpError(409, 'Tick "Ads running" first')
  const { restoreDays } = await settingsNow()
  return done(await guarded(
    { _id, isTest: true, adsRunning: true, testResult: { $exists: false }, lifecycle: { $exists: false } },
    { $set: {
      testResult: 'lose', testResultAt: new Date(now), testResultBy: who(admin), prevVisibility: visibilityOf(p),
      lifecycle: 'pending_delete', deleteAfter: new Date(now + restoreDays * DAY), isActive: false,
    } },
  ))
}

// Restore (until deleteAfter): the previous visibility comes back, the result and the date are cleared
export async function restore(rawId, now = Date.now()) {
  const _id = oid(rawId)
  const p = await load(_id)
  mustBeTest(p)
  if (!p.lifecycle && p.testResult !== 'lose') return done(false)
  if (p.lifecycle !== 'pending_delete' || !(new Date(p.deleteAfter).getTime() > now)) throw httpError(409, 'The restore window has ended')
  const flags = flagsFor(p.prevVisibility || 'ads')
  return done(await guarded(
    { _id, isTest: true, testResult: 'lose', lifecycle: 'pending_delete', deleteAfter: { $gt: new Date(now) } },
    { $set: flags, $unset: { testResult: 1, testResultAt: 1, testResultBy: 1, prevVisibility: 1, lifecycle: 1, deleteAfter: 1, ...(flags.adsOnly ? {} : { adsOnly: 1 }) } },
  ))
}

// the product form's "New test product" switch: one of this week's test products. Its visibility does not change.
// (The card's "Choose from catalog" uses choose() below, which also allows a retest.)
export async function attach(rawId, now = Date.now()) {
  const _id = oid(rawId)
  const p = await load(_id)
  const { weekStartsOn } = await settingsNow()
  const ws = weekOf(now, weekStartsOn).start
  if (p.lifecycle) throw httpError(409, 'This product is deleted or archived')
  if (p.isTest) {
    if (p.testWeekStart && new Date(p.testWeekStart).getTime() === ws.getTime()) return done(false)
    throw httpError(409, 'This product was already tested in an earlier week')
  }
  return done(await guarded(
    { _id, isTest: { $ne: true }, lifecycle: { $exists: false } },
    { $set: { isTest: true, testWeekStart: ws, testAddedAt: new Date(now) }, $unset: { testFrom: 1, adsRunning: 1, adsRunningAt: 1, testResult: 1, testResultAt: 1, testResultBy: 1, prevVisibility: 1 } },
  ))
}

// the form's switch turned off on a test product (a mistake): only while there is no result
export async function detach(rawId) {
  const _id = oid(rawId)
  const p = await load(_id)
  if (!p.isTest) return done(false)
  if (p.testResult || p.lifecycle) throw httpError(409, 'This test product has a result: it stays a test product')
  return done(await guarded(
    { _id, isTest: true, testResult: { $exists: false }, lifecycle: { $exists: false } },
    { $unset: { isTest: 1, testWeekStart: 1, testAddedAt: 1, testFrom: 1, adsRunning: 1, adsRunningAt: 1, prevVisibility: 1 } },
  ))
}

// "Choose from catalog": the products that can take an empty slot this week. NOT listed: products already in this
// week's slots, archived products, products pending deletion and products whose last test was "Not winning".
// Winners and products tested in an earlier week ARE listed (a retest), with their last test.
export const CATALOG_PAGE = 20
const VIS_CATALOG = (p) => (p.isActive === false ? 'draft' : p.adsOnly === true ? 'ads' : 'visible')
const escapeRx = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function catalogFilter(ws, text) {
  const filter = { lifecycle: { $exists: false }, testResult: { $ne: 'lose' }, $nor: [{ isTest: true, testWeekStart: ws }] }
  if (text) {
    const rx = new RegExp(escapeRx(text), 'i') // a literal, case-insensitive search: no regex or operator from the admin
    filter.$or = [{ 'name.en': rx }, { 'name.ar': rx }]
  }
  return filter
}
export async function catalog({ q = '', page = 1 } = {}, now = Date.now()) {
  const { weekStartsOn } = await settingsNow()
  const ws = weekOf(now, weekStartsOn).start
  const text = String(q).trim().slice(0, 100)
  const filter = catalogFilter(ws, text)
  const [list, total] = await Promise.all([
    Product.find(filter).select('+isTest +testWeekStart +testResult name images isActive adsOnly')
      .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * CATALOG_PAGE).limit(CATALOG_PAGE).lean(),
    Product.countDocuments(filter),
  ])
  const items = list.map((p) => {
    const tested = p.isTest === true && p.testWeekStart
    return {
      id: String(p._id),
      name: p.name?.en || p.name?.ar || '(no name)',
      image: p.images?.[0]?.url || '',
      visibility: VIS_CATALOG(p),
      lastTest: tested
        ? { weekStart: p.testWeekStart, weeksAgo: Math.max(0, Math.round((ws - new Date(p.testWeekStart).getTime()) / (7 * DAY))), winner: p.testResult === 'win' }
        : null,
    }
  })
  return { items, page, pageSize: CATALOG_PAGE, total, pages: Math.max(1, Math.ceil(total / CATALOG_PAGE)), hasMore: page * CATALOG_PAGE < total }
}

export const ALREADY = 'This product is already in one of this week\'s slots.'
// one product from the catalog takes an empty slot. ONE conditional database update: two clicks, two tabs or two
// admins choosing the same product at once give ONE slot; the second gets 409 with a clear message. Its visibility
// does not change. A winner needs the confirmation (retest: true) and only then loses its old result.
export async function choose(rawId, { retest = false } = {}, admin, now = Date.now()) {
  const _id = oid(rawId)
  const p = await load(_id)
  const { weekStartsOn } = await settingsNow()
  const ws = weekOf(now, weekStartsOn).start
  const inWeek = (x) => x.isTest === true && x.testWeekStart && new Date(x.testWeekStart).getTime() === ws.getTime()
  if (inWeek(p)) throw httpError(409, ALREADY)
  if (p.lifecycle) throw httpError(409, 'This product is archived or waiting for deletion: it cannot be tested.')
  if (p.testResult === 'lose') throw httpError(409, 'This product did not win its last test: it cannot be chosen.')
  if (p.testResult === 'win' && retest !== true) throw httpError(409, 'This product already won a test. Confirm to test it again.')
  const changed = await guarded(
    { _id, lifecycle: { $exists: false }, testResult: retest === true ? { $ne: 'lose' } : { $exists: false }, $nor: [{ isTest: true, testWeekStart: ws }] },
    { $set: { isTest: true, testWeekStart: ws, testAddedAt: new Date(now), testFrom: 'catalog' },
      $unset: { adsRunning: 1, adsRunningAt: 1, testResult: 1, testResultAt: 1, testResultBy: 1, prevVisibility: 1 } },
  )
  if (!changed) {
    const again = await load(_id)
    if (inWeek(again)) throw httpError(409, ALREADY)
    throw httpError(409, 'This product changed in the meantime. The list is refreshed: try again.')
  }
  // a retest: the earlier week keeps its count in the history (the product now belongs to this week)
  if (p.isTest === true && p.testWeekStart) {
    await AuditLog.create({
      action: 'product.retested', by: who(admin), product: _id, name: p.name?.en || p.name?.ar || '', slug: p.slug,
      testWeekStart: p.testWeekStart, adsRunning: p.adsRunning === true, ...(p.testResult ? { result: p.testResult } : {}),
    })
  }
  return done(true)
}

// a test product deleted from the Products page (the bin): an audit entry, so its week keeps its count in the history
// and its slot says "Product removed". Not a test product = nothing written.
export async function auditDeleted(doc, admin) {
  if (!doc || doc.isTest !== true) return
  await AuditLog.create({
    action: 'product.deleted', by: who(admin), confirmedBy: who(admin), product: doc._id, name: doc.name?.en || doc.name?.ar || '', slug: doc.slug,
    testWeekStart: doc.testWeekStart, adsRunning: doc.adsRunning === true, ...(doc.testResult ? { result: doc.testResult } : {}),
  })
}

// ---------------------------------------------------------------- cleanup after the restore window
// what still refers to a product (any of these = archive, never delete)
export async function historyOf(id) {
  const [orders, leads, reviews, waitingList, adSpend, plans, giftOf, hero] = await Promise.all([
    Order.countDocuments({ $or: [{ 'items.product': id }, { 'angle.product': id }] }),
    Lead.countDocuments({ $or: [{ 'items.product': id }, { 'angle.product': id }] }),
    Review.countDocuments({ product: id }),
    Alert.countDocuments({ product: id }),
    AdSpend.countDocuments({ product: id }),
    Plan.countDocuments({ product: id }),
    Product.countDocuments({ _id: { $ne: id }, 'freeGift.product': id }),
    Settings.countDocuments({ 'hero.products': id }),
  ])
  return { orders, leads, reviews, waitingList, adSpend, plans, giftOf, hero }
}

// a picture is removed only when no other product, category or the logo uses the same file
async function usedElsewhere(id, url) {
  const or = ['images.url', 'variants.image', 'optionTypes.values.image', 'addons.image', 'addons.images', 'angles.image', 'descriptionImages.en.url', 'descriptionImages.ar.url', 'video.url']
    .map((k) => ({ [k]: url }))
  const [p, c, s] = await Promise.all([
    Product.exists({ _id: { $ne: id }, $or: or }),
    Category.exists({ 'image.url': url }),
    Settings.exists({ logoUrl: url }),
  ])
  return !!(p || c || s)
}

const STUCK = 10 * 60 * 1000 // a cleanup that stopped half way (server restart) is taken over after 10 minutes
let busy = false
let lastLazy = 0

async function finish(p, now) {
  if (!canDelete(p, now)) { // never happens (the claim below checks the same), but never delete on a doubt
    await Product.updateOne({ _id: p._id, lifecycle: 'deleting' }, { $set: { lifecycle: 'pending_delete' }, $unset: { deletingAt: 1 } })
    return { id: String(p._id), action: 'skipped' }
  }
  const counts = await historyOf(p._id)
  const base = {
    by: 'cleanup', confirmedBy: p.testResultBy, product: p._id, name: p.name?.en || p.name?.ar || '', slug: p.slug,
    testWeekStart: p.testWeekStart, adsRunning: p.adsRunning === true, counts,
  }
  if (deleteOrArchive(counts) === 'archive') {
    const ok = await guarded({ _id: p._id, lifecycle: 'deleting' }, { $set: { lifecycle: 'archived', archivedAt: new Date(now), isActive: false }, $unset: { deletingAt: 1, deleteAfter: 1 } })
    if (ok) await AuditLog.create({ action: 'product.archived', ...base })
    return { id: String(p._id), action: ok ? 'archived' : 'skipped' }
  }
  // pictures: only this store's own uploads, and only those no other product / category / logo uses
  const urls = productMedia(p)
  const assets = []
  let kept = 0
  for (const u of urls) {
    const a = assetOf(u)
    if (!a || await usedElsewhere(p._id, u)) { kept++; continue }
    assets.push(a)
  }
  const del = await Product.deleteOne({ _id: p._id, isTest: true, testResult: 'lose', lifecycle: 'deleting' })
  if (del.deletedCount !== 1) return { id: String(p._id), action: 'skipped' }
  const pics = await removeAssets(assets)
  await AuditLog.create({ action: 'product.deleted', ...base, pictures: { removed: pics.removed, kept, failed: pics.failed } })
  return { id: String(p._id), action: 'deleted', pictures: { ...pics, kept, planned: assets.length } }
}

// every product whose restore window ended: archived or deleted. Safe to run twice at the same time: each product is
// claimed by ONE run (lifecycle pending_delete -> deleting in one database update).
export async function cleanupDue(now = Date.now()) {
  if (busy) return { skipped: true, results: [] }
  busy = true
  const results = []
  try {
    for (let i = 0; i < 50; i++) {
      const p = await Product.findOneAndUpdate(
        { isTest: true, testResult: 'lose', deleteAfter: { $lte: new Date(now) },
          $or: [{ lifecycle: 'pending_delete' }, { lifecycle: 'deleting', deletingAt: { $lte: new Date(now - STUCK) } }] },
        { $set: { lifecycle: 'deleting', deletingAt: new Date(now) } },
        { returnDocument: 'after' },
      ).select(TEST_FIELDS).lean()
      if (!p) break
      results.push(await finish(p, now))
    }
  } finally {
    busy = false
    if (results.some((r) => r.action !== 'skipped')) visibilityChanged()
  }
  return { skipped: false, results }
}

// on an admin page load: at most every 5 minutes per server (the scheduler also calls cleanupDue)
export async function lazyCleanup(now = Date.now()) {
  if (now - lastLazy < 5 * 60 * 1000) return null
  lastLazy = now
  return cleanupDue(now)
}
export const resetLazyCleanup = () => { lastLazy = 0 }
