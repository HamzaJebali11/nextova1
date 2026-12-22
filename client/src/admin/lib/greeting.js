// DASHBOARD GREETING (pure, unit tested by the server tests): the time slot and the date in QATAR time, whatever the
// phone's or computer's time zone. Qatar is UTC+3 all year (no summer time).
//   05:00-11:59 Good morning · 12:00-16:59 Good afternoon · 17:00-20:59 Good evening · 21:00-04:59 Good night
const QATAR_MS = 3 * 60 * 60 * 1000
const WORDS = {
  en: { morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening', night: 'Good night' },
  ar: { morning: 'صباح الخير', afternoon: 'نهارك سعيد', evening: 'مساء الخير', night: 'تصبح على خير' },
}
const DAYS = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
}
const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
}

export function qatarClock(ms) {
  const q = new Date(ms + QATAR_MS)
  return { hour: q.getUTCHours(), day: q.getUTCDate(), month: q.getUTCMonth(), weekday: q.getUTCDay() }
}

export function slotOf(hour) {
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 17) return 'afternoon'
  if (hour >= 17 && hour < 21) return 'evening'
  return 'night'
}

// the first word of a name, without anything that looks like an e-mail address or an id (never shown)
export function firstName(name) {
  const w = String(name || '').trim().split(/\s+/)[0] || ''
  if (!w || w.includes('@') || /^[a-f0-9]{24}$/i.test(w) || /^\d+$/.test(w)) return ''
  return w.slice(0, 30)
}

// { text: "Good morning, Hamza", date: "Tuesday, 22 December", slot, key } (key changes when the text or date must change)
export function greeting(ms, name, lang = 'en') {
  const l = lang === 'ar' ? 'ar' : 'en'
  const c = qatarClock(ms)
  const slot = slotOf(c.hour)
  const who = firstName(name)
  const text = who ? `${WORDS[l][slot]}${l === 'ar' ? '، ' : ', '}${who}` : WORDS[l][slot]
  const date = `${DAYS[l][c.weekday]}${l === 'ar' ? '، ' : ', '}${c.day} ${MONTHS[l][c.month]}`
  return { text, date, slot, key: `${slot}|${c.month}-${c.day}` }
}
