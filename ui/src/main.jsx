import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { Theme } from '@astryxdesign/core/theme'
import { bloxsmithHouseTheme as houseTheme } from '../generated/theme/bloxsmith-house.js'
import { ThemeProvider, useTheme } from './lib/theme.jsx'
import { followMovedAddress } from './lib/automateJobs.js'

// After an update, go/web holds only the new build. A tab opened before it asks
// for page files that are gone, so reload once to pick up the new build. Only a
// changed build reloads: a file that failed for any other reason keeps the page's
// own "couldn't load" message, focus and place.
const loadedBuild = () => document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src')
window.addEventListener('vite:preloadError', () => {
  if (sessionStorage.getItem('bx-reloaded-for-update')) return
  const now = loadedBuild()
  if (!now) return
  fetch('/', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').then(html => {
    // Proof of an update: the fresh page names a different build file.
    if (!/\/assets\/index-[\w-]+\.js/.test(html) || html.includes(now)) return
    sessionStorage.setItem('bx-reloaded-for-update', '1')
    window.location.reload()
  }).catch(() => {})
})

// Before any page reads the address, here and on every later change of it.
followMovedAddress()
window.addEventListener('hashchange', followMovedAddress)

// eslint-disable-next-line react/only-export-components -- This is the createRoot entry point.
function ThemedApp() {
  const { effective } = useTheme()
  return (
    <Theme theme={houseTheme} mode={effective}>
      <App />
    </Theme>
  )
}

// Wait for Inter before the first draw. Tables and panel headers size their
// columns by measuring text on a canvas, once, when they first render; if that
// runs before the font arrives it measures the stand-in font and the columns
// are sized for text that is then painted wider or narrower. The font is local
// (src/assets/fonts) and its Latin half is preloaded, so this is normally a few
// milliseconds; loading by weight alone fetches only that half. The
// 1.5s cap means a missing font can delay the app, never stop it.
const fontReady = document.fonts
  ? Promise.all([document.fonts.load('400 14px Inter'), document.fonts.load('600 14px Inter')]).catch(() => {})
  : Promise.resolve()
const cap = new Promise((resolve) => setTimeout(resolve, 1500))

Promise.race([fontReady, cap]).then(() => {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <ThemeProvider>
        <ThemedApp />
      </ThemeProvider>
    </StrictMode>,
  )
})
