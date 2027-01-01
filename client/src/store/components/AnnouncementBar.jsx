import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useStore } from '../storeContext'
import { eventCountdown, rangeParts } from '../../lib/eventTime'
import { useMedia } from '../../lib/useMedia'
import { local } from '../../lib/safeStorage.js'

// Rotating top bar: one message at a time, every N seconds (admin setting, default 4), looping forever.
// Pauses on hover and while the tab is hidden. Reduced motion: the messages still change, without animation.
// The height is fixed, so the page never jumps.
export default function AnnouncementBar() {
  const { settings, lang, event, t, pick } = useStore()
  const phone = useMedia('(max-width: 639px)')
  const reduce = useReducedMotion()
  const [i, setI] = useState(0)
  const hover = useRef(false)

  const list = (settings.announcements || [])
    .map((a) => (lang === 'ar' ? a.ar || a.en : a.en || a.ar))
    .filter(Boolean)
  // older single message, used while the list is empty
  const legacy = settings.announcementBar?.enabled ? settings.announcementBar?.[lang] || settings.announcementBar?.en : ''
  const base = list.length ? list : legacy ? [legacy] : []
  // phones: the sales event banner becomes one short line here (name · discount · time left), first in the rotation
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!phone || !event) return undefined
    const id = setInterval(() => setNow(Date.now()), 30000) // the short countdown (hours:minutes) stays fresh
    return () => clearInterval(id)
  }, [phone, event])
  const cd = phone && event ? eventCountdown(event.endsAt, now) : null
  const eventLine = cd ? {
    event: true,
    name: pick(event.name),
    range: rangeParts(event, t).map((p) => p.text).join(''),
    clock: cd.kind === 'clock',
    time: cd.kind === 'clock' ? `${t('eventEndsIn')} ${cd.text.slice(0, 5)}` : cd.kind === 'today' ? t('eventEndsToday') : cd.kind === 'tomorrow' ? t('eventEndsTomorrow') : t('eventDaysLeft').replace('{n}', cd.n),
  } : null
  const messages = eventLine ? [eventLine, ...base] : base
  const seconds = Math.max(2, Number(settings.announcementSeconds) || 4)
  const count = messages.length

  useEffect(() => {
    if (count < 2) return
    const id = setInterval(() => {
      if (hover.current || document.hidden) return
      setI((n) => (n + 1) % count)
    }, seconds * 1000)
    return () => clearInterval(id)
  }, [count, seconds])

  // while the settings are still loading, keep the bar's space (if the store had a bar last time), so the
  // header and the page do not jump down when the messages arrive
  const loaded = Object.keys(settings).length > 0
  let hadBar = true
  try { hadBar = local.get('nx_has_bar') !== '0' } catch { /* storage blocked */ }
  useEffect(() => {
    if (!loaded) return
    try { local.set('nx_has_bar', count > 0 ? '1' : '0') } catch { /* optional */ }
  }, [loaded, count])
  if (!loaded) return hadBar ? <div className="h-9 bg-ink" aria-hidden="true" /> : null
  if (count === 0) return null
  const text = messages[i % count]

  return (
    <div
      className="relative h-9 overflow-hidden bg-ink text-white"
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') hover.current = true }}
      onPointerLeave={() => { hover.current = false }}
      aria-live="off"
    >
      <AnimatePresence initial={false}>
        <motion.p
          key={`${i % count}-${typeof text === 'string' ? text : text.name}`}
          initial={reduce ? false : { y: '100%', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { y: '-100%', opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-0 flex items-center justify-center px-4 text-center text-[12px] font-medium md:text-[13px]"
        >
          {typeof text === 'string'
            ? <span className="truncate">{text}</span>
            : (
              <span className="flex min-w-0 items-baseline gap-1.5" data-event-line>
                <span className="truncate font-bold uppercase tracking-wide text-orange-300">{text.name}</span>
                <span className="shrink-0 font-semibold">{text.range}</span>
                <span className="shrink-0 text-white/75">· <span dir={text.clock ? 'ltr' : undefined}>{text.time}</span></span>
              </span>
            )}
        </motion.p>
      </AnimatePresence>
    </div>
  )
}
