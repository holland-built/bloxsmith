import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { noteAccount, noteTenant, reloadFeed } from './api.js'
import { authFetch } from './authFetch.js'
import { useGroups } from './groups.js'
import { getRef, setRef, setRefTenant, subscribeRef, validRef } from './changeRef.js'

// What this browser tab and the others tell each other: the account a tab found,
// and that a permission was changed. One channel for the whole tab, because a
// channel hears every other one, so two in one tab would answer each other.
// What another tab says arrives here as `bx:other-tab`.
let found = null // the account this tab last read
let told = null // one another tab named, which needs no telling back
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

// Every answer passes here; the first one to name another account tells the
// other tabs and has the header ask which saved account is in use. When that
// names another one too, every page starts afresh (noteTenant in api.js). Not
// from here, because a job being reviewed names the new account first and says
// why it has to be previewed again. An open report has no such review, and its
// figures may not wait, so it answers `bx:account-moved` and all move at once.
function accountRead(account) {
  window.dispatchEvent(new Event('bx:account-read'))
  if (account === found) return
  const was = found
  found = account
  if (account !== told) channel?.postMessage({ account })
  told = null
  // The first name is only remembered. Another account inside the same saved one
  // changes nothing in that list, so the pages start afresh from here.
  noteAccount(account)
  const tenant = account.split('/')[0]
  if (!was || isAccount(was, tenant)) return
  const report = !window.dispatchEvent(new Event('bx:account-moved', { cancelable: true }))
  if (report) noteTenant(tenant)
  else reloadFeed('/api/vault/status')
}

// The write target's id is "<account>/<switched account or ->"; the event names the first part.
export const isAccount = (target, tenant) => !!tenant && !!target && target.split('/')[0] === tenant

// ---------- the one read of the permission ----------
//
// Which account a change would land in, and whether it may be changed. Read once
// for the whole tab, so the header, every change button and the reference box
// always say the same.
//
// NOT useApi, deliberately: its guard is per url, not per request, so an older
// answer can land last and put a revoked "Changes allowed" back on screen. Here
// a new read replaces the one before it, and only the newest answer counts.
//
//   - A read that FAILS discards the old verdict, rather than leaving the last
//     good one looking current.
//   - So does no answer within WAIT_MS of the first read nothing has answered.
//     A newer read does not start that wait again. A late answer still counts.
//   - `bx:write-target` (Settings or Provision just changed it) hides the verdict
//     in the header until the new answer (`data`), while the page keeps the last
//     one (`was`), so a half-filled form or an open switch stays.
//   - A change in another browser tab is read at once, and what is on screen
//     stays until that answer differs.
const WAIT_MS = 8000
const POLL_MS = 30000
const START = { checking: true, data: null, was: null, error: false, needsRef: false }
let now = START
const watching = new Set()
let asked = 0
let onWay = null // what stops the read on its way
let wait // the time left for some read to answer
let poll

function say(next) {
  now = next
  watching.forEach((f) => f())
}
const fail = () => say({ ...START, checking: false, error: true, needsRef: now.needsRef })
const answered = () => { clearTimeout(wait); wait = undefined }

async function read(hide) {
  const mine = ++asked
  onWay?.abort()
  onWay = new AbortController()
  if (hide) say({ ...START, ...(hide === 'moved' ? {} : { was: now.data ?? now.was, needsRef: now.needsRef }) })
  wait ??= setTimeout(() => { wait = undefined; fail() }, WAIT_MS)
  const r = await authFetch('/api/vault/write-target', { cache: 'no-store', signal: onWay.signal })
  if (mine !== asked) return
  onWay = null
  answered()
  const data = r.ok ? r.data : null
  if (!data) { fail(); return }
  // The same answer again is no news, so nothing is drawn again for it.
  if (JSON.stringify(data) !== JSON.stringify(now.data)) say({ checking: false, data, was: null, error: false, needsRef: data.known ? !!data.require_ref : now.needsRef })
  if (data.known && data.tenant) accountRead(data.tenant)
}
const reload = () => read()

const ON = {
  'bx:write-target': () => read('hide'),
  'bx:other-tab': reload,
  // From nothing when another account is in use, unless this is where it was found.
  // A reference typed for one account is never sent with a change to another.
  'bx:tenant-changed': (e) => { if (!isAccount(found, e.tenant)) { setRefTenant(''); read('moved') } },
}
// Skipped while the browser tab is hidden, like every useApi poll; coming back reads again.
const whenSeen = () => { if (!document.hidden) read() }

function watch(f) {
  watching.add(f)
  if (watching.size === 1) {
    for (const [name, fn] of Object.entries(ON)) window.addEventListener(name, fn)
    document.addEventListener('visibilitychange', whenSeen)
    poll = setInterval(whenSeen, POLL_MS)
  }
  // Each part of the page asks as it opens; parts that open together share one read.
  if (!onWay) read()
  return () => {
    watching.delete(f)
    if (watching.size) return
    for (const [name, fn] of Object.entries(ON)) window.removeEventListener(name, fn)
    document.removeEventListener('visibilitychange', whenSeen)
    clearInterval(poll)
    answered()
    asked++
    onWay?.abort()
    onWay = null
    now = START
  }
}

// { checking, data, error }: for the header and the pages that need every field.
export const useWriteTarget = () => useSyncExternalStore(watch, () => now, () => START)

// Whether the account in use takes changes. The server refuses every write to a
// read-only account (go/internal/server/writelock.go), so a page that shows a
// change button asks this first rather than letting a click fail.
//
//   blocked   every change button uses this. On only when the last read said yes.
//   off       why, as the start of a sentence, or ''. True whenever blocked is.
//   partOff   the part this change belongs to is ticked off, so not even a preview is offered.
//   readOnly  only for the words "is read-only": the server said so.
//   read      'checking', 'known' or 'failed'. "Cannot tell" is failed too.
//
// `part` is whose change it is: a Dashboard page's own buttons are Automation's,
// so with Automation ticked off they say so and the server refuses them too.
export function useReadOnly(part = 'automation') {
  const t = useWriteTarget()
  const partOff = !useGroups()[part]
  return useMemo(() => {
    const data = t.data ?? t.was
    const known = !!data?.known
    const readOnly = known && data.writable === false
    const writable = known && !!data.writable
    const checking = !data && !t.error
    const off = partOff ? `${part === 'demos' ? 'Demos' : 'Automation'} is switched off` : writable ? '' : readOnly ? 'This account is look only'
      : checking ? 'Checking whether this account allows changes' : 'Could not check whether this account allows changes'
    return { blocked: partOff || !writable, off, partOff, readOnly, writable: writable && !partOff, data, id: data?.tenant, name: data?.label || data?.tenant || 'This account',
      read: known ? 'known' : checking ? 'checking' : 'failed', reload }
  }, [t, partOff, part])
}

// Whether the account asks for a change reference on every live change, and the
// reference typed so far (kept for the session, per account). Used by
// PreviewApply, so every page that applies a change gets the box. A failed read
// keeps both, so nothing typed is lost; the button beside it is off meanwhile.
export function useChangeRef() {
  const t = useWriteTarget()
  const ref = useSyncExternalStore(subscribeRef, getRef, () => '')
  const account = t.data?.known ? t.data.tenant || '' : null
  useEffect(() => { if (account !== null) setRefTenant(account) }, [account])
  return { on: t.needsRef, ref, change: setRef, valid: validRef(ref) }
}
