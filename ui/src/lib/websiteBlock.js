// Block this website (Search result and Security events): the check before it,
// what the answer means, and where each website's change stands. The list is the
// one set up for this Bloxsmith (BLOCK_LIST_ID), read by its id on the server
// (go/internal/server/lists.go blockListCheck), never one with a similar name.
import { useSyncExternalStore } from 'react'
import { authFetch } from './authFetch.js'
import { classifyIndicator } from './indicator.js'
import { failureText } from './api.js'
import { writeFailureText } from './writeFailure.js'

/** A website's name as it is sent: DNS records end theirs with a dot. */
export const siteOf = (q) => String(q ?? '').trim().replace(/\.$/, '')
/** Only a website can go on the list: never an IP, a network or a single word. */
export const isWebsite = (q) => classifyIndicator(q)?.kind === 'fqdn'

/** What the check says, from its reply: ready, unset (no list set up) or failed. */
export function readingOf(r) {
  const d = r.data
  if (r.ok && d?.ok && d.configured === false) return { state: 'unset' }
  if (!r.ok || !d?.ok) return { state: 'failed', why: (typeof d?.error === 'string' && d.error) || failureText(r.status, 'read the list') }
  if (typeof d.name !== 'string' || !d.name || !d.list) return { state: 'failed', why: "Infoblox did not say which list this is." }
  if (!d.account) return { state: 'failed', why: 'Bloxsmith cannot tell which Infoblox account this is.' }
  return { state: 'ready', list: d.list, name: d.name, account: d.account,
    policies: Array.isArray(d.policies) ? d.policies.map(String) : null,
    listed: typeof d.listed === 'boolean' ? d.listed : null,
    neverAdd: typeof d.never_add === 'boolean' ? d.never_add : null,
    // The name above it that is on the list: an entry covers every name under it.
    coveredBy: typeof d.covered_by === 'string' ? d.covered_by : '' }
}
export const checkSite = (site) =>
  authFetch(`/api/lists/items?id=blocked&site=${encodeURIComponent(site)}`, { cache: 'no-store' }).then(readingOf)

// Infoblox's own no, or a stop before anything was sent.
const REFUSED = /Nothing was changed\.?$|Nothing was sent\.?$|nothing was sent\b|^Infoblox refused the call/
/**
 * What a block or unblock came to. Only a list that was read back says "done".
 * Anything that is not a clear no is "unsure": it may have happened.
 */
export function blockOutcome({ status, ok, data }) {
  const said = typeof data?.error === 'string' ? data.error : ''
  if (ok && data?.outcome === 'verified') return { state: 'done' }
  if (status === 401) return { state: 'refused', text: 'A dashboard token is required. Open Settings at the top right, then Security, and enter the dashboard token.' }
  if (data?.outcome !== 'unverified' && (['not-sent', 'invalid'].includes(data?.outcome) || (status >= 400 && status < 500 && status !== 408) || REFUSED.test(said))) {
    return { state: 'refused', text: said || writeFailureText(status, data, 'change this list') }
  }
  return { state: 'unsure', text: said.match(/^Infoblox did not answer within \d+s\./)?.[0] ?? 'Bloxsmith did not get a clear answer.' }
}

// Where each website's change stands, kept outside the page: a list that
// refreshes, another search or a closed box never loses a change on its way.
const entries = new Map(), listeners = new Set()
const keyOf = (site) => siteOf(site).toLowerCase()
function put(site, entry) {
  if (entry) entries.set(keyOf(site), entry)
  else entries.delete(keyOf(site))
  for (const l of listeners) l()
}
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l) }
export const getBlock = (site) => entries.get(keyOf(site))
export const clearBlock = (site) => { if (getBlock(site)?.state !== 'sending') put(site, null) }
/**
 * What a new check says about an older result: on the list, or nothing left to
 * say. A check that could not tell, or of another account, leaves it as it was.
 */
export function settleBlock(site, reading) {
  const old = getBlock(site)
  if (!old || old.state === 'sending' || reading.state !== 'ready' || reading.listed === null || reading.account !== old.account) return
  put(site, reading.listed ? { ...old, action: 'block', state: 'done', list: reading.name, text: undefined, via: undefined, at: Date.now() } : null)
}
export const useBlock = (site) => useSyncExternalStore(subscribe, () => getBlock(site))

/** Sends one confirmed change, and only one while it is on its way. */
export async function sendBlock({ site, action, reading, accountName }) {
  if (reading?.state !== 'ready' || getBlock(site)?.state === 'sending') return
  const about = { action, list: reading.name, account: reading.account, accountName, coveredBy: reading.coveredBy }
  put(site, { ...about, state: 'sending' })
  const r = await authFetch(`/api/${action}-domain`, { method: 'POST',
    body: JSON.stringify({ domain: siteOf(site), account: reading.account, list: reading.list }) })
  put(site, { ...about, ...blockOutcome(r), at: Date.now(), via: r.data?._via })
  // The account or its permission may be another one by now: ask again.
  if (!r.ok && typeof window !== 'undefined') window.dispatchEvent(new Event('bx:write-target'))
}
