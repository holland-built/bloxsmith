import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { refreshFeeds } from '../lib/api.js'
import { REFRESH_CHOICES, setRefresh, useRefreshChoice } from '../lib/refresh.js'
import { NavIcon } from './JobNav.jsx'

// Long enough that repeated presses cannot keep emptying the server's cache
// while the slowest reads (3.5-7.5s cold) are still coming back. Kept outside
// the component so drawing it again cannot end the pause early.
const REFRESH_PAUSE_MS = 5000
let paused = false
const listeners = new Set()
const setPaused = (value) => {
  paused = value
  listeners.forEach((listen) => listen())
}
const subscribe = (listen) => {
  listeners.add(listen)
  return () => listeners.delete(listen)
}
function refreshNow() {
  if (paused) return
  setPaused(true)
  refreshFeeds()
  setTimeout(() => setPaused(false), REFRESH_PAUSE_MS)
}

/** Reload the page's data now, and the arrow beside it for how often it reloads by itself. */
export default function RefreshControl() {
  const choice = useRefreshChoice()
  const busy = useSyncExternalStore(subscribe, () => paused)
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const arrow = useRef(null)
  const close = () => {
    setOpen(false)
    arrow.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (!open) return undefined
    box.current.querySelector('[aria-checked="true"]').focus({ preventScroll: true })
    const gone = () => setOpen(false)
    const away = (e) => { if (!box.current?.contains(e.target)) gone() }
    document.addEventListener('pointerdown', away, true)
    window.addEventListener('hashchange', gone)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      window.removeEventListener('hashchange', gone)
    }
  }, [open])
  const onKeyDown = (e) => {
    const rows = [...e.currentTarget.querySelectorAll('[role="menuitemradio"]')]
    const at = rows.indexOf(document.activeElement)
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key]
    if (next !== undefined) {
      e.preventDefault()
      rows[(next + rows.length) % rows.length].focus()
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') close() // The browser's own Tab then moves on from the arrow.
  }
  const every = REFRESH_CHOICES.find((c) => c.value === choice).label
  return (
    <span ref={box} className="top-refresh" data-off={choice === 'off' ? '' : undefined}>
      {/* aria-disabled, not disabled: the keyboard keeps its place through the pause. */}
      <button type="button" className="top-btn" aria-label="Refresh now" title="Refresh now" aria-disabled={busy || undefined} onClick={refreshNow}>
        <span className={busy ? 'inline-grid motion-safe:animate-spin' : 'inline-grid'}><NavIcon name="refresh" /></span><span className="top-word">Refresh</span>
      </button>
      <button ref={arrow} type="button" className="top-btn top-arrow" aria-label={`Automatic refresh: ${every}`} title={`Automatic refresh: ${every}`}
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true) } }}>
        <NavIcon name="caret" size={14} />
      </button>
      {open && (
        <div className="top-menu">
          <p aria-hidden="true">Automatic refresh</p>
          <div role="menu" aria-label="Automatic refresh" onKeyDown={onKeyDown}>
            {REFRESH_CHOICES.map((c) => (
              <button key={c.value} type="button" role="menuitemradio" tabIndex={-1} aria-checked={c.value === choice}
                onClick={() => { setRefresh(c.value); close() }}>
                <span aria-hidden="true">{c.value === choice && <NavIcon name="check" size={14} />}</span>{c.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </span>
  )
}
