import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { authFetch } from './authFetch.js'
import { getRef, setRef, setRefTenant, subscribeRef, validRef } from './changeRef.js'

// Whether the active tenant takes changes. The server refuses every write to a
// read-only tenant (go/internal/server/writelock.go), so a page that shows a
// write button asks this first and says why the button is off, rather than
// letting a click fail. Unknown is not read-only: the server decides then.
export function useReadOnly() {
  const [state, setState] = useState({ readOnly: false, name: '' })
  useEffect(() => {
    let live = true
    let seq = 0
    const load = async () => {
      // Only the newest answer counts: an older "writable" arriving after a
      // newer "read-only" must not switch Block back on.
      const mine = ++seq
      const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
      const d = r.ok ? r.data : null
      if (live && mine === seq) setState({ readOnly: !!(d && d.known && d.writable === false), name: d?.label || d?.tenant || 'This tenant' })
    }
    load()
    // Provision's "Switch to read-write" fires this when the permission changes.
    window.addEventListener('bx:write-target', load)
    return () => { live = false; window.removeEventListener('bx:write-target', load) }
  }, [])
  return state
}

// Whether the active tenant asks for a change reference on every live change,
// and the reference typed so far (kept for the session, per tenant). Used by
// PreviewApply, so every page that applies a change gets the box.
export function useChangeRef() {
  const [on, setOn] = useState(false)
  const ref = useSyncExternalStore(subscribeRef, getRef, () => '')
  useEffect(() => {
    let live = true
    let seq = 0
    const load = async () => {
      const mine = ++seq
      const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
      const d = r.ok ? r.data : null
      if (!live || mine !== seq) return
      setRefTenant(d?.tenant || '')
      setOn(!!(d && d.known && d.require_ref))
    }
    load()
    window.addEventListener('bx:write-target', load)
    return () => { live = false; window.removeEventListener('bx:write-target', load) }
  }, [])
  return { on, ref, change: setRef, valid: validRef(ref) }
}

// Which tenant a change would land in, and whether it may be changed.
//
// NOT useApi, deliberately. This is a permission verdict that sits beside a
// tenant name, and useApi's guard is per url, not per request: a poll and a
// refetch for the same url can both be in flight and the older answer can land
// last, putting a revoked "Changes allowed" back on screen. So each read is
// numbered here and only the newest answer is kept. Two more rules follow from
// what the words are for:
//
//   - a read that FAILS discards the old verdict (the chip says "Can't tell"),
//     rather than leaving the last good one looking current; and
//   - when Settings or Provision has just granted or revoked, `bx:write-target`
//     hides the verdict until the re-read lands, so the old one is not shown
//     for even the moment the new one is in flight.
export function useWriteTarget() {
  const [state, setState] = useState({ checking: true, data: null, error: false })
  const asked = useRef(0)
  const read = useCallback((hide) => {
    const mine = ++asked.current
    if (hide) setState({ checking: true, data: null, error: false })
    fetch('/api/vault/write-target', { cache: 'no-store' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((data) => { if (mine === asked.current) setState({ checking: false, data, error: false }) })
      .catch(() => { if (mine === asked.current) setState({ checking: false, data: null, error: true }) })
  }, [])
  useEffect(() => {
    read(false)
    // Skipped while the browser tab is hidden, like every useApi poll; the
    // visibility change below reads it again on the way back.
    const id = setInterval(() => { if (!document.hidden) read(false) }, 30000)
    const back = () => { if (!document.hidden) read(false) }
    document.addEventListener('visibilitychange', back)
    const on = () => read(true)
    window.addEventListener('bx:write-target', on)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('bx:write-target', on)
    }
  }, [read])
  return state
}
