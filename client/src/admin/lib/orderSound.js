import { local } from '../../lib/safeStorage.js'
// "MONEY" SOUND for new orders while the admin is open (Part 5). Web Audio only: no audio file, no package.
// With the admin closed, the phone plays its normal notification sound for the push (a website cannot choose the push
// sound); this module only plays while the admin is open.
// Everything that touches storage or audio is wrapped: it can never throw into the page.
export const DEFAULT_SOUND = 44 // "Pop and ding"

export const SOUNDS = [
  [44, 'Pop and ding'],
  [1, 'Classic ka-ching'],
  [2, 'Coin drop'],
  [3, 'Money jingle'],
  [4, 'Soft chime'],
  [5, 'Coin cascade'],
  [6, 'Loud double ka-ching'],
]
const IDS = SOUNDS.map(([id]) => id)

// ---- the sound code (same algorithms as given; c = AudioContext, o / out = master gain) ----
// The AudioContext is created ONLY inside a tap or click (unlockAudio): browsers keep audio locked until then, and a
// context created before it would only start suspended. Its state changes (iPhone suspends it when the tab comes back
// to the foreground) are passed on, so the speaker button shows "locked" again until the next tap.
let ctx = null
function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext
    ctx = new C()
    try { ctx.addEventListener('statechange', () => emit()) } catch { /* older Safari: the visibility check below */ }
  }
  if (ctx.state !== 'running') ctx.resume?.()?.catch?.(() => {})
  return ctx
}
function master(c, v) { const g = c.createGain(); g.gain.value = v; g.connect(c.destination); return g }
function bell(c, out, t, f, len, amp) {
  [[1, 1], [2.76, 0.5], [5.4, 0.25], [8.93, 0.12]].forEach((p) => {
    const o = c.createOscillator(), g = c.createGain()
    o.type = 'sine'; o.frequency.value = f * p[0]
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(amp * p[1], t + 0.004)
    g.gain.exponentialRampToValueAtTime(0.0001, t + len / (p[0] > 2 ? 2 : 1))
    o.connect(g); g.connect(out); o.start(t); o.stop(t + len + 0.05)
  })
}
function noise(c, out, t, len, freq, amp) {
  const n = Math.floor(c.sampleRate * len), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0)
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n)
  const s = c.createBufferSource(); s.buffer = b
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 1.2
  const g = c.createGain(); g.gain.value = amp
  s.connect(f); f.connect(g); g.connect(out); s.start(t)
}
function blip(c, out, t, f, len, amp, type, f2) {
  const o = c.createOscillator(), g = c.createGain()
  o.type = type || 'square'; o.frequency.setValueAtTime(f, t)
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + len)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(amp, t + 0.005)
  g.gain.exponentialRampToValueAtTime(0.0001, t + len)
  o.connect(g); g.connect(out); o.start(t); o.stop(t + len + 0.03)
}
const PLAY = {
  44: (c, o, t) => { blip(c, o, t, 300, 0.09, 0.4, 'sine', 1000); bell(c, o, t + 0.1, 2637, 1.3, 0.4) },
  1: (c, o, t) => { noise(c, o, t, 0.09, 1800, 0.5); bell(c, o, t + 0.07, 2093, 1.1, 0.35); bell(c, o, t + 0.2, 2637, 1.4, 0.3) },
  2: (c, o, t) => { bell(c, o, t, 3136, 0.9, 0.4); bell(c, o, t + 0.09, 4186, 0.7, 0.2) },
  3: (c, o, t) => { [1047, 1319, 1568, 2093].forEach((f, i) => bell(c, o, t + i * 0.09, f, 1, 0.28)); bell(c, o, t + 0.4, 2637, 1.4, 0.22) },
  4: (c, o, t) => { bell(c, o, t, 880, 1.2, 0.35); bell(c, o, t + 0.28, 1175, 1.6, 0.35) },
  5: (c, o, t) => {
    const fs = [2637, 3136, 2349, 3520, 2794, 3951, 2489, 3322, 3729, 2960]
    for (let i = 0; i < 10; i++) bell(c, o, t + i * 0.055 + Math.random() * 0.02, fs[i], 0.45, 0.2)
    bell(c, o, t + 0.62, 2093, 1.2, 0.3)
  },
  6: (c, o, t) => { [0, 0.55].forEach((d) => { noise(c, o, t + d, 0.1, 1500, 0.7); bell(c, o, t + d + 0.07, 2093, 1, 0.45); bell(c, o, t + d + 0.18, 2794, 1.2, 0.4) }) },
}

// ---- settings of THIS device (device storage, lib/safeStorage.js) ----
// muted = the speaker button in the top bar is OFF. A device that never chose: ON (muted false).
const KEY = 'nx_order_sound'
const clampVol = (v) => (Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : 0.8)
export function getSoundSettings() {
  const d = { sound: DEFAULT_SOUND, volume: 0.8, muted: false }
  try {
    const s = JSON.parse(local.get(KEY) || 'null')
    if (!s || typeof s !== 'object') return d
    return { sound: IDS.includes(Number(s.sound)) ? Number(s.sound) : DEFAULT_SOUND, volume: clampVol(s.volume ?? d.volume), muted: s.muted === true }
  } catch {
    return d
  }
}
export function saveSoundSettings(patch) {
  const next = { ...getSoundSettings(), ...patch }
  const clean = { sound: IDS.includes(Number(next.sound)) ? Number(next.sound) : DEFAULT_SOUND, volume: clampVol(next.volume), muted: next.muted === true }
  try { local.set(KEY, JSON.stringify(clean)) } catch { /* private mode: kept for this visit only */ }
  emit()
  return clean
}

