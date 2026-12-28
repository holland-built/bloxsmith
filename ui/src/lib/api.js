import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { PAGE_AGE, pageAccount, prepare, pauseForChange, stopAhead } from './pageAhead.js'
import { feedIntervalMs, getRefreshMs, isFeedDue } from './refresh.js'

// Why there is a timeout at all (unchanged): some feeds (e.g. /api/dns-analytics)
// hang forever server-side, and without a cap the panel shows an eternal
// skeleton instead of its Empty state. That reason still holds.
//
// The cold path used to need its own enlarged budget: a cold /api/data was
// measured at 17.1 / 23.0 / 25.8s (n=3), so a flat 12s aborted every first load
// and COLD_TIMEOUT_MS was set to 34_500 as an admitted stopgap, to be brought
// back down once the cold fetch got cheaper. v3.45.0 did that — it split the
// one 5,000-row subnet read into ten concurrent 500-row ones — so this was
// re-measured on 2026-08-02 against the dev server on the live tenant.
//
// Cold = server cache empty. Every sample was taken on a freshly restarted
// binary (a dev-serve rebuild empties the in-process TTL cache); samples the
// restart killed mid-flight, and samples a polling browser tab had already
// re-warmed, were discarded rather than counted. Every kept sample, in seconds:
//   cold /api/data      n=13  3.53 3.60 3.62 3.74 3.77 3.77 3.78 3.82 4.00
//                             4.08 4.13 4.15 7.49        median 3.78
//   cold /api/incidents n=6   3.35 3.47 3.61 3.63 4.10 4.50   median 3.62
//   warm, both routes   n=21  0.008 - 0.036
// The old 17-26s cold timings no longer reproduce at all.
//
// Applying the same rule the 34_500 was built from — worst sample plus one full
// observed spread — gives 7.49 + (7.49 - 3.35) = 11.6s pooled, and 11.4s for
// /api/data alone. Both fall BELOW the 12s warm guard, and a cold budget
// tighter than the warm one would be meaningless, since cold is by construction
// the slower of the two paths. So the cold budget is floored at the warm guard
// instead of being set to what the rule produced: 12_000 is that floor, not a
// measurement, and it is the one number here not taken from a sample.
//
// n=19 is still far too small to claim a p99 and none is claimed; run-to-run
// spread remains the only evidence of variability there is. All of it was
// collected on a busy machine (load average 5.5-7.8, concurrent builds running)
// — the 7.49s worst case landed inside one — so if these are wrong they are
// pessimistic. What has changed is that the cold path no longer needs a budget
// of its own, and a genuinely hung first load is now reported in 12s, not 34.5s.
export const COLD_TIMEOUT_MS = 12000
// Once a load has succeeded the data is server-cached (measured 0.02s warm), so
// the original 12s hang guard stays exactly as it was for every later request.
export const WARM_TIMEOUT_MS = 12000

// A cold budget for the endpoints that are genuinely, measurably slower than
// the sample the 12s above was drawn from — not an escape hatch to be sprinkled
// around. There is exactly one caller (Assets.jsx) and it carries the numbers.
//
// WHY AN OVERRIDE RATHER THAN A BIGGER GLOBAL. Raising COLD_TIMEOUT_MS would
// make every genuinely dead feed in the app take this long to say so, which is
// the regression the 12s figure was chosen to avoid. The slow endpoints are
// known and few, so they name themselves instead.
export const SLOW_COLD_TIMEOUT_MS = 30000

/**
 * Budget for a request: the cold one only until this hook has loaded once.
 * `coldMs` overrides the cold budget for one call site; the warm guard is
 * deliberately NOT overridable, because a warm read comes out of the server's
 * cache in ~0.02s and anything else is a hang whatever the endpoint.
 */
export function budgetMs(warm, coldMs) {
  return warm ? WARM_TIMEOUT_MS : (coldMs ?? COLD_TIMEOUT_MS)
}

/**
 * Abort signal that trips after ms. cancel() stops the timer so a request that
 * already finished is never aborted afterwards.
 */
export function abortAfter(ms) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), ms)
  return { signal: ac.signal, cancel: () => clearTimeout(t) }
}

/**
 * Should this failure be asked again, or is the answer final?
 *
 * Transient means a second ask could plausibly succeed: our own budget aborting
 * (which is the failure this whole mechanism exists for — under load a feed hit
 * the 12s guard above and the panel then stayed broken until a page reload), a
 * network-level fetch rejection, a 5xx, or a 429. A 400/403/404 answers the
 * same way forever, so retrying it only adds load to a server already in
 * trouble.
 *
 * The 429 branch is currently unreachable and included anyway. Checked on
 * 2026-08-08: this server has no inbound rate limiter, and every status it
 * writes is a literal (200, 404, 409, 425, 500, 503 — httpx.go:555 takes its
 * status from the caller, never from an upstream response). The only 429s in
 * go/ are ones it READS, from GitHub and Groq. Classifying it costs nothing and
 * is already right if a limiter or a proxy ever puts one in front.
 */
export function isTransientError(err) {
  if (!err) return false
  // Name rather than instanceof: the abort reason is a DOMException, and a
  // fetch that never connected rejects with a TypeError from another realm.
  if (err.name === 'AbortError' || err.name === 'TypeError') return true
  if (typeof err.status !== 'number') return false
  return err.status >= 500 || err.status === 429
}

// 2s, then 8s. A warm read answers in 0.008-0.036s, so the first retry catches
// a blip almost free without hammering a server that failed half a second ago.
// The second is deliberately longer than the worst cold load ever measured here
// (7.49s): a feed that just failed to answer inside 12s will not be healthy
// again in 500ms, so it gets one full worst-case load of room first. Two
// entries IS the cap — three attempts total, then a terminal state, because an
// unbounded retry is just poll under another name and leaves the manual button
// nothing to act on.
const RETRY_BASE_MS = [2000, 8000]

/**
 * Wait before the attempt after this one, or null when the budget is spent.
 *
 * Full jitter, x(0.5-1.5), not a polite +-10%: the observed failure mode is
 * every no-poll panel dying at once, so the job is spreading them across a
 * window, not nudging them. rng is injectable so tests assert the bounds
 * instead of sampling them.
 */
// True while the page is in a background tab. No page at all (a unit test, a
// server render) is not hidden.
const pageHidden = () => typeof document !== 'undefined' && document.hidden === true

