import { useEffect, useState, useSyncExternalStore } from 'react'
import { Volume2 } from 'lucide-react'
import { audioReady, audioSupported, getSoundSettings, onSoundChange, unlockAudio } from '../lib/orderSound'

// "Tap to enable order sound": browsers and iPhone play no sound before the first tap. The first tap or click anywhere
// in the admin (or on this banner) starts the audio, then the banner goes away. Hidden when the sound is muted.
// It goes away only once that first press is RELEASED: removing it on pointerdown moved the page up 40 px between
// the press and the release, so the first click on a button under it was lost.
const snapshot = () => `${audioReady()}|${getSoundSettings().muted}`
export default function SoundBanner() {
  const state = useSyncExternalStore(onSoundChange, snapshot, () => 'true|false')
  const [ready, muted] = state.split('|').map((x) => x === 'true')
  const [supported] = useState(audioSupported)
  const [holding, setHolding] = useState(false) // a press is down: the banner stays until it is released
  useEffect(() => {
    if (ready || muted || !supported) return undefined
    const first = () => { setHolding(true); unlockAudio() }
    const opts = { capture: true, passive: true }
    document.addEventListener('pointerdown', first, opts)
    document.addEventListener('keydown', first, { capture: true })
    return () => {
      document.removeEventListener('pointerdown', first, opts)
      document.removeEventListener('keydown', first, { capture: true })
    }
  }, [ready, muted, supported])
  useEffect(() => {
    if (!holding) return undefined
    let t = 0
    const release = () => { clearTimeout(t); t = setTimeout(() => setHolding(false), 0) } // after the click has landed
    const opts = { capture: true, passive: true }
    document.addEventListener('pointerup', release, opts)
    document.addEventListener('pointercancel', release, opts)
    const safety = setTimeout(() => setHolding(false), 4000) // a press held for ever: never stuck
    return () => {
      clearTimeout(t)
      clearTimeout(safety)
      document.removeEventListener('pointerup', release, opts)
      document.removeEventListener('pointercancel', release, opts)
    }
  }, [holding])
  if ((ready && !holding) || muted || !supported) return null
  return (
    <button type="button" onClick={unlockAudio} data-sound-banner
      className="flex min-h-10 w-full items-center justify-center gap-2 bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white print:hidden">
      <Volume2 size={16} aria-hidden="true" /> Tap to enable order sound
    </button>
  )
}
