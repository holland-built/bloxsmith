import { useEffect, useReducer, useRef } from 'react'
import { dropWaiting, holdPage, pageHeld, whenFree } from './wizardState.js'

// Another browser tab can move Bloxsmith to another Infoblox account while a
// change is on its way here. These two keep the change, and how it ended.

/**
 * Holds the page (wizardState.js) while `sending`: a change is on its way. How
 * it ended then stays until the next press, after that press has done its work.
 * Leaving the page ends it, so the next page never opens held.
 */
export function useHold(sending) {
  const frees = useRef([])
  useEffect(() => {
    if (!sending) return undefined
    const free = holdPage()
    frees.current.push(free)
    return () => document.addEventListener('click', () => setTimeout(free), { once: true, capture: true })
  }, [sending])
  useEffect(() => () => frees.current.splice(0).forEach((free) => free()), [])
}

/**
 * A feed (useApi) whose rows stay, as the old account's, while the page is held.
 * `kept` says they are: nothing in them may be changed on the account in use.
 * Bloxsmith's own record of jobs covers every account, so its newest answer is
 * used, still sorted for the old account. `key` is what was asked for, when that
 * can change: other rows asked for are never answered with the kept ones.
 */
export function useHeld(api, key) {
  const last = useRef(null)
  const moved = useRef(false)
  const asked = useRef(key)
  if (asked.current !== key) { asked.current = key; last.current = null }
  const [, draw] = useReducer((n) => n + 1, 0)
  useEffect(() => {
    const changed = () => { moved.current = pageHeld() }
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [])
  const { data } = api
  const kept = !!last.current && pageHeld() && (moved.current || (!!data && data.tenant !== last.current.tenant))
  if (!kept) { last.current = data; moved.current = false }
  useEffect(() => {
    if (!kept) return undefined
    whenFree(draw)
    return () => dropWaiting(draw)
  }, [kept])
  if (!kept) return { ...api, kept }
  return { ...api, kept, loading: false, data: data?.runs ? { ...data, tenant: last.current.tenant } : last.current }
}
