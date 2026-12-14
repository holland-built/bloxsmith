import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { noteTenant, reloadFeed } from './api.js'
import { authFetch } from './authFetch.js'
import { getRef, setRef, setRefTenant, subscribeRef, validRef } from './changeRef.js'

// What this browser tab and the others tell each other: the account a tab found,
// and that a permission was changed. One channel for the whole tab, because a
// channel hears every other one, so two in one tab would answer each other.
// What another tab says arrives here as `bx:other-tab`.
let found = null // the account this tab last read
let told = null // one another tab named, which needs no telling back
let reads = 0 // useWriteTarget's reads are numbered over the whole tab,
let heard = 0 // so one component's late answer never undoes another's newer one
let channel = null
if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
  channel = new BroadcastChannel('bloxsmith.write-target')
  channel.onmessage = ({ data }) => {
    if (!data?.changed && (!data?.account || data.account === found)) return
    told = data.account ?? null
    window.dispatchEvent(new Event('bx:other-tab'))
  }
  window.addEventListener('bx:write-target', () => channel.postMessage({ changed: true }))
}

// Every answer of useWriteTarget passes here; the first one to name another
// account tells the other tabs and moves every page's reads to it.
function accountRead(account, order) {
  if (order < heard) return
  heard = order
  window.dispatchEvent(new Event('bx:account-read'))
  if (account === found) return
  const was = found
  found = account
  if (account !== told) channel?.postMessage({ account })
  told = null
  if (!was) return
  // Switched under the same saved account, the header's own read follows; a
  // different saved account moves every feed, that one too.
  const tenant = account.split('/')[0]
  if (isAccount(was, tenant)) reloadFeed('/api/vault/status')
  else noteTenant(tenant)
}

// Reads now, again when Settings, Provision or another browser tab changes the
// permission, and from nothing when the account itself changes.
function follow(load, moved) {
  const on = [['bx:write-target', load], ['bx:other-tab', load], ['bx:tenant-changed', moved]]
  load()
  on.forEach((e) => window.addEventListener(...e))
  return () => on.forEach((e) => window.removeEventListener(...e))
}

// Whether the active tenant takes changes. The server refuses every write to a
// read-only tenant (go/internal/server/writelock.go), so a page that shows a
// write button asks this first and says why the button is off, rather than
// letting a click fail. Unknown is not read-only: the server decides then.
// `read` says how far that answer is ('checking', 'known' or 'failed'), for a
// page that names the account beside Apply and so has to be sure of it.
const UNREAD = { readOnly: false, name: '', read: 'checking' }
export function useReadOnly() {
  const [state, setState] = useState(UNREAD)
  useEffect(() => {
    let live = true
    let seq = 0
    const load = async () => {
      // Only the newest answer counts: an older "writable" arriving after a
      // newer "read-only" must not switch Block back on.
      const mine = ++seq
      const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
      const d = r.ok ? r.data : null
      // A failed read never switches changes back on.
      if (live && mine === seq) setState((was) => ({ readOnly: d ? !!(d.known && d.writable === false) : was.readOnly, name: d?.label || d?.tenant || 'This tenant',
        id: d?.tenant, writable: !!(d?.known && d.writable), read: d ? 'known' : 'failed', reload: load }))
    }
    // Another browser tab moved to another account: what was read is about the
    // old one, so it goes before the new answer is even asked for.
    const moved = () => { setState(UNREAD); load() }
    const stop = follow(load, moved)
    return () => { live = false; stop() }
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
    // A reference typed for one account is never sent with a change to another.
    const moved = () => { setRefTenant(''); load() }
    const stop = follow(load, moved)
    return () => { live = false; stop() }
  }, [])
  return { on, ref, change: setRef, valid: validRef(ref) }
}

// The write target's id is "<account>/<switched account or ->"; the event names the first part.
export const isAccount = (target, tenant) => !!tenant && !!target && target.split('/')[0] === tenant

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
//
// A third, for a change made in another browser tab: this one asks again at once
// instead of at its next 30-second read. The message only says something may
// have changed, so what is on screen stays until an answer differs. That answer,
// a failed read or no answer in time replaces the verdict there and then.
const OTHER_TAB_MS = 8000
export function useWriteTarget() {
  const [state, setState] = useState({ checking: true, data: null, error: false })
  const asked = useRef(0)
  const account = useRef(null)
  const read = useCallback((hide, waitMs) => {
    const mine = ++asked.current
    const order = ++reads
    if (hide) setState({ checking: true, data: null, error: false })
    fetch('/api/vault/write-target', { cache: 'no-store', signal: waitMs ? AbortSignal.timeout(waitMs) : undefined })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((data) => {
        if (mine !== asked.current) return
        setState({ checking: false, data, error: false })
        if (!data?.known || !data.tenant) return
        account.current = data.tenant
        accountRead(data.tenant, order)
      })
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
    const elsewhere = () => read(false, OTHER_TAB_MS)
    const moved = (e) => { if (!isAccount(account.current, e.tenant)) read(true) }
    window.addEventListener('bx:write-target', on)
    window.addEventListener('bx:other-tab', elsewhere)
    window.addEventListener('bx:tenant-changed', moved)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('bx:write-target', on)
      window.removeEventListener('bx:other-tab', elsewhere)
      window.removeEventListener('bx:tenant-changed', moved)
    }
  }, [read])
  return state
}
