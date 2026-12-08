// The WhatsApp message prefilled on an order (Orders: list and detail). Nothing is sent automatically: the link opens
// WhatsApp with the text, you press send. Template from Settings (whatsappTemplate.en / .ar), {name} {order} {total}
// {store} are replaced. Orders do not store the customer's language: Arabic when the customer name is in Arabic.
import { waDigits } from '../lib/phone'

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
