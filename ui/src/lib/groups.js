// The three switches in Settings (Product, Health check, Demo). The server
// enforces them (go/internal/server/groups.go); this hides what is off. The
// answer rides on GET /api/vault/status, which the app already reads. A server
// that says nothing is treated as everything on.
import { useSyncExternalStore } from 'react'

export const GROUP_SWITCHES = [
  ['product', 'Product', 'Everyday pages and jobs. Leave on for customers.'],
  ['health', 'Health check', 'Reports and checks that only read.'],
  ['demo', 'Demo', 'The lab wizard and other demo tools. They create and delete real items. Off by default.'],
]

// A page not listed (Search result) is never switched off.
export const PAGE_GROUPS = {
  overview: ['product'], network: ['product'], dns: ['product'], security: ['product'], infra: ['product'],
  assets: ['product'], incidents: ['product'], audit: ['product'], changes: ['product'], lists: ['product'],
  made: ['product'], ai: ['product'], chart: ['product'], value: ['product'],
  // One page with jobs from two groups (jobOn below).
  automate: ['product', 'demo'],
  daily: ['health'], 'best-practices': ['health'], 'health-report': ['health'], visibility: ['health'], drift: ['health'], 'protected-names': ['health'],
  // The index pages go when nothing on them is left.
  investigate: ['product', 'health'], reports: ['product', 'health'], demos: ['demo'],
  demo: ['demo'], 'protected-demo': ['demo'], lab: ['demo'],
}

const ALL_ON = { product: true, health: true, demo: true }
let current = ALL_ON
const listeners = new Set()

// The newest answer's number. A status poll that started before a save carries
// a lower one, and is ignored.
let rev = 0
const FIELDS = ['product', 'health', 'demo', 'damaged']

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

export const pageOn = (groups, id) => !PAGE_GROUPS[id] || PAGE_GROUPS[id].some((g) => groups[g])

/** An Automate job: Build a demo is Demo, every other one is Product. */
export const jobOn = (groups, job) => !!groups[job === 'demo' ? 'demo' : 'product']

/** The switch names that would bring a page back, for the message on it. */
export const offNames = (ids) => ids.map((id) => GROUP_SWITCHES.find(([g]) => g === id)[1]).join(' or ')
