import { useEffect, useMemo, useState } from 'react'
import { isAccount, useWriteTarget } from '../../lib/writeTarget.js'
import { earlierDay, keepToday, newSince, NO_ACCOUNT, wrongNow } from './morning.js'

const keyFor = (tenant) => `bx:morning:${tenant}`
function load(tenant) {
  try { return JSON.parse(localStorage.getItem(keyFor(tenant)) || 'null') } catch { return null }
}
function save(tenant, kept) {
  try { localStorage.setItem(keyFor(tenant), JSON.stringify(kept)) } catch { /* storage off: nothing to compare with tomorrow */ }
}

/**
 * Today's problems against the last earlier day's, for the account the rows
 * belong to. `board` must hold nothing from the account before (useAccountFeed).
 */
export function useNewSince(board) {
  const target = useWriteTarget()
  const { data } = target
  const tenant = data?.known ? data.tenant : ''
  // After a switch the rows are the new account's before its name is read again.
  const [moved, setMoved] = useState('')
  useEffect(() => {
    const on = (e) => setMoved(e.tenant || '')
    window.addEventListener('bx:tenant-changed', on)
    return () => window.removeEventListener('bx:tenant-changed', on)
  }, [])
  const payload = board.data
  // A read that failed with nothing to show is still compared, as "Not compared".
  const sure = !!tenant && (!moved || isAccount(tenant, moved)) && (!!payload || board.feedDown)
  const old = board.inventoryStale
  const read = useMemo(() => {
    if (!sure) return null
    // A reading is kept under the time it was read, not the time this page
    // opened: Overview may have read it before midnight. One that could not be
    // read, or is an earlier copy, keeps nothing and is compared as of now.
    const ms = (!old && board.fetchedAt?.getTime()) || Date.now()
    const now = wrongNow(board)
    const was = load(tenant)
    // Another tab may have kept a newer reading since this one was read.
    const kept = keepToday(was, now, ms, Date.now())
    return { tenant, kept: kept === was ? null : kept, since: newSince(earlierDay(was, ms), now, ms) }
    // One reading is compared once: a render caused by the clock is not a reading.
  }, [sure, tenant, payload, old]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (read?.kept) save(read.tenant, read.kept) }, [read])
  if (read) return read.since
  return target.error || (data && !tenant) ? NO_ACCOUNT : null
}
