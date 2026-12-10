import { useEffect, useState, useSyncExternalStore } from 'react'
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

// A report is opt-in even on a read-only account. Clear the old answer while
// re-reading so a setting change cannot keep the previous account's report on.
export function useHealthReportSetting() {
  const [state, setState] = useState({ loading: true, enabled: false, name: '' })
  useEffect(() => {
    let live = true
    let seq = 0
    const load = async () => {
      const mine = ++seq
      setState({ loading: true, enabled: false, name: '' })
      const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
      if (!live || mine !== seq) return
      const d = r.data
      setState({ loading: false, enabled: !!(r.ok && d?.known && d.health_report), name: d?.label || d?.tenant || 'This account', tenant: d?.tenant || '', error: !r.ok || !d?.known ? (d?.reason || d?.error || 'Could not read the report setting.') : '' })
    }
    load()
    window.addEventListener('bx:write-target', load)
    return () => { live = false; window.removeEventListener('bx:write-target', load) }
  }, [])
  return state
}
