// One safe door to the browser's storage (Round 22, B5). localStorage / sessionStorage can be missing or THROW on
// every access (private windows, in-app browsers, "block site data" in Chrome, a full quota). Nothing here ever
// throws: when the real storage is blocked, the value is kept in memory for this page only.
//   local.get(key)            -> string or null        session.get(key)
//   local.set(key, value)     -> true when really saved (false: kept in memory only)
//   local.remove(key)
//   local.getJSON(key, fallback)   local.setJSON(key, value)
// Every other file uses this helper; none touches window.localStorage / window.sessionStorage directly.
const memory = { localStorage: new Map(), sessionStorage: new Map() }

const area = (name) => {
  try {
    const s = typeof window !== 'undefined' ? window[name] : null
    return s || null
  } catch {
    return null // reading the property itself throws when the browser blocks storage
  }
}

function make(name) {
  const mem = memory[name]
  const api = {
    get(key) {
      try {
        const s = area(name)
        if (s) {
          const v = s.getItem(key)
          if (v !== null) return v
        }
      } catch { /* blocked: memory below */ }
      return mem.has(key) ? mem.get(key) : null
    },
    set(key, value) {
      const v = String(value)
      try {
        const s = area(name)
        if (s) {
          s.setItem(key, v)
          mem.delete(key)
          return true
        }
      } catch { /* blocked or full: memory below */ }
      mem.set(key, v)
      return false
    },
    remove(key) {
      mem.delete(key)
      try { area(name)?.removeItem(key) } catch { /* blocked: nothing saved there */ }
    },
    getJSON(key, fallback = null) {
      const v = api.get(key)
      if (v === null || v === undefined || v === '') return fallback
      try {
        const parsed = JSON.parse(v)
        return parsed === null || parsed === undefined ? fallback : parsed
      } catch {
        return fallback
      }
    },
    setJSON(key, value) {
      let text
      try { text = JSON.stringify(value) } catch { return false }
      return api.set(key, text)
    },
  }
  return api
}

export const local = make('localStorage')
export const session = make('sessionStorage')
/** true when the browser really keeps what is saved (false: storage blocked, values last for this page only) */
export const storageWorks = () => {
  try {
    const s = area('localStorage')
    if (!s) return false
    s.setItem('nx_probe', '1')
    s.removeItem('nx_probe')
    return true
  } catch {
    return false
  }
}
