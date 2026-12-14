import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { authFetch } from './authFetch.js'
import { isAccount } from './writeTarget.js'

// One run of a long report at a time, kept outside its page: somebody can leave
// while it reads and find it again, and coming back never starts a second one.
// A run belongs to one Infoblox account. When the account changes, what was read
// for the old one goes, finished or not.
//
// A run: { account, data, error, loading, at, took, started }
//   at       when the data arrived (a Date), untouched by a later failure
//   took     how long that read took, in ms
//   started  performance.now() when the read in progress began

// A finished report opened again within this time is shown as it was read.
const KEEP_MS = 5 * 60 * 1000
const runs = new Map()
const listeners = new Set()
const tell = () => listeners.forEach((l) => l())
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l) }

// The account a page still names while the header finds out the new one. Nothing
// starts under that name until the permission read has answered again, or the
// account has come back to it.
let leaving = null

export function forgetRun(key) {
  const run = runs.get(key)
  if (!run) return
  run.stop?.abort()
  runs.delete(key)
  tell()
}

const put = (key, run, more) => {
  if (runs.get(key)?.id !== run.id) return false
  runs.set(key, { ...runs.get(key), ...more })
  tell()
  return true
}

// Whether the server is still on the account a run was started for. A read that
// cannot be answered is not a "no".
async function sameAccount(account) {
  if (!account) return true
  const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
  return !(r.ok && r.data?.known && r.data.tenant !== account)
}

let ids = 0
/** Starts a run unless one is already reading. `read(signal)` gives the data or throws. */
export async function startRun(key, read, { account = '', waitMs, check = sameAccount } = {}) {
  const was = runs.get(key)
  if (was?.loading) return
  const stop = new AbortController()
  const run = { id: ++ids, account, data: was?.data ?? null, at: was?.at ?? null, took: was?.took ?? null, error: null, loading: true, started: performance.now(), stop }
  runs.set(key, run)
  tell()
  const timer = waitMs ? setTimeout(() => stop.abort(), waitMs) : 0
  try {
    const data = await read(stop.signal)
    const now = runs.get(key)?.id === run.id ? runs.get(key).account : ''
    if (!(await check(now))) {
      if (runs.get(key)?.id !== run.id) return
      leaving = now
      forgetRun(key)
      window.dispatchEvent(new Event('bx:write-target'))
      return
    }
    put(key, run, { data, error: null, loading: false, at: new Date(), took: performance.now() - run.started, answered: performance.now() })
  } catch (e) {
    const error = stop.signal.aborted || e?.name === 'AbortError' ? new Error('Infoblox took too long to answer.') : e
    put(key, run, { error, loading: false })
  } finally {
    clearTimeout(timer)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('bx:account-read', () => { leaving = null })
  window.addEventListener('bx:tenant-changed', (e) => {
    if (isAccount(leaving, e.tenant)) leaving = null
    for (const [key, run] of [...runs]) {
      // Already the new account's: the header found out first.
      if (isAccount(run.account, e.tenant)) continue
      if (run.account) leaving = run.account
      run.stop?.abort()
      runs.delete(key)
    }
    tell()
  })
}

/**
 * Which account a report is for, and a number that changes with it. A page that
 * reads through useApi draws its report under that number as its key, so the
 * next account starts from nothing instead of under the last one's figures.
 * `setting` is the app's own answer: { loading, error, tenant, name }.
 */
export function useReportAccount(setting) {
  const known = !!setting && !setting.loading && !setting.error && !!setting.tenant
  const id = known ? setting.tenant : ''
  const [at, setAt] = useState({ id, number: 0, moved: false })
  // The account is being asked again: whatever it answers now is the one this number is for.
  if (!id && at.moved) setAt({ id: '', number: at.number, moved: false })
  if (id && id !== at.id) setAt({ id, number: at.number + (at.id && !at.moved ? 1 : 0), moved: false })
  useEffect(() => {
    const moved = (e) => setAt((a) => (isAccount(a.id, e.tenant) ? a : { id: a.id, number: a.number + 1, moved: true }))
    const atOnce = (e) => e.preventDefault() // see accountRead in writeTarget.js
    window.addEventListener('bx:tenant-changed', moved)
    window.addEventListener('bx:account-moved', atOnce)
    return () => {
      window.removeEventListener('bx:tenant-changed', moved)
      window.removeEventListener('bx:account-moved', atOnce)
    }
  }, [])
  return { id, number: at.number, name: known ? setting.name : '', error: !!setting?.error }
}

/** When a page's own reads began (performance.now()), and how many ms until every one had answered. */
export function useTook(loading) {
  const [since] = useState(() => performance.now())
  const [took, setTook] = useState(null)
  useEffect(() => { if (!loading) setTook((t) => t ?? performance.now() - since) }, [loading, since])
  return { since, took }
}

const NONE = { data: null, error: null, loading: false, at: null, took: null, started: null }

/**
 * The run of one report, started when its page opens.
 * `account` is '' while it is not known. `on`: true reads, false forgets what
 * was read, null waits.
 */
export function useReportRun(key, read, { account = '', on = true, waitMs }) {
  const held = useSyncExternalStore(subscribe, () => runs.get(key), () => undefined)
  // Never drawn under another account's name, not even for the moment before it is dropped.
  const run = held?.account && account && held.account !== account ? undefined : held
  const start = useCallback(() => startRun(key, read, { account, waitMs }), [key, read, account, waitMs])
  const none = !held
  // Coming back: a fresh or running report is the same one; a failed or old one is read again.
  const [arrived, setArrived] = useState(false)
  useEffect(() => {
    if (on === false) { forgetRun(key); return }
    if (on === null || (account && account === leaving)) return
    const now = runs.get(key)
    if (now?.account && account && now.account !== account) { forgetRun(key); return }
    if (now && account && !now.account) runs.set(key, { ...now, account })
    if (!now || (!arrived && !now.loading && (now.error || performance.now() - now.answered > KEEP_MS))) start()
    if (!arrived) setArrived(true)
  }, [key, account, on, none, arrived, start])
  return { ...(run ?? NONE), loading: run ? run.loading : on !== false, refetch: start }
}
