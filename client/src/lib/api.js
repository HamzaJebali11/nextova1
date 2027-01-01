import { local } from './safeStorage.js'
// in production VITE_API_URL points to the API (for example https://nextova-api.onrender.com); locally it stays empty
const BASE = (import.meta.env.VITE_API_URL || '') + '/api/v1'

export const getToken = () => local.get('nx_token')
export const setToken = (t) =>
  t ? local.set('nx_token', t) : local.remove('nx_token')

export async function api(path, { method = 'GET', body } = {}) {
  const token = getToken()
  let res
  try {
    res = await fetch(BASE + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    // offline, server down or blocked: no answer at all
    const err = new Error('The store could not reach its server. Please check your connection and try again.')
    err.network = true
    throw err
  }

  if (res.status === 204) return null

  const isJson = (res.headers.get('content-type') || '').includes('application/json')
  const data = isJson ? await res.json().catch(() => ({})) : {}

  if (!res.ok) {
    if (res.status === 401 && token) {
      setToken(null)
      window.location.href = '/admin/login'
    }
    const err = new Error(data.message || 'Request failed')
    err.details = data.errors
    if (data.messageAr) err.messageAr = data.messageAr
    if (data.data) err.data = data.data // a small detail chosen by the route (for example what needs a confirmation)
    err.status = res.status
    throw err
  }

  // a page that is not JSON means we reached the wrong server (for example the website itself)
  if (!isJson) {
    const err = new Error('The store could not reach its server. Please try again later.')
    err.network = true
    throw err
  }
  // an order you registered, edited or changed (admin): the numbers on screen (conversion rate...) fetch again at once
  if (method !== 'GET' && token && /^\/(orders|manual-orders)(\/|\?|$)/.test(path)) {
    try { window.dispatchEvent(new Event('nx:numbers-changed')) } catch { /* old browser */ }
  }
  return data
}