/**
 * Whether two parsed API payloads say the same thing. Compared as JSON text
 * because that is what they arrived as; anything that will not serialise (a
 * cycle) counts as different, which only costs a re-render.
 */
export function sameJson(a, b) {
  if (a === b) return true
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

export function retryDelayMs(attempt, rng = Math.random) {
  const base = RETRY_BASE_MS[attempt - 1]
  if (base === undefined) return null
  return Math.round(base * (0.5 + rng()))
}

// ---------- which mounted feeds are currently broken ----------
//
// Module state read through useSyncExternalStore, the shape services.js already
// proves out, and for the same reason: every FeedUnavailable on every tab needs
// this answer and none of them sits in a subtree a provider could wrap. The
// alternative was threading a retry callback through 63 useApi call sites and
// 75 render sites by hand, which is the per-call-site mistake this codebase has
// already had to undo once.

const feeds = new Set() // entries: { failed, retrying, retry(delayMs), url, coldMs, reload(request), dropOlder(), forget(active) }
const feedListeners = new Set()
let feedSnapshot = { failed: false, retrying: false }

function publishFeeds() {
  let failed = false
  let retrying = false
  for (const feed of feeds) {
    if (feed.failed) failed = true
    if (feed.retrying) retrying = true
  }
  // Same object identity while nothing changed, which useSyncExternalStore
  // requires of getSnapshot.
  if (failed === feedSnapshot.failed && retrying === feedSnapshot.retrying) return
  feedSnapshot = { failed, retrying }
  for (const listener of feedListeners) listener()
}

function subscribeFeeds(listener) {
  feedListeners.add(listener)
  return () => feedListeners.delete(listener)
}

function getFeedSnapshot() {
  return feedSnapshot
}

// How many mounted components read a url. The header reads /api/data on every
// page, so it uses this to tell whether the page on screen reads it too: a
// failure nobody on the page shows is not worth a warning there (GUI audit E9).
// It shares the broken-feed listeners: a listener whose own answer did not
// change does not re-render.
function notifyWatchers() {
  for (const listener of feedListeners) listener()
}
// Which way each feed's data came: the Infoblox MCP or the API. The server
// adds `_via` to every reply that called Infoblox (go/internal/server/via.go);
// this keeps the latest per url. Each panel (Card) has a scope, and every
// useApi inside it adds its url there, so the line under the panel
// (components/ViaLine.jsx) says what that panel's own feeds said and nothing
// about the rest of the page. A panel fed from a page-wide read instead passes
// its own `via` (lib/via.js pickVia).
const viaByUrl = new Map()
let viaVersion = 0
function noteVia(url, via) {
  if (!url) return
  const next = via && typeof via === 'object' ? via : null
  if (sameJson(viaByUrl.get(url) ?? null, next)) return
  if (next) viaByUrl.set(url, next)
  else viaByUrl.delete(url)
  viaVersion += 1
  notifyWatchers()
}
/** Every way the page on screen was read, for the frame's bottom line. */
export function usePageVias() {
  const key = useSyncExternalStore(subscribeFeeds, () => viaVersion, () => 0)
  return useMemo(() => { void key; return [...viaByUrl.values()] }, [key])
}
export const ViaScope = createContext(null)
/** A panel's scope, and the `_via` summaries of the feeds read inside it. */
// A panel's scope comes from the grid when the panel is a grid item
// (components/ui.jsx CardGrid gives each item one), so a panel component that
// reads its feed before it draws its Card is covered too; else the Card's own.
export function useViaScope() {
  const outer = useContext(ViaScope)
  const [own] = useState(() => ({ urls: new Map(), version: 0 }))
  const scope = outer || own
  const key = useSyncExternalStore(subscribeFeeds, () => `${viaVersion}|${scope.version}`, () => '')
  const vias = useMemo(() => {
    void key
    return [...scope.urls.keys()].map((u) => viaByUrl.get(u)).filter(Boolean)
  }, [key, scope])
  return [scope, vias]
}
// Adds url to the panel scope this hook runs in, while it is mounted.
function useViaScopeUrl(url) {
  const scope = useContext(ViaScope)
  useEffect(() => {
    if (!scope || !url) return undefined
    scope.urls.set(url, (scope.urls.get(url) || 0) + 1)
    scope.version += 1
    notifyWatchers()
    return () => {
      const n = (scope.urls.get(url) || 1) - 1
      if (n > 0) scope.urls.set(url, n)
      else scope.urls.delete(url)
      scope.version += 1
      notifyWatchers()
    }
  }, [scope, url])
}
// For reads scheduled outside useApi, report the same source in the panel.
// clearOnLeave forgets it when the component goes, so a page that is closed
// does not leave its reason on the next page's bottom line.
export function useReadVia(url, via, { clearOnLeave = false } = {}) {
  useViaScopeUrl(url)
  useEffect(() => { noteVia(url, via) }, [url, via])
  useEffect(() => clearOnLeave ? () => noteVia(url, null) : undefined, [url, clearOnLeave])
}

export function useWatcherCount(url) {
  return useSyncExternalStore(
    subscribeFeeds,
    () => [...feeds].filter((feed) => feed.url === url).length,
    () => 0,
  )
}

/**
 * Is anything on the page broken, and is anything already trying again?
 * `failed` stays true while a retry is pending, so the pair tells "trying
 * again..." apart from "this is as far as it got, here is a button".
 */
export function useFeedRecovery() {
  return useSyncExternalStore(subscribeFeeds, getFeedSnapshot, getFeedSnapshot)
}

// 401 and 403 will not change on a retry. An error from useApi carries `.status`;
// the many panels pass only its message, as "403 Forbidden" or with a lead-in
// such as "could not load incidents: 403 Forbidden".
export const NO_PERMISSION = "You don't have permission to see this. Check the key in Settings."
// The sentence go/internal/mcp/mcp.go RefusedReason writes. It names the fix, so
// it is shown as it is.
const REFUSED_CALL = /\bInfoblox refused the call \(HTTP (?:401|403)\)\./
export function isNoPermission(error) {
  if (error?.status === 401 || error?.status === 403) return true
  const text = String(error?.message ?? error ?? '')
  return text === NO_PERMISSION || REFUSED_CALL.test(text)
    || /(?:(?:^|:\s*)(?:401|403)(?:\s+(?:Unauthorized|Forbidden))?\s*$)|\(status (?:401|403)\)\.?\s*$/.test(text)
}
export function noPermissionText(error) {
  const text = String(error?.message ?? error ?? '')
  return REFUSED_CALL.test(text) ? text : NO_PERMISSION
}

// A failed read that gave no reason, in words that say WHO failed (GUI audit
// round 2, R2-E2, R2-C3). Bloxsmith answers 502 when Infoblox failed it
// (go/internal/server/ipam.go writeUpstreamError) and 504 when Infoblox was too
// slow; any other bare failure is Bloxsmith's own. No "try again" here: the
// line under a failed panel already says it is trying again, or offers the
// button once it has stopped.
function noReason(status) {
  if (status === 502) return 'Infoblox did not answer properly.'
  if (status === 504) return 'Infoblox did not answer in time.'
  return 'Bloxsmith had a problem reading this.'
}

/**
 * The reason a failed answer gives, or '' when it gives none. A list read that
 * Infoblox failed carries Infoblox's own words in `upstream`
 * (go/internal/server/ipam.go writeUpstreamError); everything else says why in
 * `error`.
 */
export function serverReason(body) {
  const upstream = typeof body?.upstream === 'string' ? body.upstream.trim() : ''
  if (upstream) return `Infoblox said: ${upstream}`
  // Bloxsmith's own messages wrap Go errors ("could not read the list of
  // changes: open /Users/…/runs.json: …"). Keep the sentence, drop the wrapped
  // part, which can carry a local file path.
  const own = typeof body?.error === 'string' ? body.error.split(': ')[0].trim() : ''
  // Go errors start lower case; on screen a reason is a sentence (R2-C6).
  return own && own[0].toUpperCase() + own.slice(1)
}

/**
 * A failed request in words: what could not be done and what to do next, for
 * when the server sent no message of its own. `what` starts with a verb.
 * `retryShown`: the panel draws its own Try again button beside the text, so
 * the text does not say it a second time (GUI audit R3-C7).
 */
export function failureText(status, what, { retryShown = false } = {}) {
  if (isNoPermission({ status })) return NO_PERMISSION
  return retryShown ? `Could not ${what}.` : `Could not ${what}. Try again in a moment.`
}

/**
 * Load every currently-failed feed again with its attempt budget reset —
 * including polling ones, which otherwise wait out their interval. Spread over
 * 0-500ms because one click can fire every panel on the page at once.
 */
export function retryFailedFeeds() {
  for (const feed of feeds) {
    if (feed.failed) feed.retry(Math.round(Math.random() * 500))
  }
}

// ---------- adopting a result somebody else just fetched ----------
//
// THE DEFECT. GET /api/data was fetched TWICE on every Overview load, ~294KB
// each. Measured on the live tenant 2026-08-27 from a Playwright request trace:
//
//   t=39ms   ConnStatus, in the header, poll 60000   ends t=70ms
//   t=331ms  the Overview tab itself, poll 30000     ends t=388ms
//
// Two mounted components asking the same url, 261ms apart. They are NOT
// concurrent, so de-duplicating in-flight requests would not have caught it —
// the first was long finished before the second began. What catches it is a
// freshness window: a caller that is about to ask for something another caller
// finished moments ago takes that answer instead.
//
// WHY THERE IS NO SHARED REQUEST HERE. The obvious design — one shared promise
// per url that late callers join — was written out and reviewed, and it needed a
// shared AbortController with a waiter count, a hard request deadline, a
// generation fence against forced refetches racing older responses, and
// coordinated retry state so two callers of one url could not disagree about
// whether it had failed. Every one of those exists only because a request is
// shared WHILE IN FLIGHT. Nothing here is: each caller still owns its own fetch,
// its own timeout, its own abort and its own retry exactly as before. The only
// new thing a caller can do is decline to start one.
//
// ONLY SUCCESSES ARE PUBLISHED, and that is what keeps this small. An adopted
// error would have to reproduce failuresRef, the retry timer and the feeds
// registry's failed/retrying pair; an adopted vault-locked would swallow one of
// the two `bx:vault-locked` events a 503 raises today. Neither is worth the
// risk for a saving that only matters on the happy path, so a failure and a
// locked vault are never written here and every caller fetches them itself. The
// error and locked paths are therefore byte-identical to what they were.
//
// WHAT THIS DOES NOT FIX. Adoption needs a SETTLED result, and a second asker
// that arrives while the first is still answering waits only JOIN_GRACE_MS
// (150ms) for it. That covers a warm read, 8ms to 36ms per the measurements at
// the top of this file. On a COLD load /api/data takes 3.5-7.5s, ConnStatus is
// still in flight when Overview mounts, the wait runs out, and both fetch
// exactly as before. That is the honest bound: this halves the steady-state
// polling load, which is where the server cost actually lives, and does nothing
// for the first cold load of a session.
//
// THE WAIT EXISTS BECAUSE A DELAY THAT HID THE RACE WENT AWAY (2026-10-02). The
// two askers used to mount ~280ms apart, because React holds back the reveal of
// a lazy tab for ~300ms after it has shown the loading fallback. A lighter first
// render stopped the fallback being committed at all, the tab mounted 14ms after
// the header, and the second request left before the first had been published:
// tests/duplicate-fetch.spec.ts went from 1 request to 2. The 280ms was never a
// contract; the wait makes the property hold without it.
//
// AND ONE ACCEPTED COST, WRITTEN DOWN RATHER THAN DISCOVERED LATER. If the vault
// locks inside the window, a caller that adopts the success from just before it
// does not make the request that would have returned 503, and so does not raise
// the `bx:vault-locked` that request would have raised. It finds out on its next
// poll instead — up to 30s later.
//
// That is survivable ONLY because the lock has its own signal that this does not
// touch: ConnStatus polls /api/vault/status every 30s and adopts only an answer
// from the 2s before (in practice VaultGate's, at boot), and
// `status.ready === false` drives the same locked state that the event does. A
// 503 on /api/data is the secondary detector, not the primary one. If that ever
// stops being true — if /api/data's 503 becomes the only way the app learns the
// vault is shut — this option has to come off that call site.
const adopting = new Set() // urls some mounted hook has opted in to
const adoptCounts = new Map() // url -> how many mounted hooks opted in, so the last one out clears it
const lastOk = new Map() // url -> { json, at, seq }
const seqByUrl = new Map() // url -> the sequence number of the newest request STARTED
const asking = new Map() // url -> { settled } for a request an opted-in hook sent and has not heard back from

/**
 * Options for a picker list (zones, IP spaces, templates, chart options) that
 * several panels on one page read at the same moment. The panels mount together,
 * so the first one's answer, or its request still in flight, serves the rest:
 * Self-service used to send two zone lists and three space lists on every visit.
 * 2s, the same window the header and Overview share /api/data with: wide enough
 * for panels mounting together, far too narrow to stand in for a later re-read.
 * None of these call sites polls or refetches, so nothing here can hand a list
 * from before a change to a panel that asked after it.
 */
export const SHARE_PICKER = { adoptIfFresherThan: 2000 }

// How long a second asker waits for a first that is still answering, before
// sending its own. Warm answers take 8-36ms (see the measurements above), so this
// is long enough to cover them and short enough that a cold 3.5-7.5s read costs
// the second asker at most this much extra before it does what it always did.
const JOIN_GRACE_MS = 150

// Exported for ui/src/lib/api.test.js only. Module state outlives a test, so a
// test that seeds a fresh result would otherwise leak it into the next one and
// turn an assertion about fetching into an assertion about ordering.
export function __resetAdoptionForTests() {
  adopting.clear()
  adoptCounts.clear()
  lastOk.clear()
  seqByUrl.clear()
  asking.clear()
  holding.clear()
  coming.clear()
  refreshRun += 1
  knownTenant = null
  knownAccount = null
}

/**
 * Record that a request for this url is in the air, and return the function that
 * says it has come back (answered, failed or aborted — anything). Only for a url
 * somebody has opted in to, for the same reason claimSeq is.
 */
function startAsking(url) {
  let finish
  const entry = { settled: new Promise((resolve) => { finish = resolve }) }
  asking.set(url, entry)
  return () => {
    if (asking.get(url) === entry) asking.delete(url)
    finish()
  }
}

/** The next sequence number for this url, claimed when a request starts. */
let sequence = 0
function claimSeq(url) {
  const next = ++sequence
  seqByUrl.set(url, next)
  return next
}

/**
 * Record a successful body, if this request is still the newest one started for
 * its url.
 *
 * The sequence check is the whole point. Responses do not necessarily settle in
 * the order they were sent: a slow request started first can land after a fast
 * one started second, and without this an older payload would overwrite a newer
 * one and the next caller would adopt stale data believing it fresh.
 */
function publishOk(url, seq, json, sentAt) {
  if (!adopting.has(url)) return // nothing reads it, so nothing is kept
  if (seq !== seqByUrl.get(url)) return // superseded while in flight
  // Cloned on the way IN as well as on the way out. The fetching hook has
  // already been handed `json`, and a panel that sorts or splices its slice in
  // place would otherwise be editing what the next adopter is about to receive.
  // Two clones is the price of two callers never sharing one mutable payload.
  lastOk.set(url, { json: structuredClone(json), at: performance.now(), readAt: new Date(), sentAt, seq })
}

/**
 * The body another caller finished within `withinMs`, or null.
 *
 * TWO conditions, and the second is the one that is easy to leave out. Recent is
 * not sufficient: a newer request may already have been STARTED for this url —
 * and may already have failed — while this entry is still inside the window.
 * Adopting it then would hand out a result that has been superseded. So the
 * entry must also be the one belonging to the newest request started, which is
 * what makes `lastOk` mean "the current answer" rather than "the last answer".
 *
 * Nothing is deleted here. A miss is specific to the caller that asked, because
 * the window is the CALLER's, and another watcher with a longer window could
 * still be entitled to the same entry. Expiry belongs to the watcher cleanup,
 * which drops the whole url when the last one leaves.
 */
function freshOk(url, withinMs) {
  const hit = lastOk.get(url)
  if (!hit) return null
  if (hit.seq !== seqByUrl.get(url)) return null
  return performance.now() - hit.at <= withinMs ? hit : null
}

/**
 * Offer a success fetched OUTSIDE useApi to the hooks that opt in to adopting
 * this url, on exactly the terms a hook's own success is offered: newest request
 * wins, a caller's window decides, failures are never offered.
 *
 * For a read that must stay a plain fetch and that finishes just before the
 * hooks wanting the same answer mount. VaultGate is the one caller: it reads
 * /api/vault/status to decide whether to draw the app at all, and the header's
 * ConnStatus, mounting a moment later, used to read it again at once.
 *
 * Unlike a hook's own success this is kept even before anyone has opted in,
 * because the hooks it is for do not exist yet when it lands. One entry per url,
 * overwritten each time, so it cannot grow; the last watcher leaving drops it as
 * usual.
 */
export function shareResult(url, json) {
  const seq = claimSeq(url)
  lastOk.set(url, { json: structuredClone(json), at: performance.now(), seq })
}

function watch(url) {
  const n = (adoptCounts.get(url) ?? 0) + 1
  adoptCounts.set(url, n)
  adopting.add(url)
  return () => {
    const left = (adoptCounts.get(url) ?? 1) - 1
    if (left > 0) {
      adoptCounts.set(url, left)
      return
    }
    adoptCounts.delete(url)
    adopting.delete(url)
    lastOk.delete(url)
    seqByUrl.delete(url)
  }
}

// The queue is another watcher, so the page and the queue share ordering,
// answers and cleanup. Only a page opening can take an answer from it.
const opening = Symbol()
const kept = new Map()

function usable(url, json) {
  if (!json || typeof json !== 'object' || json.locked || json.ok === false || json.status === 'error' || json.availability === 'error' || json.permission_denied || json.error || json._totals?.stale) return false
  if (url === '/api/data?only=zones') return Array.isArray(json.zones) && ['empty', 'ok'].includes(json._meta?.zones)
  return true
}

export const pageFeeds = {
  settled: () => Promise.allSettled([...feeds].map(f => f.pending)),
  hasHistory: () => [...feeds].some(f => f.url?.startsWith('/api/csp-audit?') && f.url.includes('since=') && !f.url.includes('until=')),
  keep(url, signal) {
    const release = watch(url)
    kept.set(url, {})
    signal.addEventListener('abort', () => {
      kept.delete(url)
      lastOk.delete(url)
      claimSeq(url)
      release()
    }, { once: true })
  },
  async read(url, signal) {
    const entry = kept.get(url)
    if (!entry || signal.aborted || asking.has(url) || [...feeds].some(f => f.url === url) || freshOk(url, PAGE_AGE)) return
    const seq = claimSeq(url)
    const sentAt = new Date()
    const budget = abortAfter(url.includes('kind=people') || url.includes('cached=1') ? SLOW_COLD_TIMEOUT_MS : COLD_TIMEOUT_MS)
    const load = async () => {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.any([signal, budget.signal]) })
      if (!res.ok) {
        if (res.status === 503) {
          const body = await res.json()
          if (!signal.aborted && (body?.locked || body?.error === 'vault locked')) pageAccount('')
        }
        return
      }
      const json = await res.json()
      if (!signal.aborted && usable(url, json)) publishOk(url, seq, json, sentAt)
    }
    entry.pending = load().catch(() => {}).finally(budget.cancel)
    await entry.pending
    entry.pending = null
  },
}

