import { useSearchParams } from 'react-router-dom'

// The admin has no language setting: pages and cards that have Arabic text read ?lang=ar from the URL (the same switch
// as Best periods). Everything else stays English.
export function useAdminLang() {
  const [sp] = useSearchParams()
  return sp.get('lang') === 'ar' ? 'ar' : 'en'
}
// the same switch outside a hook (helpers that format text): ?lang=ar in the current URL
export const adminLangNow = () => (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('lang') === 'ar' ? 'ar' : 'en')
