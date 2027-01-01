// React.lazy with recovery from a deploy (Round 22, B2). After a deploy the old hashed chunks are gone; a page opened
// before it then fails to load the next one ("Failed to fetch dynamically imported module", "Importing a module
// script failed", or "'text/html' is not a valid JavaScript MIME type" when the host answers with index.html).
// 1. try again once after 500 ms (slow or flaky network; under a fresh address, as browsers keep a failed import)   2. still failing: reload the page ONCE (guarded, see
// appVersion.reloadOnce)   3. no reload possible (typing, reloaded a minute ago, storage blocked): the error goes to
// the error boundary, which shows the friendly screen.
import { lazy } from 'react'
import { reloadOnce, markNewVersion, markChunkHandled } from './appVersion.js'

const CHUNK = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|is not a valid JavaScript MIME type|Unable to preload CSS|ChunkLoadError|Loading chunk \d+ failed/i
export const isChunkError = (e) => CHUNK.test(String(e?.message || e || ''))

// only our own files (never an address from elsewhere)
const sameSite = (u) => {
  try { return typeof location !== 'undefined' && new URL(u).origin === location.origin && new URL(u).pathname.startsWith('/assets/') } catch { return false }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export async function importWithRetry(importFn) {
  try {
    return await importFn()
  } catch (e) {
    if (!isChunkError(e)) throw e
    markChunkHandled()
    await wait(500)
    try {
      // browsers remember a failed module import: ask again under a fresh address when the error names the file
      // (a flaky network then really retries); otherwise repeat the same import
      const found = String(e?.message || '').match(/(https?:\/\/[^\s'"]+?\.js)\b/)?.[1]
      const url = found && sameSite(found) ? found : ''
      return url ? await import(/* @vite-ignore */ `${url}?retry=${Date.now()}`) : await importFn()
    } catch (e2) {
      if (!isChunkError(e2)) throw e2
      markNewVersion()
      if (reloadOnce('chunk')) return new Promise(() => {}) // the page is reloading: keep showing the loading state
      throw e2
    }
  }
}

export function lazyWithRetry(importFn) {
  return lazy(() => importWithRetry(importFn))
}