// ---------- Refresh now ----------
//
// One request per url however many panels show it, because a page can mount the
// same url several times and the server has just been told to forget its cache.
// The panels share the one Response by each reading their own clone, so each
// still gets its own object and runs its own success, failure and retry path.

/** A request Refresh now already sent, handed to each panel showing that url. */
class RefreshRequest {
  constructor(response) {
    this.response = response
    this.sentAt = new Date()
  }
}

const holding = new Map() // panel -> the url Refresh now is about to reload for it
// Urls about to be reloaded for a new tenant. A page drawn afresh for that
// tenant waits for the same request instead of sending a second one.
const coming = new Set()
let refreshRun = 0 // a newer run, or a tenant change, abandons the one before
let knownTenant = null

function sendRefresh(url) {
  coming.delete(url)
  const panels = [...feeds].filter((feed) => feed.url === url)
  for (const panel of panels) holding.delete(panel)
  if (!panels.length) return Promise.resolve()
  // The server's cache was just cleared, so this is a cold read for every panel.
  const { signal, cancel } = abortAfter(Math.max(...panels.map((p) => p.coldMs ?? COLD_TIMEOUT_MS)))
  const request = new RefreshRequest(fetch(url, { cache: 'no-store', signal }))
  return Promise.allSettled(panels.map((panel) => panel.reload(request))).finally(cancel)
}

