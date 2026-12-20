// The WhatsApp message prefilled on an order (Orders: list and detail). Nothing is sent automatically: the link opens
// WhatsApp with the text, you press send. Template from Settings (whatsappTemplate.en / .ar), {name} {order} {total}
// {store} are replaced. Orders do not store the customer's language: Arabic when the customer name is in Arabic.
import { waDigits } from '../lib/phone'
import { bundleText } from '../lib/addonChoice'

export const WA_DEFAULT = {
  en: 'Hello {name}, this is {store} about your order {order} (QAR {total}). Thank you for ordering with us!',
  ar: 'مرحباً {name}، معك {store} بخصوص طلبك رقم {order} ({total} ر.ق). شكراً لطلبك!',
}
export const orderLang = (o) => (/[؀-ۿ]/.test(o?.customer?.name || '') ? 'ar' : 'en')
export function waLink(o, settings = {}) {
  const lang = orderLang(o)
  const tpl = settings.whatsappTemplate?.[lang]?.trim() || WA_DEFAULT[lang]
  const text = tpl.replaceAll('{name}', o.customer?.name || '').replaceAll('{order}', o.orderNumber || '')
    .replaceAll('{total}', String(o.total ?? '')).replaceAll('{store}', settings.storeName || 'Nextova')
  return `https://wa.me/${waDigits(o.customer?.phone)}?text=${encodeURIComponent(text)}`
}


// after "Edit order": a ready summary of the UPDATED order for the customer (opened in WhatsApp, never sent by itself).
// Only the items, the delivery fee and the total (no address, no internal notes).
export function updatedSummaryLink(o, settings = {}) {
  const lang = orderLang(o)
  const store = settings.storeName || 'Nextova'
  const qar = (n) => (lang === 'ar' ? `${Math.round((Number(n) || 0) * 100) / 100} ر.ق` : `QAR ${Math.round((Number(n) || 0) * 100) / 100}`)
  const lines = (o.items || []).map((i) => {
    const gift = i.gift || (Number(i.price) === 0 && / \(free gift\)$/.test(i.name || ''))
    const name = String(i.name || '').replace(/ \(free gift\)$/, '')
    const opt = (lang === 'ar' ? i.variantNameAr || i.variantName : i.variantName)
    const extras = (i.addons || []).map((a) => (lang === 'ar' ? ` + ${a.nameAr || a.name}` : ` + ${a.name}`)).join('')
    // bundle-only lines: "- Lock (Red): 3 locks + 1 lock × 2 = 8 pieces"
    if (i.bundle) return `- ${name}${opt ? ` (${opt})` : ''}: ${bundleText(i, lang)}${extras}`
    return `- ${i.qty} × ${name}${opt ? ` (${opt})` : ''}${extras}${gift ? (lang === 'ar' ? ' (هدية مجانية)' : ' (free gift)') : ''}`
  })
  const fee = Number(o.deliveryFee) || 0
  const text = lang === 'ar'
    ? [`مرحباً ${o.customer?.name || ''}، تم تحديث طلبك رقم ${o.orderNumber}:`, ...lines, `التوصيل: ${fee ? qar(fee) : 'مجاني'}`, `الإجمالي: ${qar(o.total)} (الدفع عند الاستلام)`, `شكراً لك، ${store}`].join('\n')
    : [`Hello ${o.customer?.name || ''}, your order ${o.orderNumber} has been updated:`, ...lines, `Delivery: ${fee ? qar(fee) : 'Free'}`, `Total: ${qar(o.total)} (cash on delivery)`, `Thank you, ${store}`].join('\n')
  return `https://wa.me/${waDigits(o.customer?.phone)}?text=${encodeURIComponent(text)}`
}
