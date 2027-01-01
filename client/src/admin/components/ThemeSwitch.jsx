import { setPref, useResolved } from '../lib/theme'
import { useAdminLang } from '../lib/adminLang'

// Night mode switch (Round 22): between the order-sound speaker and the bell, in the top bar and the sidebar.
// 50 x 26 px on screen; the tap area is 44 px high through padding that a negative margin takes back, so the bar does
// not grow. role="switch" + aria-checked; keyboard focus ring on the track. A tap chooses Light or Dark on this device
// (Auto and Scheduled are in Settings > Appearance). The new theme spreads from here (admin/lib/theme.js).
const T = {
  en: { label: 'Night mode', toDark: 'Night mode: off - switch to dark', toLight: 'Night mode: on - switch to light' },
  ar: { label: 'الوضع الليلي', toDark: 'الوضع الليلي: مُطفأ - التبديل إلى الداكن', toLight: 'الوضع الليلي: مُفعّل - التبديل إلى الفاتح' },
}
const STARS = [[8, 6], [15, 14], [22, 5], [11, 19], [27, 12]]

export default function ThemeSwitch() {
  const dark = useResolved() === 'dark'
  const t = T[useAdminLang()]
  return (
    <button type="button" role="switch" aria-checked={dark} aria-label={t.label} title={dark ? t.toLight : t.toDark}
      onClick={(e) => setPref({ mode: dark ? 'light' : 'dark' }, e.currentTarget)}
      className="nx-theme-switch relative -my-[9px] inline-flex shrink-0 items-center py-[9px]" data-no-press data-theme-switch>
      <span className="nx-theme-track" aria-hidden="true">
        <span className="nx-theme-track-night" />
        {STARS.map(([x, y], i) => <span key={i} className="nx-theme-star" style={{ insetInlineEnd: `${x}px`, top: `${y}px` }} />)}
        <span className="nx-theme-cloud" />
        <span className="nx-theme-knob">
          <span className="nx-theme-crater" style={{ width: 5, height: 5, top: 5, left: 5 }} />
          <span className="nx-theme-crater" style={{ width: 3, height: 3, top: 12, left: 11 }} />
        </span>
      </span>
    </button>
  )
}