/** Reload one url now, on every panel showing it. */
export const reloadFeed = (url) => sendRefresh(url)

function forgetAnswers() {
  lastOk.clear()
  asking.clear()
  for (const url of adopting) claimSeq(url) // an answer still in flight is no longer the newest
}

// A header read can finish between preview and apply, even with no idle
// work left. Neither that nor a read started during the change can be reused.
export function sendingChange() {
  const resume = pauseForChange()
  forgetAnswers()
  return () => {
    forgetAnswers()
    resume()
  }
}

/**
 * Reload every mounted feed now, spread over 0-500ms, one request per url.
 * Answers already on their way are ignored from this moment, and so is anything
 * a panel could have adopted from before it. `bust: false` is for a tenant
 * change, where the server has already rotated its cache.
 */
export async function refreshFeeds({ bust = true } = {}) {
  stopAhead()
  const run = ++refreshRun
  holding.clear()
  coming.clear()
  for (const feed of feeds) {
    feed.dropOlder()
    if (feed.url) holding.set(feed, feed.url)
  }
  forgetAnswers()

  if (bust) {
    // A failed clear still reloads: the panels get the server's cached answer,
    // which is no worse than what a timer would have fetched.
    const { signal, cancel } = abortAfter(WARM_TIMEOUT_MS)
    await fetch('/api/cache-bust', { cache: 'no-store', signal }).catch(() => {}).finally(cancel)
    if (run !== refreshRun) return
    // Pages that read on their own, outside these feeds (Visibility), reload on this.
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('bx:refreshed'))
  }

  // Read after the clear, so a panel that mounted while it ran is included.
  const urls = new Set()
  for (const feed of feeds) {
    if (!feed.url) continue
    urls.add(feed.url)
    holding.set(feed, feed.url)
    if (!bust) coming.add(feed.url)
  }
  // A tenant change draws pages afresh first, so their panels are in on the request.
  const wait = bust ? 0 : 100
  await Promise.all([...urls].map((url) => new Promise((done) => {
    setTimeout(() => {
      if (run !== refreshRun) done()
      else sendRefresh(url).then(done)
    }, Math.round(wait + Math.random() * (500 - wait)))
  })))
  if (run === refreshRun) prepare()
}

