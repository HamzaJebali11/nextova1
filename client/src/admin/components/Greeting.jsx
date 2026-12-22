import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useAuth } from '../useAuth'
import { greeting } from '../lib/greeting'

// DASHBOARD GREETING (layout G1): "Good morning, Hamza" and the date in small grey text, QATAR time. The name is the
// first word of the logged-in admin's name, else Settings > "Greeting name", else no name. Never the e-mail or an id.
// React escapes the text. It changes by itself at the slot boundaries (checked once a minute, no reload).
export default function Greeting({ lang = 'en' }) {
  const { admin } = useAuth()
  const [fallback, setFallback] = useState('')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (admin?.name?.trim()) return undefined
    let cancelled = false
    api('/settings/admin').then((s) => { if (!cancelled) setFallback(typeof s?.greetingName === 'string' ? s.greetingName : '') }).catch(() => {})
    return () => { cancelled = true }
  }, [admin?.name])

  // once a minute; the text only re-renders when the slot or the day changes (same key = same state)
  const g = greeting(now, admin?.name?.trim() || fallback, lang)
  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now()
      setNow((prev) => (greeting(prev, '', lang).key === greeting(t, '', lang).key ? prev : t))
    }, 60 * 1000)
    return () => clearInterval(id)
  }, [lang])

  return (
    <div className="min-h-[3.25rem]" dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} data-greeting data-slot={g.slot}>
      <p className="text-xl font-bold tracking-tight text-[#111111] sm:text-2xl" data-greeting-text>{g.text}</p>
      <p className="text-sm text-[#78716C]" data-greeting-date>{g.date}</p>
    </div>
  )
}
