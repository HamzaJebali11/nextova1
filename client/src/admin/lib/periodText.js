// Period names and money in the admin's two languages (Best periods, Dashboard Goal card): Latin digits in both,
// Arabic month and weekday names, "QAR 1,234" / "1,234 ر.ق".
export const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
}
export const WEEKDAYS = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
}
// "Jan" / "يناير" (Arabic month names have no short form)
export const shortMonth = (lang, m) => (lang === 'ar' ? MONTHS.ar[m - 1] : MONTHS.en[m - 1].slice(0, 3))

// money with thousands separators and at most 2 decimals. Arabic: a left-to-right mark keeps the minus sign in front
// of the number inside right-to-left text.
export function fmtMoney(v, lang = 'en') {
  const n = Number(v) || 0
  const num = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 })
  return lang === 'ar' ? `${n < 0 ? '\u200E-' : ''}${num} ر.ق` : `${n < 0 ? '-' : ''}QAR ${num}`
}
// "10k", "1.5k", "2.3M" for chart labels
export function shortMoney(v) {
  const n = Number(v) || 0
  const a = Math.abs(n)
  const s = a >= 1e6 ? `${Math.round(a / 1e5) / 10}M` : a >= 1000 ? `${Math.round(a / 100) / 10}k` : String(Math.round(a * 10) / 10)
  return `${n < 0 ? '-' : ''}${s}`
}
