import { useEffect, useState, useSyncExternalStore } from 'react'
import { Volume2 } from 'lucide-react'
import { audioReady, audioSupported, getSoundSettings, onSoundChange, unlockAudio } from '../lib/orderSound'

// "Tap to enable order sound": browsers and iPhone play no sound before the first tap. The first tap or click anywhere
// in the admin (or on this banner) starts the audio, then the banner goes away. Hidden when the sound is muted.
const snapshot = () => `${audioReady()}|${getSoundSettings().muted}`
export default function SoundBanner() {
  const state = useSyncExternalStore(onSoundChange, snapshot, () => 'true|false')
  const [ready, muted] = state.split('|').map((x) => x === 'true')
  const [supported] = useState(audioSupported)
  useEffect(() => {
    if (ready || muted || !supported) return undefined
    const first = () => unlockAudio()
    const opts = { capture: true, passive: true }
    document.addEventListener('pointerdown', first, opts)
    document.addEventListener('keydown', first, { capture: true })
    return () => {
      document.removeEventListener('pointerdown', first, opts)
      document.removeEventListener('keydown', first, { capture: true })
    }
  }, [ready, muted, supported])
  if (ready || muted || !supported) return null
  return (
    <button type="button" onClick={unlockAudio} data-sound-banner
      className="flex min-h-10 w-full items-center justify-center gap-2 bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white print:hidden">
      <Volume2 size={16} aria-hidden="true" /> Tap to enable order sound
    </button>
  )
}
