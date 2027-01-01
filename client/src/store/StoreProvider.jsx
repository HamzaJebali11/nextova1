import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { fetchOnce } from '../lib/prefetch'
import { dict } from './i18n'
import { extra } from './i18nExtra'
import { StoreCtx } from './storeContext'
import { local } from '../lib/safeStorage.js'

const merged = {
  en: { ...dict.en, ...extra.en },
  ar: { ...dict.ar, ...extra.ar },
}

export function StoreProvider({ children }) {
  const [settings, setSettings] = useState({})
  const [categories, setCategories] = useState([])
  const [event, setEvent] = useState(null) // live sales event (display only)
  // a link ending in ?lang=ar opens the store in Arabic (and remembers it)
  const [lang, setLang] = useState(() => {
    const q = new URLSearchParams(window.location.search).get('lang')
    if (q === 'ar' || q === 'en') return q
    return local.get('nx_lang') || 'en'
  })

  useEffect(() => {
    fetchOnce('/settings')
      .then((d) => {
        const v = d && typeof d === 'object' ? d : {}
        window.__nxSettings = { whatsappNumber: v.whatsappNumber || '' } // the error screen's WhatsApp help link
        setSettings(v)
      })
      .catch(() => {})
    api('/categories')
      .then((d) => setCategories(Array.isArray(d) ? d : []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    const load = () => fetchOnce('/events/active').then((d) => setEvent(d && d.endsAt ? d : null)).catch(() => {})
    load()
    const id = setInterval(load, 5 * 60 * 1000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
    local.set('nx_lang', lang)
    return () => {
      document.documentElement.dir = 'ltr'
      document.documentElement.lang = 'en'
    }
  }, [lang])

  const value = useMemo(() => {
    const cur = settings.currency || 'QAR'
    return {
      settings,
      categories,
      event,
      lang,
      toggleLang: () => setLang((l) => (l === 'ar' ? 'en' : 'ar')),
      t: (key) => merged[lang]?.[key] ?? merged.en[key] ?? key,
      pick: (obj) => (obj && (obj[lang] || obj.en)) || '',
      money: (n) => {
        const v = Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })
        return lang === 'ar' && cur === 'QAR' ? `${v} ر.ق` : `${cur} ${v}`
      },
    }
  }, [settings, categories, event, lang])

  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>
}