/**
 * Tell the feeds which tenant the server is on. When it changes without a page
 * reload (another browser tab switched it), whatever is still on its way
 * belongs to the old tenant, so it is dropped and every feed asks again.
 */
export function noteTenant(active) {
  if (!active) { pageAccount(''); return undefined }
  const was = knownTenant
  if (was && was !== active) pageAccount('')
  knownTenant = active
  if (was === null || was === active) return undefined
  return startAfresh()
}

let knownAccount = null

/**
 * The same for `<tenant>/<account>`, which names the account a tenant is
 * switched into (/api/vault/write-target). Only a move inside one tenant counts
 * here: noteTenant answers for the tenant itself, so a switch is told once.
 */
export function noteAccount(id) {
  if (!id) { pageAccount(''); return undefined }
  const was = knownAccount
  if (was && was !== id) pageAccount('')
  knownAccount = id
  const tenant = (v) => v.split('/')[0]
  if (was === null || was === id || tenant(was) !== tenant(id)) return undefined
  return startAfresh()
}

function startAfresh() {
  // Forms kept from the account before (Automate's jobs and their previews)
  // start afresh, so nothing filled or previewed there runs on this one.
  // What the feeds hold goes at once, not when the new answers come: a read that
  // then fails would leave the old account's rows on screen as the new one's.
  for (const feed of feeds) feed.forget(knownTenant)
  // `tenant` is the new account, for a page that may have found out already.
  if (typeof window !== 'undefined') window.dispatchEvent(Object.assign(new Event('bx:tenant-changed'), { tenant: knownTenant }))
  return refreshFeeds({ bust: false })
}

// performance.now(), NOT Date.now(), and this is not a style preference.
//
// Date.now() is the WALL clock. It jumps: an NTP correction, a laptop waking
// from sleep, an operator fixing their timezone. An elapsed interval measured
// across a backwards jump goes negative and every stale entry reads as fresh;
// across a forwards jump a fresh one reads as expired. performance.now() is
// monotonic and immune to both.
//
// It was also wrong under test, which is how this was caught rather than
// reasoned about. tests/page-fixtures.ts calls page.clock.setFixedTime() so
// that rendered "3 hours ago" strings cannot drift between runs — which FREEZES
// Date.now(). With a frozen wall clock every entry was 0ms old forever, so
// adoption never expired, Overview's 30s poll took the mount result again
// instead of fetching, and the two specs that drive a real re-poll
// (keyboard-reach.spec.ts:157 and layout-drag.spec.ts:443) both failed. A
// timer that never expires is a cache that never refreshes.

