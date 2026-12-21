// What the Status column on Demos says, from the reads the demo pages already
// use. Each answer is { word, tone, built }: tone 'warn' needs a look, built
// says there is something to remove. A read that failed is never "not built".
import { demoState } from './demoExamples.js'

const CHECKING = { word: 'Checking…' }
const UNREAD = { word: "Couldn't check", tone: 'warn' }
export const NOT_CHECKED = { word: 'Not checked' }

const read = (api, has) => (api.error ? UNREAD : has(api.data) ? null : api.data ? UNREAD : CHECKING)

// `runs` are the ones still there; `ready` is the word their record uses for done.
function of(runs, ready, none) {
  if (!runs.length) return none
  const is = (...states) => runs.some((r) => states.includes(r.status))
  if (is('building')) return { word: 'Building', built: true }
  if (is('removing')) return { word: 'Being removed', built: true }
  if (is('failed', 'remove-failed')) return { word: 'Did not finish', tone: 'warn', built: true }
  if (runs.every((r) => r.status === ready)) return { word: runs.length === 1 ? 'Built' : `${runs.length} built`, built: true }
  return { word: 'Not known', tone: 'warn', built: true }
}
const mine = (runs, tenant) => runs.filter((r) => r.status !== 'removed' && (!r.tenant || r.tenant === tenant))

/** Demos built for one customer, and the regional job if one is going. What earlier regional jobs left is not recorded anywhere. */
export function networkStatus(desk, regional) {
  // One site from a template is not a demo. Someone who may not run it is told only that it runs.
  if (regional?.running && !regional.site) return { word: { make: 'Building', remove: 'Being removed' }[regional.kind] ?? 'A job is running', built: true }
  const wait = read(desk, (d) => Array.isArray(d?.runs))
  if (wait) return wait
  const runs = mine(desk.data.runs.filter((r) => r.job === 'demo'), desk.data.tenant)
  return of(runs, 'built', NOT_CHECKED)
}

export function serverStatus(api) {
  return read(api, (d) => Array.isArray(d?.runs)) ?? of(mine(api.data.runs, api.data.tenant), 'ready', { word: 'Not built' })
}

export function labStatus(api) {
  return read(api, (d) => Array.isArray(d?.builds)) ?? of(mine(api.data.builds, api.data.tenant), 'built', { word: 'Not built' })
}

export function examplesStatus(data) {
  const { state } = demoState(data)
  return { checking: CHECKING, unknown: UNREAD, conflict: { word: 'Name already used', tone: 'warn' }, none: { word: 'Not set up' },
    partial: { word: 'Partly set up', tone: 'warn', built: true }, ready: { word: 'Set up', built: true } }[state]
}
