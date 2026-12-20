import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarizeLive, lookupKeys, MAX_VIEWING } from './liveSummary.js'

const P = (id, slug, extra = {}) => ({ _id: id, slug, name: { en: `Product ${slug}` }, images: [{ url: `https://x/${slug}.jpg` }], isActive: true, ...extra })
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0)
const viewSum = (s) => s.viewing.reduce((a, v) => a + v.count, 0)

test('the screenshot case: 1 visitor on a product page whose product id is not known yet -> listed (by slug)', () => {
  const rows = [{ page: 'product', device: 'phone', product: null, slug: 'blue-mug' }]
  const s = summarizeLive(rows, [P('a'.repeat(24), 'blue-mug')])
  assert.equal(s.total, 1)
  assert.equal(s.byPage.product, 1)
  assert.equal(s.viewing.length, 1)
  assert.equal(s.viewing[0].name, 'Product blue-mug')
  assert.equal(viewSum(s), s.byPage.product)
})

test('a product page that matches no product is shown as "Unknown product page" with its link, never hidden', () => {
  const s = summarizeLive([{ page: 'product', device: 'desktop', product: null, slug: 'gone-item' }, { page: 'product', device: 'desktop', product: 'b'.repeat(24) }], [])
  assert.equal(s.viewing.length, 2)
  assert.ok(s.viewing.every((v) => v.unknown))
  assert.deepEqual(s.viewing.map((v) => v.path).sort(), ['/product/gone-item', '/product/…'])
  assert.equal(viewSum(s), 2)
})

test('id and slug of the same product are one row; switched-off product is flagged; sorted by viewers', () => {
  const id1 = '1'.repeat(24), id2 = '2'.repeat(24)
  const rows = [
    { page: 'product', device: 'phone', product: id1, slug: 'one' },
    { page: 'product', device: 'phone', product: null, slug: 'one' },
    { page: 'product', device: 'tablet', product: id2, slug: 'two' },
    { page: 'home', device: 'desktop' },
    { page: 'cart', device: 'phone' },
  ]
  const s = summarizeLive(rows, [P(id1, 'one'), P(id2, 'two', { isActive: false })])
  assert.equal(s.viewing[0].id, id1)
  assert.equal(s.viewing[0].count, 2)
  assert.equal(s.viewing[1].active, false)
  assert.equal(s.total, 5)
  assert.equal(sum(s.byPage), s.total)
  assert.equal(sum(s.byDevice), s.total)
  assert.equal(viewSum(s), s.byPage.product)
})

test('an unknown page type counts as "other" (the sums always hold)', () => {
  const s = summarizeLive([{ page: 'weird', device: 'phone' }], [])
  assert.equal(s.byPage.other, 1)
  assert.equal(sum(s.byPage), 1)
})

test('more products than the list shows: one "other product pages" row keeps the sum', () => {
  const rows = [], products = []
  for (let i = 0; i < MAX_VIEWING + 7; i++) {
    const id = i.toString(16).padStart(24, '0')
    products.push(P(id, `p${i}`))
    rows.push({ page: 'product', device: 'phone', product: id, slug: `p${i}` })
  }
  const s = summarizeLive(rows, products)
  assert.equal(s.viewing.length, MAX_VIEWING + 1)
  assert.equal(s.viewing.at(-1).others, true)
  assert.equal(s.viewing.at(-1).count, 7)
  assert.equal(viewSum(s), s.byPage.product)
})

test('random visitors: every block agrees', () => {
  const pages = ['home', 'shop', 'category', 'product', 'cart', 'checkout', 'confirmation', 'other']
  const devices = ['phone', 'tablet', 'desktop']
  const products = [P('c'.repeat(24), 'c1'), P('d'.repeat(24), 'd1')]
  for (let run = 0; run < 200; run++) {
    const rows = Array.from({ length: Math.floor(Math.random() * 40) }, () => {
      const page = pages[Math.floor(Math.random() * pages.length)]
      const r = Math.random()
      return { page, device: devices[Math.floor(Math.random() * 3)], product: page === 'product' && r < 0.4 ? products[r < 0.2 ? 0 : 1]._id : null, slug: page === 'product' && r > 0.3 ? ['c1', 'd1', 'zz'][Math.floor(Math.random() * 3)] : undefined }
    })
    const s = summarizeLive(rows, products)
    assert.equal(sum(s.byPage), s.total)
    assert.equal(sum(s.byDevice), s.total)
    assert.equal(viewSum(s), s.byPage.product)
  }
})

test('lookupKeys: only product pages, ids and slugs once', () => {
  const k = lookupKeys([{ page: 'product', product: 'a'.repeat(24), slug: 'x' }, { page: 'product', product: 'a'.repeat(24), slug: 'x' }, { page: 'home', slug: 'y' }])
  assert.deepEqual(k, { ids: ['a'.repeat(24)], slugs: ['x'] })
})
