import { useEffect, useMemo, useState } from 'react'
import { isAccount, useWriteTarget } from '../../lib/writeTarget.js'
import { keepToday, newSince, wrongNow } from './morning.js'

const keyFor = (tenant) => `bx:morning:${tenant}`
function load(tenant) {
  try { return JSON.parse(localStorage.getItem(keyFor(tenant)) || 'null') } catch { return null }
}
function save(tenant, kept) {
  try { localStorage.setItem(keyFor(tenant), JSON.stringify(kept)) } catch { /* storage off: nothing to compare with tomorrow */ }
}

/** Today's problems against the last earlier day's, for the account the rows belong to. */
export function useNewSince(board) {
  const { data } = useWriteTarget()
  const tenant = data?.known ? data.tenant : ''
  // After a switch the rows are the new account's before its name is read again.
  const [moved, setMoved] = useState('')
  useEffect(() => {
    const on = (e) => setMoved(e.tenant || '')
    window.addEventListener('bx:tenant-changed', on)
    return () => window.removeEventListener('bx:tenant-changed', on)
  }, [])
  const sure = !!tenant && (!moved || isAccount(tenant, moved)) && !!board.data
  const payload = board.data
  const old = board.inventoryStale
  const read = useMemo(() => {
    if (!sure) return null
    const ms = Date.now()
    const now = wrongNow(board)
    const kept = keepToday(load(tenant), now, ms)
    return { tenant, kept, since: newSince(kept.before, now, ms) }
    // One reading is compared once: a render caused by the clock is not a reading.
  }, [sure, tenant, payload, old]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (read) save(read.tenant, read.kept) }, [read])
  return read?.since ?? null
}
