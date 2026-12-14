import { useEffect, useRef, useState } from 'react'

// Two ways a refresh must not take away what someone is reading. Both let go of
// everything when the Infoblox account changes: the old account's answer stays
// on screen until the new one arrives, and is never taken up again after that.

function useAccountDrop(source, forget) {
  const now = useRef(source)
  now.current = source
  const dropped = useRef(null)
  const drop = useRef(forget)
  drop.current = forget
  useEffect(() => {
    const changed = () => { dropped.current = now.current; drop.current() }
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [])
  return source != null && source === dropped.current
}

/**
 * The last whole reading. `value` is what was just read and `good` says whether
 * it can be shown; when it cannot, the last one that could is returned with
 * `old: true` and the time it was read. `scope` names what was asked for (a
 * period): an answer for another scope is never used.
 */
export function useLastGood(value, good, { scope = '', source, readAt } = {}) {
  const last = useRef(null)
  const other = useAccountDrop(source, () => { last.current = null })
  if (last.current && last.current.scope !== scope) last.current = null
  if (good && !other) last.current = { scope, value, at: readAt }
  if (good || !last.current) return { value, old: false, at: readAt }
  return { value: last.current.value, old: true, at: last.current.at }
}

/**
 * Keeps the row being shown in the list after a refresh took it out, marked as
 * no longer there. Returns [rows, onShown, row that has left or null].
 */
export function useKeptRow(rows, { scope = '', source } = {}) {
  const [shownId, setShownId] = useState(null)
  const last = useRef({ scope, row: null })
  const other = useAccountDrop(source, () => { last.current = { scope, row: null } })
  if (last.current.scope !== scope) last.current = { scope, row: null }
  const row = shownId === null ? null : rows.find((r) => r.id === shownId)
  if (row && !other) last.current.row = row
  const kept = last.current.row
  if (row || !kept || kept.id !== shownId) return [rows, setShownId, null]
  const left = { ...kept, note: 'No longer in this list', status: { word: 'No longer in this list', tone: 'neutral' }, left: true }
  return [[...rows, left], setShownId, left]
}
