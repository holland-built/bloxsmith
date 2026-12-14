import { useEffect, useRef, useState } from 'react'

// Two ways a refresh must not take away what someone is reading, and one thing
// it must never bring back: what was read for another Infoblox account.

/** Runs `fn` when this page moves to another Infoblox account. */
export function useOnAccountChange(fn) {
  const latest = useRef(fn)
  latest.current = fn
  useEffect(() => {
    const changed = () => latest.current()
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [])
}

/**
 * A feed (useApi or useData) that holds nothing from the account before. useApi
 * keeps its last answer until the next one arrives, so after a switch the old
 * account's answer reads as nothing: still loading, or failed when the new read
 * failed. A poll that brings back the very same answer keeps the same object, so
 * the time of the read tells whether the new account has answered.
 */
export function useAccountFeed(api) {
  const [was, setWas] = useState(null)
  const [account, setAccount] = useState(0)
  useOnAccountChange(() => {
    setWas({ data: api.data, at: api.readAtRef.current })
    setAccount((n) => n + 1)
  })
  const { readAtRef } = api
  // An answer that says its own read failed holds nobody's numbers, and leaves no time.
  const waiting = was !== null && api.data !== null && api.data === was.data && readAtRef.current === was.at && api.data.availability !== 'error'
  // The same answer again causes no render of its own.
  useEffect(() => {
    if (!waiting) return undefined
    const id = setInterval(() => { if (readAtRef.current !== was.at) setWas(null) }, 500)
    return () => clearInterval(id)
  }, [waiting, was, readAtRef])
  return waiting ? { ...api, account, data: null, loading: !api.error, rows: () => [], status: () => 'error' } : { ...api, account }
}

/**
 * The last whole reading. `value` is what was just read and `good` says whether
 * it can be shown; when it cannot, the last one that could is returned with
 * `old: true` and the time it was read. `scope` names what was asked for (a
 * period): an answer for another scope is never used.
 */
export function useLastGood(value, good, { scope = '', readAt } = {}) {
  const last = useRef(null)
  useOnAccountChange(() => { last.current = null })
  if (last.current && last.current.scope !== scope) last.current = null
  if (good) last.current = { scope, value, at: readAt }
  if (good || !last.current) return { value, old: false, at: readAt }
  return { value: last.current.value, old: true, at: last.current.at }
}

/**
 * Keeps the row being shown in the list after a refresh took it out, marked as
 * no longer there. Returns [rows, onShown, row that has left or null].
 */
export function useKeptRow(rows, { scope = '' } = {}) {
  const [shownId, setShownId] = useState(null)
  const last = useRef({ scope, row: null })
  useOnAccountChange(() => { last.current = { scope, row: null } })
  if (last.current.scope !== scope) last.current = { scope, row: null }
  const row = shownId === null ? null : rows.find((r) => r.id === shownId)
  if (row) last.current.row = row
  const kept = last.current.row
  if (row || !kept || kept.id !== shownId) return [rows, setShownId, null]
  const left = { ...kept, note: 'No longer in this list', status: { word: 'No longer in this list', tone: 'neutral' }, left: true }
  return [[...rows, left], setShownId, left]
}
