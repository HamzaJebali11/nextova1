import { Component, Fragment } from 'react'
import { reportError, isNoise } from './lib/errorReport'
import { isChunkError } from './lib/lazyWithRetry'
import { reloadOnce } from './lib/appVersion'

// The last safety net (Round 22, B6): a friendly screen in English and Arabic, a Reload button and the store's
// WhatsApp help link when there is one. No technical text for customers. The error is still reported (once per page).
// A chunk gone after a deploy first tries ONE guarded reload; the Android WebView noise never shows this screen.
const waNumber = () => {
  try {
    const s = window.__nxSettings
    const n = String(s?.whatsappNumber || '').replace(/\D/g, '')
    return n.length >= 8 ? n : ''
  } catch {
    return ''
  }
}

export default class ErrorBoundary extends Component {
  state = { error: null, reloading: false, attempt: 0, wa: '' }

  static getDerivedStateFromError(error) {
    // not ours (Android in-app browser): draw the page again instead of the error screen
    if (isNoise(error?.message || error, error?.stack)) return null
    return { error }
  }

  componentDidCatch(error, info) {
    if (isNoise(error?.message || error, error?.stack)) {
      reportError('error', error?.message || String(error), error?.stack) // only counted as noise
      this.setState((s) => ({ attempt: s.attempt + 1 }))
      return
    }
    reportError('boundary', `${error?.message || error}${info?.componentStack ? ` @ ${info.componentStack.trim().split('\n')[0].trim()}` : ''}`, error?.stack)
    if (isChunkError(error) && reloadOnce('boundary')) { this.setState({ reloading: true }); return }
    this.setState({ wa: waNumber() })
  }

  render() {
    if (!this.state.error) return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>
    if (this.state.reloading) return <div style={{ minHeight: '100vh', background: '#FFFFFF' }} aria-busy="true" />
    const admin = window.location.pathname.startsWith('/admin')
    const wa = !admin && this.state.wa
    const btn = { minHeight: 44, padding: '10px 22px', borderRadius: 999, border: 0, cursor: 'pointer', font: 'inherit', fontWeight: 600 }
    return (
      <div role="alert" data-error-screen style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center', fontFamily: 'Inter, Cairo, system-ui, sans-serif', background: '#FFFFFF', color: '#111111', colorScheme: 'light' }}>
        <div style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 22, margin: '0 0 6px', fontWeight: 700 }}>Something went wrong. Reload the page.</h1>
          <p dir="rtl" lang="ar" style={{ fontSize: 20, margin: '0 0 20px', fontWeight: 700 }}>حدث خطأ ما. أعد تحميل الصفحة.</p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => window.location.reload()} style={{ ...btn, background: '#2563EB', color: '#FFFFFF' }} data-error-reload>
              Reload · <span lang="ar">إعادة التحميل</span>
            </button>
            {wa && (
              <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" data-error-whatsapp
                style={{ ...btn, display: 'inline-flex', alignItems: 'center', background: '#FFFFFF', color: '#111111', border: '1px solid #E7E5E4', textDecoration: 'none' }}>
                WhatsApp help · <span lang="ar">مساعدة</span>
              </a>
            )}
          </div>
        </div>
      </div>
    )
  }
}
