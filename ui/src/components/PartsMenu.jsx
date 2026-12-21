import { useEffect, useRef, useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { writeFailureText } from '../lib/writeFailure.js'
import { GROUP_SWITCHES, lastOn, setGroups, useGroups } from '../lib/groups.js'
import { setView, useView } from '../lib/view.js'
import { FOCUSABLE } from '../lib/focusTrap.js'
import { NavIcon } from './JobNav.jsx'
import ThemeSwitch from './ThemeSwitch.jsx'
import './ax/choices.css'

/** The four ticks. Unticked, a part's tab goes and the server refuses its reads and changes. */
export function PartTicks() {
  const groups = useGroups()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const last = lastOn(groups)
  async function flip(id, on) {
    if (busy || (id === last && !on)) return
    setBusy(true)
    setError('')
    const r = await authFetch('/api/groups', { method: 'POST', body: JSON.stringify({ [id]: on }) })
    setBusy(false)
    if (r.ok && r.data?.groups) setGroups(r.data.groups)
    else setError(writeFailureText(r.status, r.data, 'save this choice'))
  }
  return (
    <div role="group" aria-label="Turn parts on or off" data-group-switches="">
      {groups.damaged && <p role="alert" className="parts-note">The saved choices could not be read, so every part is off. Tick the ones you want.</p>}
      {GROUP_SWITCHES.map(([id, label]) => (
        <label key={id} className="parts-row" data-part={id}>
          {/* aria-disabled, not disabled: the last one keeps its place for the keyboard and says why. */}
          <input type="checkbox" className="ax-choice" checked={!!groups[id]} aria-disabled={busy || id === last || undefined}
            aria-describedby={id === last ? 'parts-last' : undefined} onChange={(e) => flip(id, e.target.checked)} />
          {label}
          {id === last && <small id="parts-last">Keep one on</small>}
        </label>
      ))}
      {error && <p role="alert" className="parts-note">{error}</p>}
    </div>
  )
}

/** The last icon in the header: the ticks, the look, and the way to Settings. */
export default function PartsMenu({ note, onSettings, buttonRef }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const panel = useRef(null)
  const all = useView() === 'advanced'
  useEffect(() => {
    if (!open) return undefined
    panel.current?.querySelector(FOCUSABLE)?.focus({ preventScroll: true })
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', away)
    window.addEventListener('hashchange', close)
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('hashchange', close) }
    function close() { setOpen(false) }
  }, [open])
  const onKeyDown = (e) => {
    if (e.key !== 'Escape' || !open) return
    e.stopPropagation()
    setOpen(false)
    // The header sticks to the top, so a plain focus here scrolls the page away from what was being read.
    buttonRef.current?.focus({ preventScroll: true })
  }
  // Tabbing out of the menu closes it, so nothing is left open behind the keyboard.
  const onBlur = (e) => { if (open && e.relatedTarget && !box.current?.contains(e.relatedTarget)) setOpen(false) }
  return (
    <div ref={box} className="parts" onKeyDown={onKeyDown} onBlur={onBlur}>
      <button ref={buttonRef} type="button" className="frame-icon" aria-label="Parts and settings" title={note ? `Parts and settings. ${note}` : 'Parts and settings'}
        aria-description={note || undefined} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {note && <span aria-hidden="true" className="frame-dot" />}
        <NavIcon name="settings" size={18} />
      </button>
      {open && (
        <div ref={panel} role="dialog" aria-label="Parts and settings" className="parts-menu">
          <h2>Turn parts on or off</h2>
          <PartTicks />
          <hr />
          <div className="parts-row parts-look">Look<ThemeSwitch /></div>
          <label className="parts-row"><input type="checkbox" className="ax-choice" checked={all} onChange={(e) => setView(e.target.checked ? 'advanced' : 'novice')} />Show every panel</label>
          <hr />
          <button type="button" className="parts-row" onClick={(e) => { setOpen(false); onSettings(e) }}>Settings{note && <small>{note}</small>}</button>
        </div>
      )}
    </div>
  )
}
