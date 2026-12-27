import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { writeFailureText } from '../lib/writeFailure.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import TextInput from './ax/TextInput.jsx'
import './TenantList.css'

// More rows than this and the list gets a box to filter it by name.
const LONG = 8

/** Every account to switch to, over the left menu's account button: the saved
    connections, then the Infoblox accounts the key in use can reach. The
    switch itself belongs to the button, which outlives this list. */
export default function TenantList({ tenants, active, switching, error, onSwitch, onSwitchAccount, onClose }) {
  const box = useRef(null)
  const input = useRef(null)
  const placed = useRef(null)
  const [find, setFind] = useState('')
  // null while Infoblox is being asked.
  const [reach, setReach] = useState(null)

  const load = () => {
    setReach(null)
    fetch('/api/accounts', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setReach({ rows: d.accounts || [], active: d.active || '', error: d.error || '', refused: d.status === 401 || d.status === 403 }))
      .catch(() => setReach({ rows: [], active: '', error: 'Could not reach Bloxsmith to list the Infoblox accounts.' }))
  }
  useEffect(load, [])

  // The only account, when it is the one in use, is the same place as the connection above it.
  const rows = reach?.rows ?? []
  const accounts = rows.length === 1 && rows[0].id === reach.active ? [] : rows
  const long = tenants.length + accounts.length > LONG
  const wanted = find.trim().toLowerCase()
  const groups = [
    { name: 'Saved connections', rows: tenants.map((t) => ({ id: t.id, label: t.label, here: t.id === active, go: () => onSwitch(t.id) })) },
    { name: 'Infoblox accounts', rows: accounts.map((a) => ({ id: a.id, label: a.name, here: a.id === reach.active,
      go: () => onSwitchAccount(a.id, (status, data) => `${a.name}: ${writeFailureText(status, data, 'switch account')}`) })) },
  ].map((g) => ({ ...g, rows: g.rows.filter((r) => r.label.toLowerCase().includes(wanted)) })).filter((g) => g.rows.length)

  const options = () => [...box.current.querySelectorAll('[role="option"]')]
  const current = () => options().find((o) => o === document.activeElement) || options().find((o) => o.getAttribute('aria-selected') === 'true') || options()[0]

  // Held to the screen, above its button. Inside the sticky menu, typing in the
  // filter made the browser scroll the page behind it.
  useLayoutEffect(() => {
    const at = box.current.closest('.frame-tenant').getBoundingClientRect()
    box.current.style.left = `${at.left}px`
    box.current.style.bottom = `${document.documentElement.clientHeight - at.top + 6}px`
  }, [])

  // Focus goes in when the list opens, onto the account in use, or onto the
  // filter once there is one. It is never taken from where the reader moved it.
  useEffect(() => {
    const at = document.activeElement
    if (box.current.contains(at) && at !== placed.current) return
    placed.current = input.current || current()
    placed.current?.focus({ preventScroll: true })
  }, [reach])

  // The arrows, Home and End move between accounts. Tab steps from the filter
  // to the list to Try again; past either end it is left to the button, which
  // closes the list, as Escape does.
  const onKeyDown = (e) => {
    if (e.key === 'Tab') {
      const stops = [input.current, current(), box.current.querySelector('[data-retry]')].filter(Boolean)
      const next = stops[stops.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1)]
      if (!next) return
      e.preventDefault()
      e.stopPropagation()
      next.focus()
      return
    }
    const rows = options()
    const at = rows.indexOf(document.activeElement)
    const typing = document.activeElement === input.current
    const next = { ArrowDown: Math.min(rows.length - 1, at + 1), ArrowUp: Math.max(0, at - 1), ...(!typing && { Home: 0, End: rows.length - 1 }) }[e.key]
    if (next === undefined || !rows.length) return
    e.preventDefault()
    rows[next].focus()
  }

  return (
    <>
      {/* Click-away, behind the menu. A menu that only closes by reselecting
          is a trap on a narrow screen. */}
      <button type="button" aria-label="Close account menu" className="fixed inset-0 z-40 cursor-default" onClick={onClose} />
      <div ref={box} role="group" aria-label="Switch account" onKeyDown={onKeyDown} className="frame-tenant-list">
        {long && <TextInput ref={input} {...MACHINE_TEXT} aria-label="Filter accounts" placeholder="Filter accounts" value={find} onChange={(e) => setFind(e.target.value)} />}
        <div className="frame-tenant-rows">
          {groups.map((g) => (
            <div key={g.name} role="listbox" aria-label={g.name}>
              {accounts.length > 0 && <p aria-hidden="true">{g.name}</p>}
              {g.rows.map((r) => (
                /* aria-disabled, not disabled: focus stays here while a switch is answered. */
                <button key={r.id} type="button" role="option" aria-selected={r.here} aria-disabled={switching || undefined} onClick={() => { if (!r.here && !switching) r.go() }}>
                  {/* The mark, not just the color: the current row has to be
                      identifiable without relying on seeing a hue. */}
                  <span className="frame-tick" aria-hidden="true">{r.here ? '✓' : ''}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{r.label}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        {wanted && !groups.length && <p role="status">No account has that name.</p>}
        {!reach && <p role="status">Looking for more accounts…</p>}
        {reach && !reach.error && tenants.length + accounts.length < 2 && <p role="status">No other account to switch to. Add one in Settings, Connections.</p>}
        {reach?.error && (reach.refused
          ? <p>This key can&apos;t list the other Infoblox accounts it may reach.</p>
          : <p>{reach.error} <button type="button" data-retry="" onClick={load}>Try again</button></p>)}
        {error && <p role="alert" className="text-crit">{error}</p>}
      </div>
    </>
  )
}
