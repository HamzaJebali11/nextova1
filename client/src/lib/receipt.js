import { bundleText } from './addonChoice'
const r2 = (n) => Math.round(n * 100) / 100

const T = {
  en: {
    hello: (n) => `Hello ${n},`,
    thanks: (store, num) => `Thank you for shopping with ${store}! Your order ${num} has been delivered. ✅`,
    receipt: 'Receipt', date: 'Date', subtotal: 'Subtotal', discount: 'Discount', delivery: 'Delivery',
    free: 'Free', freeLabel: 'FREE', addons: 'Add-ons', with: 'With', without: 'Without',
    total: 'Total paid (cash on delivery)',
    review: 'We would love your feedback. Please leave a quick review (photos welcome):',
    help: 'Need anything? Just reply to this message.',
    money: (n) => `QAR ${r2(n)}`,
  },
  ar: {
    hello: (n) => `مرحبًا ${n}،`,
    thanks: (store, num) => `شكرًا لتسوقك من ${store}! تم توصيل طلبك رقم ${num}. ✅`,
    receipt: 'الإيصال', date: 'التاريخ', subtotal: 'المجموع الفرعي', discount: 'الخصم', delivery: 'التوصيل',
    free: 'مجاني', freeLabel: 'مجانًا', addons: 'الإضافات', with: 'مع', without: 'بدون',
    total: 'الإجمالي المدفوع (الدفع عند الاستلام)',
    review: 'يسعدنا سماع رأيك. اترك تقييمًا سريعًا (الصور مرحّب بها):',
    help: 'هل تحتاج أي مساعدة؟ ردّ على هذه الرسالة.',
    money: (n) => `${r2(n)} ر.ق`,
  },
}

export function buildReceipt(order, { lang = 'en', storeName = 'Nextova', siteUrl = '' } = {}) {
  const t = T[lang]
  const date = new Date(order.deliveredAt || Date.now()).toLocaleDateString(
    lang === 'ar' ? 'ar-QA-u-nu-latn' : 'en-GB', { dateStyle: 'medium' })

  const lines = order.items.flatMap(
    (i) => [
      `• ${i.bundle ? `${i.name}${i.variantName ? ` (${i.variantName})` : ''}: ${bundleText(i, lang)}` : `${i.qty} × ${i.name}${i.variantName ? ` (${i.variantName})` : ''}`} — ${
        i.price === 0 ? t.freeLabel : t.money(i.price * i.qty)
      }`,
      // paid add-ons under their product
      ...(i.addons || []).map((a) => `   ${t.with} ${a.qty > 1 ? `${a.qty} × ` : ''}${(lang === 'ar' && a.nameAr) || a.name} — ${t.money(a.price * a.qty)}`),
      ...(i.declined || []).map((d) => `   ${t.without} ${(lang === 'ar' && d.nameAr) || d.name}`),
    ])

  const links = []
  const seen = new Set()
  for (const i of order.items) {
    const slug = i.product?.slug
    // no link to a page that is gone or hidden (pending deletion, archived, switched off)
    if (i.price > 0 && slug && i.product?.isActive !== false && !i.product?.lifecycle && !seen.has(slug) && links.length < 3) {
      seen.add(slug)
      links.push(`${siteUrl}/product/${slug}#reviews`)
    }
  }

  return [
    t.hello(order.customer.name), '',
    t.thanks(storeName, order.orderNumber), '',
    `🧾 ${t.receipt} · ${t.date}: ${date}`,
    ...lines, '',
    `${t.subtotal}: ${t.money(order.subtotal)}`,
    ...(order.addonsTotal > 0 ? [`${t.addons}: ${t.money(order.addonsTotal)}`] : []),
    ...(order.discount > 0 ? [`${t.discount}: −${t.money(order.discount)}`] : []),
    `${t.delivery}: ${order.deliveryFee ? t.money(order.deliveryFee) : t.free}`,
    `*${t.total}: ${t.money(order.total)}*`,
    ...(links.length ? ['', `⭐ ${t.review}`, ...links] : []),
    '', t.help,
  ].join('\n')
}