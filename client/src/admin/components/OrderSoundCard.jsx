import { useSyncExternalStore } from 'react'
import { Play, Volume2, VolumeX } from 'lucide-react'
import { DEFAULT_SOUND, SOUNDS, getSoundSettings, onSoundChange, saveSoundSettings, unlockAndPlay } from '../lib/orderSound'

// Settings › "New order sound": saved on THIS device only (device storage, lib/safeStorage.js). Plays while the admin is open when a new
// website order arrives (once per order, once across tabs). ON / OFF is the speaker button in the top bar
// (SoundButton): this card follows it live and keeps the sound and the volume.
const snap = () => JSON.stringify(getSoundSettings())
export default function OrderSoundCard() {
  const s = JSON.parse(useSyncExternalStore(onSoundChange, snap, snap))
  const update = (patch) => saveSoundSettings(patch)
  const off = s.muted
  return (
    <section className="nx-card space-y-4" aria-labelledby="nx-sound-title" data-sound-card>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gray-100" aria-hidden="true">{off ? <VolumeX size={18} /> : <Volume2 size={18} />}</span>
        <div>
          <h2 id="nx-sound-title" className="font-semibold">New order sound</h2>
          <p className="text-xs text-gray-500">Plays while the admin is open when a new website order arrives. Saved on this device only. With the admin closed, your phone uses its normal notification sound.</p>
          <p className="mt-1 text-xs font-medium text-gray-700" data-sound-control-note>
            Order sound is controlled by the speaker button in the top bar (now {off ? 'off' : 'on'}).
          </p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Sound</span>
          <select value={s.sound} onChange={(e) => update({ sound: Number(e.target.value) })} data-sound-select aria-describedby="nx-sound-help"
            className="min-h-11 w-full rounded-lg border bg-a-card px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-gray-900">
            {SOUNDS.map(([id, label]) => <option key={id} value={id}>{label}{id === DEFAULT_SOUND ? ' (default)' : ''}</option>)}
          </select>
        </label>
        {/* OFF = silent everywhere: the Play button too */}
        <button type="button" onClick={() => unlockAndPlay(s.sound, s.volume)} disabled={off} data-sound-play
          title={off ? 'The order sound is off (speaker button in the top bar)' : undefined}
          className="inline-flex h-11 items-center justify-center gap-2 self-end rounded-lg border bg-a-card px-4 text-sm font-semibold hover:bg-gray-100 disabled:opacity-50">
          <Play size={15} aria-hidden="true" /> Play
        </button>
      </div>
      <p id="nx-sound-help" className="text-xs text-gray-500" data-sound-help>
        On iPhone the silent switch mutes it, and sound cannot play when the app is fully closed. The red badge on the icon still works.
      </p>
      <label className="block">
        <span className="mb-1 flex justify-between text-sm font-medium"><span>Volume</span><span className="tabular-nums text-gray-500">{Math.round(s.volume * 100)}%</span></span>
        <input type="range" min="0" max="1" step="0.05" value={s.volume} onChange={(e) => update({ volume: Number(e.target.value) })}
          className="w-full accent-a-blue" aria-valuetext={`${Math.round(s.volume * 100)}%`} data-sound-volume />
      </label>
    </section>
  )
}
