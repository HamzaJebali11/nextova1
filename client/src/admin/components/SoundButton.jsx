import { useEffect, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { audioLocked, audioSupported, onSoundChange, setSoundOn, soundOn, unlockAndPlay, unlockAudio } from '../lib/orderSound'
import { toast } from '../lib/toast'
import { useAdminLang } from '../lib/adminLang'
import { EASE, useReducedMotion } from '../lib/motion'

// ORDER SOUND ON / OFF (Round 17, option S1): the speaker in the top bar, between the Tests pill and the bell.
//   Round 19: a 34px circle (17px icon, border #E7EAF3, a very soft shadow) like the pill and the bell; the tap area
//   stays 40px (an invisible ::before ring) without changing the size you see.
//   OFF: white circle, grey speaker with a cross. ON: blue circle, white speaker with sound waves.
//   Turning it ON is the tap browsers require: the audio starts inside the click and the chosen sound plays once.
//   Locked (ON, but the browser still blocks audio: after a reload, or suspended again on iPhone): a blue pulse ring;
//   the first tap or key anywhere starts the audio (a silent listener that removes itself). No banner, no pop-up.
// The choice is saved on this device (lib/orderSound.js, localStorage) and followed by the other tabs.
const T = {
  en: {
    on: 'Order sound: on', off: 'Order sound: off', tipOn: 'Order sound: on - click to turn off', tipOff: 'Order sound: off - click to turn on',
    tipLocked: 'Tap anywhere to activate sound', toastOn: 'Order sound on', toastOff: 'Order sound off',
  },
  ar: {
    on: 'صوت الطلبات: مُفعّل', off: 'صوت الطلبات: مُطفأ', tipOn: 'صوت الطلبات: مُفعّل - اضغط للإطفاء', tipOff: 'صوت الطلبات: مُطفأ - اضغط للتفعيل',
    tipLocked: 'اضغط في أي مكان لتفعيل الصوت', toastOn: 'تم تفعيل صوت الطلبات', toastOff: 'تم إطفاء صوت الطلبات',
  },
}
const snap = () => `${soundOn()}|${audioLocked()}`

export default function SoundButton() {
  const [on, locked] = useSyncExternalStore(onSoundChange, snap, () => 'true|false').split('|').map((x) => x === 'true')
  const [supported] = useState(audioSupported)
  const reduce = useReducedMotion()
  const t = T[useAdminLang()]

  // locked: the first interaction anywhere starts the audio, then the listener goes away (and the pulse with it)
  useEffect(() => {
    if (!locked) return undefined
    const opts = { capture: true, passive: true }
    const first = () => unlockAudio() // inside the user's own tap / key: allowed to start audio
    document.addEventListener('pointerdown', first, opts)
    document.addEventListener('touchend', first, opts)
    document.addEventListener('keydown', first, { capture: true })
    return () => {
      document.removeEventListener('pointerdown', first, opts)
      document.removeEventListener('touchend', first, opts)
      document.removeEventListener('keydown', first, { capture: true })
    }
  }, [locked])

  if (!supported) return null

  function toggle() {
    const next = !on
    setSoundOn(next)
    if (next) unlockAndPlay() // this click is the tap browsers need; the chosen sound once, as a confirmation
    toast(next ? t.toastOn : t.toastOff)
  }

  const fade = { duration: reduce ? 0 : 0.22, ease: EASE }
  const tip = locked ? t.tipLocked : on ? t.tipOn : t.tipOff
  return (
    <button type="button" onClick={toggle} aria-pressed={on} aria-label={on ? t.on : t.off} title={tip}
      data-sound-button data-on={on || undefined} data-locked={locked || undefined}
      style={{ transitionDuration: reduce ? '0ms' : '220ms' }}
      className={`relative grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full border shadow-[0_1px_2px_rgba(16,24,40,0.05)] outline-none transition-colors ease-[cubic-bezier(0.22,1,0.36,1)] before:absolute before:-inset-[4px] before:rounded-full before:content-[''] focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 motion-reduce:transition-none print:hidden ${on ? 'border-[#E7EAF3] bg-[#2563EB] text-white hover:bg-[#1D4ED8]' : 'border-[#E7EAF3] bg-white text-[#78716C] hover:bg-gray-50'}`}>
      {locked && <span className="nx-sound-pulse pointer-events-none absolute inset-0 rounded-full" aria-hidden="true" data-sound-pulse />}
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" fill={on ? 'currentColor' : 'none'} />
        <AnimatePresence initial={false} mode="popLayout">
          {on ? (
            <motion.g key="waves" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fade}>
              <path d="M16 9a5 5 0 0 1 0 6" />
              <path d="M19.364 18.364a9 9 0 0 0 0-12.728" />
            </motion.g>
          ) : (
            <motion.g key="cross" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fade}>
              <line x1="22" x2="16" y1="9" y2="15" />
              <line x1="16" x2="22" y1="9" y2="15" />
            </motion.g>
          )}
        </AnimatePresence>
      </svg>
    </button>
  )
}
