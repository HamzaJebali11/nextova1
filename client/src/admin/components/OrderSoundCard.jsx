import { useState } from 'react'
import { Play, Volume2, VolumeX } from 'lucide-react'
import { DEFAULT_SOUND, SOUNDS, getSoundSettings, playSound, saveSoundSettings, unlockAudio } from '../lib/orderSound'

// Settings › "New order sound": saved on THIS device only (localStorage). Plays while the admin is open when a new
// website order arrives (once per order, once across tabs).
export default function OrderSoundCard() {
  const [s, setS] = useState(getSoundSettings)
  const update = (patch) => setS(saveSoundSettings(patch))
  function preview() {
    unlockAudio() // inside the tap
    playSound(s.sound, s.volume)
  }
  return (
    <section className="space-y-4 rounded-2xl border bg-white p-5 shadow-sm" aria-labelledby="nx-sound-title" data-sound-card>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gray-100" aria-hidden="true">{s.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}</span>
        <div>
          <h2 id="nx-sound-title" className="font-semibold">New order sound</h2>
          <p className="text-xs text-gray-500">Plays while the admin is open when a new website order arrives. Saved on this device only. With the admin closed, your phone uses its normal notification sound.</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Sound</span>
          <select value={s.sound} onChange={(e) => update({ sound: Number(e.target.value) })} disabled={s.muted} data-sound-select
            className="w-full rounded-lg border bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-gray-900 disabled:opacity-50">
            {SOUNDS.map(([id, label]) => <option key={id} value={id}>{label}{id === DEFAULT_SOUND ? ' (default)' : ''}</option>)}
          </select>
        </label>
        <button type="button" onClick={preview} disabled={s.muted} data-sound-play
          className="inline-flex h-10 items-center justify-center gap-2 self-end rounded-lg border bg-white px-4 text-sm font-semibold hover:bg-gray-100 disabled:opacity-50">
          <Play size={15} aria-hidden="true" /> Play
        </button>
      </div>
      <label className="block">
        <span className="mb-1 flex justify-between text-sm font-medium"><span>Volume</span><span className="tabular-nums text-gray-500">{Math.round(s.volume * 100)}%</span></span>
        <input type="range" min="0" max="1" step="0.05" value={s.volume} disabled={s.muted} onChange={(e) => update({ volume: Number(e.target.value) })}
          className="w-full accent-[var(--color-accent,#2563EB)] disabled:opacity-50" aria-valuetext={`${Math.round(s.volume * 100)}%`} data-sound-volume />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={s.muted} onChange={(e) => update({ muted: e.target.checked })} data-sound-mute />
        Mute the order sound on this device
      </label>
    </section>
  )
}
