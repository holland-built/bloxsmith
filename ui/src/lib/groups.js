// The four parts that can be ticked on or off. The server enforces them
// (go/internal/server/groups.go); this hides what is off. The answer rides on
// GET /api/vault/status, which the app already reads. A server that says
// nothing is treated as everything on.
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { PARTS, partOf } from './parts.js'

export const GROUP_SWITCHES = PARTS.map(({ id, label }) => [id, label])

const ALL_ON = { dashboard: true, automation: true, reports: true, demos: true }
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

/** The parts that bring a page back. Make a change also holds Build a demo. */
export const partsFor = (id) => (id === 'automate' ? ['automation', 'demos'] : partOf(id) ? [partOf(id).id] : [])
export const pageOn = (groups, id) => { const ids = partsFor(id); return !ids.length || ids.some((g) => groups[g]) }

/** A Make a change job: Build a demo is Demos, every other one is Automation. */
export const jobOn = (groups, job) => !!groups[job === 'demo' ? 'demos' : 'automation']

/** Whether an #address inside the app leads to a part that is on. Any other link is not ours to hide. */
export function linkOn(groups, href) {
  if (!href?.startsWith('#')) return true
  const [id, query] = href.slice(1).split('?')
  const job = id === 'automate' && new URLSearchParams(query).get('job')
  return job ? jobOn(groups, job) : pageOn(groups, id)
}

/** The names of the ticks that would bring a page back, for the message on it. */
export const offNames = (ids) => ids.map((id) => GROUP_SWITCHES.find(([g]) => g === id)[1]).join(' or ')

/** The one part still on, which cannot be turned off: something must be left to show. */
export const lastOn = (groups) => { const on = GROUP_SWITCHES.filter(([id]) => groups[id]); return on.length === 1 ? on[0][0] : '' }
