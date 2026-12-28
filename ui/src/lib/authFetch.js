import { sendingChange } from './api.js'
import { getRef, validRef } from './changeRef.js'

// dashToken reads the operator's DASHBOARD_TOKEN from localStorage (set in
// TenantManager). Wrapped because localStorage throws in a sandboxed frame.
export function dashToken() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem('dashToken') : null
  } catch {
    return null
  }
}

// The browser tells every other tab when stored data changes. Passed on as the
// event this tab sends itself, so a token removed in one tab takes what it
// opened off every tab. key is null when all stored data was cleared.
globalThis.window?.addEventListener?.('storage', (e) => {
  if (e.key === 'dashToken' || e.key === null) window.dispatchEvent(new Event('bx:token-changed'))
})

// sameOrigin reports whether url resolves to this page's own origin. The token
// is the operator's credential for this server only, so a request to any other
// origin goes without it. A URL that cannot be parsed, or no page location
// (not a browser), counts as foreign.
function sameOrigin(url) {
  try {
    const here = globalThis.location
    return !!here && new URL(String(url), here.href).origin === here.origin
  } catch {
    return false
  }
}

// withToken appends ?token= when a dashboard token is configured.
//
// EventSource cannot set request headers, so an SSE GET has no way to carry
// X-Auth-Token; the server's documented fallback is the ?token= query param
// (httpx.tokenQueryMatches). Without this, setting DASHBOARD_TOKEN — the
// mitigation operators are told to use — silently 403s their own provisioning
// and teardown streams. Tokenless deployments are unchanged: no token in
// localStorage, no query param, and the stream is authorized by fetch metadata.
export function withToken(url) {
  const t = dashToken()
  if (!t || !sameOrigin(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(t)}`
}

// tokenFetch is fetch() with the X-Auth-Token header added when a dashboard
// token is configured, and it returns the plain Response, so a caller keeps its
// own response handling. Every write (POST/PUT/PATCH/DELETE) to /api/ goes
// through httpx.WriteGuard, which on a DASHBOARD_TOKEN deployment refuses any
// write without the token (403). A bare fetch() write therefore works on a
// tokenless install and fails on exactly the deployments that set the token.
// authFetch.guard.test.js fails the build if a bare fetch() write comes back.
export function tokenFetch(url, opts = {}) {
  const token = dashToken()
  if (!sameOrigin(url)) return fetch(url, opts)
  const headers = { ...(opts.headers || {}) }
  if (token) headers['X-Auth-Token'] = token
  // The change reference rides on writes only, to this server only. A tenant
  // that does not ask for one ignores it.
  const ref = getRef().trim()
  const method = String(opts.method || 'GET').toUpperCase()
  if (ref && validRef(ref) && method !== 'GET' && method !== 'HEAD') headers['X-Change-Ref'] = ref
  const send = () => Object.keys(headers).length ? fetch(url, { ...opts, headers }) : fetch(url, opts)
  if (method === 'GET' || method === 'HEAD') return send()
  const done = sendingChange()
  return send().finally(done)
}

// withChangeRef is withToken's twin for EventSource, which cannot set headers:
// the reference goes in the query as change_ref. A preview ignores it.
export function withChangeRef(url) {
  const ref = getRef().trim()
  if (!ref || !validRef(ref) || !sameOrigin(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}change_ref=${encodeURIComponent(ref)}`
}

// vpost POSTs JSON and always resolves {ok, data}, never throws.
export const vpost = (url, body) =>
  tokenFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))
    .catch(() => ({ ok: false, data: { error: 'network error' } }))

export async function authFetch(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  try {
    const r = await tokenFetch(url, { ...opts, headers })
    const data = await r.json().catch(() => null)
    const tokenRequired = r.status === 401 || r.status === 403
    return { status: r.status, ok: r.ok, data, tokenRequired }
  } catch {
    return { status: 0, ok: false, data: { error: 'network error' }, tokenRequired: false }
  }
}
