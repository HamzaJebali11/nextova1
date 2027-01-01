import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'node:child_process'

// Build id (Round 22, B4): build time + short git hash when git is there (no package needed). The page knows its own
// id (__BUILD_ID__) and compares it with /version.json, written into dist by the small plugin below.
const gitShort = (() => {
  try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' }
})()
const BUILD_ID = [new Date().toISOString().replace(/[-:]/g, '').slice(0, 15), gitShort].filter(Boolean).join('-')

const versionFile = () => ({
  name: 'nextova-version-json',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD_ID }) })
  },
})

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(command === 'build' ? BUILD_ID : 'dev') },
  server: { proxy: { '/api': 'http://localhost:5000' } },
}))