// ---- unlocking audio (browsers and iPhone block sound until the first tap) ----
const subs = new Set()
function emit() { subs.forEach((fn) => { try { fn() } catch { /* a listener never breaks the others */ } }) }
export const onSoundChange = (fn) => { subs.add(fn); return () => subs.delete(fn) }
// the other tabs of this browser: the speaker switch (and the sound / volume) changed there -> the button follows.
// One listener each for the whole admin visit (module level), never one per component.
try {
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) emit() })
  document.addEventListener('visibilitychange', () => emit()) // a suspended context is shown as locked again
} catch { /* no window (tests): nothing to follow */ }

// the speaker button: ON = the order sound plays on this device
export const soundOn = () => !getSoundSettings().muted
export function setSoundOn(on) { return saveSoundSettings({ muted: !on }) }
// ON but the browser still blocks audio (no tap yet since the page loaded, or suspended again)
export const audioLocked = () => soundOn() && audioSupported() && !audioReady()
export function audioReady() {
  try { return !!ctx && ctx.state === 'running' } catch { return false }
}
export const audioSupported = () => { try { return !!(window.AudioContext || window.webkitAudioContext) } catch { return false } }
// call INSIDE a tap / click: creates or resumes the AudioContext
export function unlockAudio() {
  try {
    const c = ac()
    // a silent, very short buffer: iPhone unlocks audio on the first sound started inside the tap
    const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource()
    s.buffer = b; s.connect(c.destination); s.start(0)
    Promise.resolve(c.resume?.()).then(emit, emit)
    emit()
  } catch { /* no audio on this device */ }
}

// plays one sound now (Play button, or a new order). Returns false when it could not play.
// Never creates the audio context (only a tap does, unlockAudio): before the first tap it returns false.
// fromTap: called right after unlockAudio() in the same tap, while the context is still starting.
export function playSound(id = getSoundSettings().sound, volume = getSoundSettings().volume, { fromTap = false } = {}) {
  try {
    if (!audioSupported() || !ctx) return false
    if (!fromTap && ctx.state !== 'running') return false
    const c = ctx
    const o = master(c, clampVol(volume))
    const t = c.currentTime + 0.02
    ;(PLAY[id] || PLAY[DEFAULT_SOUND])(c, o, t)
    setTimeout(() => { try { o.disconnect() } catch { /* already gone */ } }, 3000)
    return true
  } catch {
    return false
  }
}

// inside a tap or click: unlock and play the chosen sound once (the speaker button turned ON, the Play button)
export function unlockAndPlay(id = getSoundSettings().sound, volume = getSoundSettings().volume) {
  unlockAudio()
  return playSound(id, volume, { fromTap: true })
}

// ---- new orders: once per order id, once per batch, never twice across tabs ----
const PLAYED = 'nx_order_sound_played' // order ids already announced on this device (last 200)
function claim(ids) {
  let played = []
  try { played = JSON.parse(local.get(PLAYED) || '[]') } catch { played = [] }
  if (!Array.isArray(played)) played = []
  const fresh = ids.filter((id) => !played.includes(id))
  if (!fresh.length) return false
  try { local.set(PLAYED, JSON.stringify([...played, ...fresh].slice(-200))) } catch { /* no storage: play anyway */ }
  return true
}
// ids: the NEW order ids found by this tab's poll (never the orders that existed when the admin opened).
// quietWhenHidden: the page is hidden and this device gets push notifications (they make their own sound)
export async function announceOrders(ids, { quietWhenHidden = false } = {}) {
  try {
    const list = [...new Set((ids || []).map(String))].filter(Boolean)
    if (!list.length) return false
    const s = getSoundSettings()
    if (s.muted) { claim(list); return false }
    if (quietWhenHidden && document.visibilityState !== 'visible') { claim(list); return false }
    // one tab at a time (Web Locks); without it the shared list above still stops a second play
    const run = () => (claim(list) ? playSound(s.sound, s.volume) : false)
    if (navigator.locks?.request) return await navigator.locks.request('nx-order-sound', run)
    return run()
  } catch {
    return false
  }
}

// ---- goal alerts (yearly goal 50 / 80 / 100 %, month target reached): the SELECTED order sound (Round 20; it was
// the default sound) ONCE per alert, on this device and in one tab.
// Like new orders it needs the first tap (browsers block sound before it): until then nothing is played or marked,
// so the next check after the tap plays it. Muted = marked as played, no sound.
export async function announceGoal(ids) {
  try {
    const list = [...new Set((ids || []).map((id) => `goal:${id}`))]
    if (!list.length) return false
    const s = getSoundSettings()
    if (s.muted) { claim(list); return false }
    if (!audioReady()) return false
    const run = () => (claim(list) ? playSound(s.sound, s.volume) : false)
    if (navigator.locks?.request) return await navigator.locks.request('nx-order-sound', run)
    return run()
  } catch {
    return false
  }
}
