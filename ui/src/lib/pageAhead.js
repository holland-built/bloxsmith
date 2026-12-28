// Only the reads that supply the first rows. The header already reads the
// full inventory for Addresses, Servers and Overview.
import { getRefreshMs } from './refresh.js'
import { getGroups, pageOn } from './groups.js'
import { pageHeld } from './wizardState.js'

export const PAGE_AGE = 30000
const zones = '/api/data?only=zones'
const dashboard = [
  zones, '/api/csp/host-triage', '/api/hub/security',
  '/api/incidents', '/api/csp/license-alerts', '/api/insights-v2',
  '/api/csp/asset-connectors?cached=1', '/api/best-practices?cached=1', '/api/csp-audit',
]
const tried = new Map()
let session
let writes = 0

export function readyAccount(status, target) {
  // Require positive answers from both the vault and the account check.
  if (!status?.ready || status.locked || !status.unlocked || !status.active || !status.groups || !target?.known) return ''
  return target.tenant?.split('/')[0] === status.active ? target.tenant : ''
}

export function stopAhead() {
  session?.controller.abort()
  session = null
}

// A change can invalidate even a page that isn't open. Don't keep its old
// rows or start more work while the change is on its way.
export function pauseForChange() {
  writes++
  stopAhead()
  return () => { writes--; prepare() }
}

export function historySince() {
  const history = session?.history
  return history && performance.now() - history.at < PAGE_AGE ? history.since : null
}

// The page calls this after it mounts, the header after the account check.
// Either one can finish first. A switch drops both the queue and its answers.
let page, account
export function mainPageOpened(current) {
  page = current
  if (current.id === 'history') tried.get(account)?.add('audit')
  prepare()
  return () => { if (page === current) page = null }
}

export function pageAccount(id) {
  if (id === account) return
  stopAhead()
  account = id
  prepare()
}

export function prepare() {
  if (!account || !page || session || writes || document.hidden || getRefreshMs() === null) return
  const s = session = { controller: new AbortController() }
  const signal = s.controller.signal
  const { loaders, api } = page
  const seen = tried.get(account) ?? new Set()
  tried.set(account, seen)
  const groups = getGroups()
  const allowed = () => session === s && groups === getGroups() && !writes && !pageHeld() && !document.hidden && getRefreshMs() !== null
  const on = id => pageOn(groups, id)
  const urls = on('dns') ? dashboard.filter(url => !url.startsWith('/api/best-practices') || on('best-practices')) : []
  for (const url of urls) api.keep(url, signal)
  if (on('network')) api.keep('/api/data', signal)

  for (const event of ['bx:vault-locked', 'bx:other-tab', 'bx:tenant-changed', 'bx:token-changed']) {
    window.addEventListener(event, () => pageAccount(''), { signal })
  }
  const run = async () => {
    for (const [id, load] of Object.entries(loaders)) {
      if (!allowed()) return
      if (!on(id) || seen.has(id)) continue
      seen.add(id)
      if (id !== page?.id) await load().catch(() => {})
    }
    if (!allowed()) return
    if (on('history') && !seen.has('audit') && !api.hasHistory()) {
      const { sinceIso } = await import('./changes.js')
      if (!allowed() || seen.has('audit')) return
      const since = sinceIso(Date.now())
      s.history = { since, at: performance.now() }
      const start = encodeURIComponent(since)
      const history = ['/api/csp-audit?since=' + start, '/api/csp-audit?kind=people&since=' + start]
      for (const url of history) api.keep(url, signal)
      urls.splice(1, 0, ...history)
    }
    if (on('history')) seen.add('audit')
    const next = async () => {
      while (urls.length && allowed()) {
        const url = urls.shift()
        if (seen.has(url)) continue
        seen.add(url)
        await api.read(url, signal)
      }
    }
    await Promise.all([next(), next()])
  }
  api.settled().then(() => {
    if (!allowed()) return
    const start = () => run().catch(() => {})
    if (window.requestIdleCallback) window.requestIdleCallback(start)
    else setTimeout(start, 0)
  })
}
