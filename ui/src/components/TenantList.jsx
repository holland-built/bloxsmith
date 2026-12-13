import { useEffect, useRef, useState } from 'react'
import { tokenFetch } from '../lib/authFetch.js'
import './TenantList.css'

/** The accounts to switch between, under the header's account chip. */
export default function TenantList({ tenants, active, onClose }) {
  const listRef = useRef(null)
  const [switching, setSwitching] = useState(false)
  const [switchErr, setSwitchErr] = useState('')

  // Focus goes into the list when it opens, onto the tenant in use. A listbox
  // promises arrow keys, and they only mean something once focus is inside it.
  useEffect(() => {
    const list = listRef.current
    ;(list?.querySelector('[aria-selected="true"]') || list?.querySelector('[role="option"]'))?.focus()
  }, [])

  const switchTenant = async (id) => {
    if (id === active || switching) return
    setSwitching(true)
    const r = await tokenFetch('/api/vault/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    const d = await r.json().catch(() => ({}))
    if (d.ok) {
      // RELOAD, deliberately. The server rotates its cache on a tenant switch
      // (main.go's authReset), so nothing stale is served — but every panel in
      // the browser keeps the PREVIOUS tenant's rows on screen until its own
      // poll comes round, which is 15s on some tabs and 60s on others. The
      // settings sheet's own tenant switch has always had this gap. A reader
      // watching numbers that belong to the account they just left cannot tell
      // that from a broken dashboard.
      window.location.reload()
      return
    }
    setSwitching(false)
    setSwitchErr(d.error || 'Could not switch tenant.')
  }

  // Up, Down, Home and End move between tenants. Escape closes the list and puts
  // focus back on the chip that opened it; stopped so it does not also reach
  // App.jsx's document-level Escape, which belongs to the nav menus.
  //
  // Tab closes it too, and is NOT prevented: focus is put back on the chip
  // first, so the browser's own Tab then moves on from the chip in whichever
  // direction was pressed. The list is one stop in the page's tab order, not
  // one per tenant. Both are the chip's own keys, so they are left to bubble.
  const onKeyDown = (e) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step && e.key !== 'Home' && e.key !== 'End') return
    const options = [...listRef.current.querySelectorAll('[role="option"]:not([disabled])')]
    if (!options.length) return
    e.preventDefault()
    const at = options.indexOf(document.activeElement)
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : Math.max(0, Math.min(options.length - 1, at + step))
    options[next].focus()
  }

  return (
    <>
      {/* Click-away, behind the menu. A menu that only closes by reselecting
          is a trap on a narrow screen. */}
      <button type="button" aria-label="Close tenant menu" className="fixed inset-0 z-40 cursor-default" onClick={onClose} />
      <div ref={listRef} role="listbox" onKeyDown={onKeyDown} aria-label="Switch tenant" className="frame-tenant-list mt-1.5 z-50 rounded-surface border border-border bg-card shadow-[var(--shadow-overlay)] py-1">
        {tenants.map((t) => {
          const isActive = t.id === active
          return (
            <button
              key={t.id}
              type="button"
              role="option"
              aria-selected={isActive}
              disabled={switching}
              className={
                'w-full text-left px-2.5 py-1.5 flex items-center gap-2 disabled:opacity-60 ' +
                (isActive ? 'text-link font-medium bg-fill-quiet/50' : 'text-field-txt hover:bg-fill-row-hover')
              }
              onClick={() => switchTenant(t.id)}
            >
              {/* The mark, not just the colour: the current row has to be
                  identifiable without relying on seeing a hue. */}
              <span className="w-2.5 shrink-0 text-center">{isActive ? '✓' : ''}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{t.label}</span>
            </button>
          )
        })}
        {switchErr && (
          <div role="alert" className="px-2.5 py-1.5 text-note" style={{ color: 'var(--color-crit)' }}>{switchErr}</div>
        )}
      </div>
    </>
  )
}