/**
 * Fetch a URL, optionally polling on an interval.
 * Returns { data, error, loading, retrying, refetch }.
 *
 * `adoptIfFresherThan` (ms) lets this call site skip its own request when
 * another caller of the same url finished one that recently, and take that
 * result instead. Opt-in per call site, and deliberately not a default: it is a
 * change to what "poll every N seconds" means, and it is only ever right where
 * two components genuinely want the same bytes at the same moment. See the
 * block above for why only successes are shared and what this does not fix.
 *
 * FOR POLLING CALL SITES. An adopted result does not schedule a retry, because
 * there is nothing to retry — no request was made. A polling call site already
 * never schedules its own retry (the poll IS the retry), so this matches how
 * such a call site behaves today rather than inventing an exception for it.
 *
 * `live: true` marks a feed that reports connection state or a job in progress.
 * It keeps its own poll whatever the header's refresh choice says, including Off.
 */
export function useApi(url, { firstRows = false, poll, coldMs, adoptIfFresherThan, live: liveFeed = false, waitForRefetch = false } = {}) {
  useViaScopeUrl(url)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [retrying, setRetrying] = useState(false)
  const aliveRef = useRef(true)
  // Which run of the url effect this is. aliveRef alone cannot tell an answer
  // to an earlier request from one to the current request: it goes false when
  // the url changes and true again when the next effect runs, so an answer for
  // the old url that landed after that was applied as the new url's data.
  // Provision's Block picker showed one space's blocks under another that way
  // (pick space A, then B before A's blocks arrive). A counter rather than the
  // url itself, because A -> B -> A would make the first A request look current
  // again, and so would StrictMode running the effect twice.
  const genRef = useRef(0)
  // The url the held state (data, error, retrying) belongs to. When the url
  // changes, the url effect clears that state and sets this; until it has, the
  // hook hands out nothing from the old url and reports loading. State is
  // cleared on EVERY change, so A -> B -> A cannot bring A's old data, error or
  // retry back before the new A request answers.
  const [forUrl, setForUrl] = useState(url)
  const heldUrlRef = useRef(url)
  // The url this hook wants now, set during render. A caller can keep an old
  // refetch (an async click handler, say) and call it after the url changed;
  // that load would fetch the old url under the new run and could land last.
  const urlRef = useRef(url)
  urlRef.current = url
  const joiningRef = useRef(false) // a wait for another asker's answer is pending
  const warmRef = useRef(false) // flips once a load has succeeded for this url
  // performance.now() of this url's last answer, fetched or adopted; null until
  // one has landed. Read only by the return-to-tab check below.
  const answeredAtRef = useRef(null)
  // The wall-clock time of the last read that brought data back. A ref, so an
  // identical poll still causes no render. A failure leaves it alone, and so does
  // a 200 whose own availability says the read behind it failed.
  const readAtRef = useRef(null)
  // When the request behind that answer was sent. A slow answer can arrive
  // after midnight and still hold nothing from after it.
  const askedAtRef = useRef(null)
  const failuresRef = useRef(0) // consecutive failures for this url
  const retryTimerRef = useRef(null)
  // Requests are numbered so an older answer can never replace a newer one.
  // floorRef is raised by Refresh now; landedRef is the newest that has settled.
  const requestRef = useRef(0)
  const floorRef = useRef(0)
  const takeoversRef = useRef(0) // how many times Refresh now has taken this panel over
  const landedRef = useRef(0)
  const ticksRef = useRef(0) // poll ticks since this feed last loaded by itself
  // One stable object for the whole life of the hook; only its fields change,
  // so the registry never has to re-register to stay current.
  const entryRef = useRef({ failed: false, retrying: false, retry: null })

  // What belongs to the url asked for now. Data and error are handed out, and
  // mirrored into the feeds registry, only for the url they came from, so a
  // url change never shows the previous url's rows, failure or retry.
  const fresh = forUrl === url
  const shownError = fresh ? error : null
  const shownRetrying = fresh ? retrying : false

  // Named so the retry timer can call it without a ref hop.
  const load = useCallback(function run(waited) {
    // A load kept from an earlier render, for a url this hook no longer wants,
    // sends nothing.
    if (!url || urlRef.current !== url) return
    const refresh = waited instanceof RefreshRequest ? waited : null
    // Refresh now is about to reload this url, so nothing else asks meanwhile.
    if (!refresh && (holding.get(entryRef.current) === url || coming.has(url))) return
    // Mounted, AND still the url effect run this request was made in.
    const gen = genRef.current
    const live = () => aliveRef.current && genRef.current === gen

    // Somebody else asked for this a moment ago. Take their answer and make no
    // request at all. Everything set here is what this hook's own success path
    // would have set, and nothing else: no `bx:vault-locked` (only a 503 raises
    // that, and a 503 is never published), no retry timer, no feeds-registry
    // change beyond clearing an error the way a success does.
    const ahead = firstRows && waited === opening && getRefreshMs() !== null && kept.get(url)
    // A page may also be reopened while its previous read is still running.
    // Both kinds of read already have a timeout. A failed one leaves no hit.
    const pending = ahead && (ahead.pending || asking.get(url)?.settled)
    if (pending) {
      const takeovers = takeoversRef.current
      const request = requestRef.current
      return pending.then(() => {
        if (live() && takeoversRef.current === takeovers && requestRef.current === request) return run(opening)
      })
    }
    if (!refresh && (ahead || adoptIfFresherThan)) {
      const hit = freshOk(url, ahead ? PAGE_AGE : adoptIfFresherThan)
      if (hit && (!ahead || usable(url, hit.json))) {
        // The url has answered — for somebody — so this hook's next real request
        // gets the warm budget, exactly as if it had answered here.
        if (genRef.current === gen) warmRef.current = true
        if (!live()) return
        failuresRef.current = 0
        answeredAtRef.current = ahead ? hit.at : performance.now()
        if (hit.json?.availability !== 'error') readAtRef.current = hit.readAt ?? new Date(Date.now() - (performance.now() - hit.at))
        askedAtRef.current = hit.sentAt ?? null
        if (ahead) noteVia(url, hit.json?._via)
        // Cloned, so two hooks never hold one mutable payload. Two fetches would
        // have produced two independent objects, and a panel that sorts or
        // splices its slice in place must not reach into another panel's copy.
        setData(structuredClone(hit.json))
        setError(null)
        setLoading(false)
        setRetrying(false)
        return
      }
      // Nobody has an answer yet, but somebody has asked and not heard back. That
      // is the race this whole option exists for, seen from the other side: the
      // two askers mount a few milliseconds apart, so the second finds the first
      // still in the air and used to send a second copy of the largest request
      // in the app. Wait a moment for it and look again. If it fails, or is the
      // slow cold read, the look finds nothing and this hook sends its own request
      // exactly as it always did — the wait is the only thing added, and it is
      // bounded. `waited` is what stops it waiting twice.
      // `waited === true`, not truthy: `refetch` is this function, and a caller
      // that hands it straight to an event handler passes it the event.
      const first = adoptIfFresherThan && waited !== true && asking.get(url)
      if (first) {
        // One wait at a time per hook. A poll or a retry that fires while this
        // one is pending would otherwise start its own, and both would send a
        // request when the grace ran out.
        if (joiningRef.current) return
        joiningRef.current = true
        const takeovers = takeoversRef.current
        Promise.race([first.settled, new Promise((resolve) => setTimeout(resolve, JOIN_GRACE_MS))]).then(() => {
          joiningRef.current = false
          // Refresh now took this panel over during the wait, and its one shared
          // request answers for this panel too.
          if (takeoversRef.current !== takeovers) return
          if (live()) run(true)
        })
        return
      }
    }

    // Claimed before the request goes out, so the ordering this establishes is
    // the order requests STARTED in, not the order they happened to finish.
    //
    // Only for a url somebody is watching. Sequencing every url the app ever
    // fetches would grow a map with one entry per distinct string for the life
    // of the page, and several call sites build their url out of user input —
    // a filter box, a search term, a selected id. Nothing is published for an
    // unwatched url anyway, so there is no order there to protect.
    const seq = adopting.has(url) ? claimSeq(url) : 0
    const answered = adopting.has(url) ? startAsking(url) : null
    // Cold budget until this url has answered once, then the original hang guard.
    // A refresh request carries its own budget, set where it was sent.
    const budget = refresh ? null : abortAfter(budgetMs(warmRef.current, coldMs))
    const cancel = budget ? budget.cancel : () => {}
    const id = ++requestRef.current
    if (refresh) floorRef.current = id
    const sentAt = refresh ? refresh.sentAt : new Date()
    const superseded = () => id < floorRef.current || id < landedRef.current
    const newest = () => live() && !superseded()
    const asked = refresh
      ? refresh.response.then((res) => res.clone())
      : fetch(url, { cache: 'no-store', signal: budget.signal })
    const settled = asked
      .then(async (res) => {
        // A failed answer's body is read once, here: it holds the lock flag, the
        // refusal status and the reason the server gave.
        const body = res.ok ? null : await res.json().catch(() => null)
        if (res.status === 503) {
          if (body && (body.locked === true || body.error === 'vault locked')) {
            cancel()
            // An older request's lock is not news: a newer one has already
            // answered, or Refresh now is asking again and will report a real lock.
            if (superseded()) return null
            if (live()) {
              landedRef.current = id
              // A locked vault answers every retry the same way, so a retry a
              // transient failure queued earlier is cancelled with the flag.
              clearTimeout(retryTimerRef.current)
              retryTimerRef.current = null
              setData(null)
              setError(null)
              setRetrying(false)
              setLoading(false)
            }
            window.dispatchEvent(new Event('bx:vault-locked'))
            return null
          }
        }
        // The status rides along on the error: it is the only thing that tells
        // a retryable 503 apart from a 404 that will never change its mind.
        if (!res.ok) {
          // A list read answers 502 with Infoblox's own status in the body
          // (writeUpstreamError). A refusal there is a permission problem.
          if (res.status === 502) {
            if (body?.status === 401 || body?.status === 403) {
              throw Object.assign(new Error(`${body.status} ${body.status === 401 ? 'Unauthorized' : 'Forbidden'}`), {
                status: body.status,
              })
            }
          }
          throw Object.assign(new Error(isNoPermission(res) ? `${res.status} ${res.statusText}` : serverReason(body) || noReason(res.status)), {
            status: res.status,
          })
        }
        // A reply that is a list cannot carry `_via`; the server sends it as a
        // header on every reply (go/internal/server/via.go), kept out of sight.
        const viaHeader = res.headers.get('X-Bloxsmith-Via')
        return res.json().then((j) => {
          if (viaHeader && Array.isArray(j)) {
            try {
              Object.defineProperty(j, '_via', { value: JSON.parse(viaHeader), enumerable: false })
            } catch { /* a header that is not JSON says nothing */ }
          }
          return j
        })
      })
      .then((json) => {
        if (json === null) return
        // The url has now answered once, so later requests get the warm budget
        // even if this component unmounted mid-flight.
        if (genRef.current === gen) warmRef.current = true
        // Published before the aliveRef gate, deliberately: this is a real, fresh
        // answer for this url whatever became of the component that asked for it,
        // and the `seq` check inside is what decides whether it is still the
        // newest. Nothing is published unless some MOUNTED hook has opted in to
        // this url, so an unmounted caller cannot leave a payload behind for a
        // url nobody is watching.
        publishOk(url, seq, json, sentAt)
        noteVia(url, json?._via)
        if (!newest()) return
        landedRef.current = id
        failuresRef.current = 0
        answeredAtRef.current = performance.now()
        if (json?.availability !== 'error') {
          readAtRef.current = new Date()
          askedAtRef.current = sentAt
        }
        // A poll that brings back what the screen already shows keeps the old
        // object, so React has nothing to re-render. Most 30-second polls are
        // identical: the server caches for five minutes.
        setData((prev) => (poll && prev != null && sameJson(prev, json) ? prev : json))
        setError(null)
        setLoading(false)
        setRetrying(false)
      })
      .catch((err) => {
        if (!newest()) return
        landedRef.current = id
        answeredAtRef.current = null // a failed feed asks again on return
        // error stays set and loading stays false for the whole retry wait, so
        // no existing branch at any call site sees a state it did not see
        // before; `retrying` is the only new signal.
        setError(err)
        setLoading(false)
        const attempt = (failuresRef.current += 1)
        // A poll IS the retry — it re-fires on its own interval regardless of
        // the error — and a second timer alongside it could put two loads in
        // flight at once, which this function does not guard against.
        const delay = poll || !isTransientError(err) ? null : retryDelayMs(attempt)
        if (delay === null) {
          setRetrying(false)
          return
        }
        setRetrying(true)
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null
          if (live()) run()
        }, delay)
      })
      .finally(() => {
        cancel()
        if (answered) answered()
      })
    entryRef.current.pending = settled
    // A row retry can opt in to waiting until its button should be enabled.
    // Existing callers keep the immediate return they already rely on.
    if (refresh || waitForRefetch) return settled
    // coldMs is read inside (budgetMs above) and was missing from this list, so
    // a call site that changed it would have kept fetching on the old budget.
    // Safe to add: every caller passes a module constant
    // (tabs/Assets.jsx: SLOW_COLD_TIMEOUT_MS), so `load` does not churn identity
    // and the effect at the bottom of this hook does not refire.
  }, [url, poll, coldMs, adoptIfFresherThan, waitForRefetch, firstRows])

  /** Start over: full attempt budget, optionally after a spreading delay. */
  const retry = useCallback(
    (delayMs = 0) => {
      clearTimeout(retryTimerRef.current)
      failuresRef.current = 0
      setRetrying(true)
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null
        if (aliveRef.current) load()
      }, delayMs)
    },
    [load],
  )

  useEffect(() => {
    const entry = entryRef.current
    feeds.add(entry)
    notifyWatchers()
    return () => {
      feeds.delete(entry)
      holding.delete(entry)
      publishFeeds()
      notifyWatchers()
    }
  }, [])

  // Registration is what bounds what gets kept. `publishOk` writes nothing for a
  // url that is not in here, so the 60-odd call sites that never opt in — some of
  // which build their url from user input, and would otherwise seed an unbounded
  // map with one parsed payload per distinct string — cost nothing and retain
  // nothing. The last entry for a url is dropped when its last watcher unmounts,
  // so a tenant's data does not outlive the component that asked for it.
  useEffect(() => {
    if (!url || (!adoptIfFresherThan && !firstRows)) return undefined
    return watch(url)
  }, [url, adoptIfFresherThan, firstRows])

  // No dep array: this mirrors state into the registry entry, and publishes
  // only when one of the two booleans actually moved.
  useEffect(() => {
    const entry = entryRef.current
    entry.retry = retry
    if (entry.url !== url) {
      entry.url = url
      notifyWatchers()
    }
    entry.coldMs = coldMs
    entry.dropOlder = () => {
      floorRef.current = requestRef.current + 1
      takeoversRef.current += 1
    }
    // Another Infoblox account: nothing held belongs to it, as with a new url.
    // The one answer kept is the one that named the new account
    // (/api/vault/status), because it already is the new account's. This only
    // clears: refreshFeeds, right after it, drops what is on its way and reads.
    entry.forget = (active) => {
      if (!url || (active && data?.active === active)) return // no address: nothing would come to end the loading
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
      failuresRef.current = 0
      warmRef.current = false
      answeredAtRef.current = null
      readAtRef.current = null
      askedAtRef.current = null
      setData(null)
      setError(null)
      setRetrying(false)
      setLoading(true)
    }
    entry.reload = (request) => {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
      failuresRef.current = 0
      ticksRef.current = 0
      return load(request)
    }
    const failed = shownError !== null
    if (entry.failed === failed && entry.retrying === shownRetrying) return
    entry.failed = failed
    entry.retrying = shownRetrying
    publishFeeds()
  })

  useEffect(() => {
    aliveRef.current = true
    genRef.current += 1 // answers to any earlier run are ignored from here
    if (heldUrlRef.current !== url) {
      // A new url: nothing held belongs to it.
      heldUrlRef.current = url
      setData(null)
      setError(null)
      setRetrying(false)
      setForUrl(url)
      readAtRef.current = null
      askedAtRef.current = null
    }
    warmRef.current = false // a new url is cold again
    answeredAtRef.current = null // and has answered nothing yet
    failuresRef.current = 0 // and gets a full retry budget
    setLoading(true)
    load(opening)
    let id
    let onVisible
    if (poll) {
      // A tab nobody is looking at does not poll. Coming back fetches at once,
      // so what is on screen is never older than one poll plus the return —
      // unless this feed answered within the last half of its interval. Every
      // polled feed on the page used to fire together on each return, however
      // brief the trip away (an alt-tab of a few seconds re-read the lot); a
      // feed that answered moments ago is already fresher than the promise, and
      // its next poll still comes on time. A failure clears the answer time,
      // so a feed whose last request failed still asks again at once.
      //
      // The header's refresh choice is read inside the tick, so changing it
      // reloads nothing: each feed simply obeys it from its own next tick.
      ticksRef.current = 0
      id = setInterval(() => {
        ticksRef.current += 1
        if (pageHidden() || !isFeedDue(ticksRef.current, poll, liveFeed, getRefreshMs())) return
        ticksRef.current = 0
        load()
      }, poll)
      if (typeof document !== 'undefined') {
        onVisible = () => {
          if (pageHidden()) return
          const every = feedIntervalMs(poll, liveFeed, getRefreshMs())
          if (every === null) return // automatic refresh is off
          const at = answeredAtRef.current
          if (at !== null && performance.now() - at < every / 2) return
          ticksRef.current = 0
          load()
        }
        document.addEventListener('visibilitychange', onVisible)
      }
    }
    return () => {
      aliveRef.current = false
      if (id) clearInterval(id)
      if (onVisible) document.removeEventListener('visibilitychange', onVisible)
      // A retry queued for the url this hook is leaving must never land on the
      // one it is arriving at, and must never land at all after unmount.
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
    // url is already in load's deps, so listing it changes no run; it is here
    // because the body reads it to tell a new url from a re-run for the same one.
  }, [load, poll, url, liveFeed])

  // Data and error belong to the url they were answered for. While a new url
  // loads, the old url's data is not handed out: a picker drawing it offered
  // one space's blocks, or one zone's records to edit and delete, under
  // another (Provision, Self-Service). A failed poll of the SAME url still
  // keeps its last payload, as before.
  return {
    data: fresh ? data : null,
    // Which way the data came: { mcp, api, why } from the server, or null.
    via: (fresh && data?._via) || null,
    error: shownError,
    loading: fresh ? loading : true,
    retrying: shownRetrying,
    readAtRef,
    askedAtRef,
    refetch: load,
  }
}
