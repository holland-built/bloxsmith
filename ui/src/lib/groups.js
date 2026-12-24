// The three parts that can be ticked on or off. The server enforces them
// (go/internal/server/groups.go); this hides what is off. The answer rides on
// GET /api/vault/status, which the app already reads. A server that says
// nothing is treated as everything on.
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { PARTS, partOf } from './parts.js'

export const GROUP_SWITCHES = PARTS.map(({ id, label }) => [id, label])

const ALL_ON = { dashboard: true, automation: true, reports: true }
const FIELDS = [...Object.keys(ALL_ON), 'damaged']
let current = ALL_ON
const listeners = new Set()

// The newest answer's number. A status poll that started before a save carries
// a lower one, and is ignored.
let rev = 0

export function setGroups(next) {
  if (!next || next.rev < rev) return
  rev = next.rev ?? rev
  if (FIELDS.every((f) => !!next[f] === !!current[f])) return
  current = next
  for (const l of listeners) l()
}

const subscribe = (l) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const getGroups = () => current
export const useGroups = () => useSyncExternalStore(subscribe, getGroups, getGroups)

/** Runs `fn` when a part is switched off, so nothing previewed before that can be applied once it is back on. */
export function useOnPartOff(part, fn) {
  const on = !!useGroups()[part]
  const was = useRef(on), latest = useRef(fn)
  latest.current = fn
  useEffect(() => {
    if (was.current && !on) latest.current()
    was.current = on
  }, [on])
}

/** The parts that bring a page back. */
export const partsFor = (id) => (partOf(id) ? [partOf(id).id] : [])
export const pageOn = (groups, id) => { const ids = partsFor(id); return !ids.length || ids.some((g) => groups[g]) }

/** Whether an #address inside the app leads to a part that is on. Any other link is not ours to hide. */
export function linkOn(groups, href) {
  if (!href?.startsWith('#')) return true
  return pageOn(groups, href.slice(1).split('?')[0])
}

/** The names of the ticks that would bring a page back, for the message on it. */
export const offNames = (ids) => ids.map((id) => GROUP_SWITCHES.find(([g]) => g === id)[1]).join(' or ')

/** The one part still on, which cannot be turned off: something must be left to show. */
export const lastOn = (groups) => { const on = GROUP_SWITCHES.filter(([id]) => groups[id]); return on.length === 1 ? on[0][0] : '' }
