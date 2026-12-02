// Words and sums for the line under each panel and write button
// (components/ViaLine.jsx) that says which way Bloxsmith went: through the
// Infoblox MCP, or straight to the Infoblox API and why. The server sends the
// summary as `_via` ({ mcp, api, why, by }) on every reply that called
// Infoblox (go/internal/server/via.go); `by` is the same per Infoblox list
// ({ path, what, mcp, api, why }). `why` is the end of the sentence "Used the
// Infoblox API: ...", in the words go/internal/via/via.go defines.

const DENIED = "this account doesn't have MCP permission"
// The MCP made the approval form but Infoblox refused the approval
// (go/internal/via.WriteDenied, mcp/write.go).
const WRITE_DENIED = "Infoblox refused MCP writes for this key"
// The same refusal for a key in the MCP Server Admin group, which has MCP
// Server Write (go/internal/via.WriteDeniedHasWrite).
const WRITE_DENIED_HAS_WRITE = 'Infoblox refused MCP writes for this key, although it has MCP Server Write'

// Same order as go/internal/via rank: what the person can act on first.
const RANK = [
  DENIED,
  WRITE_DENIED,
  WRITE_DENIED_HAS_WRITE,
  "the MCP didn't accept this key",
  "the MCP didn't answer",
  'the MCP was busy, so Bloxsmith didn\'t wait',
]

// Jobs that make many changes (site builds, teardowns, list updates) stay on
// the Infoblox API. go/internal/via.Write is the same words.
export const WRITE_WHY = 'this makes many changes, and the MCP needs an approval for each one'
export const WRITE_BEFORE = `Through the Infoblox API: ${WRITE_WHY}`

/**
 * The line beside a single change's button before it is pressed, from
 * GET /api/mcp/write-status ({ mcp, why }). Empty until that answers.
 */
export function writeBefore(status) {
  if (!status) return ''
  return status.mcp ? 'Through the Infoblox MCP' : `Through the Infoblox API: ${status.why}`
}

/** The line after a change ran: the reply's own `_via`, which way it went. */
export function writeAfter(via) {
  if (via && Number(via.mcp) && !Number(via.api)) return 'Made through the Infoblox MCP'
  return viaSentence(via)
}

// Panels whose data is not Infoblox's (panel_sources.go kind local or vendor):
// no line under them. via.test.js keeps this in step with panelSources.json.
export const NOT_INFOBLOX = new Set([
  'security-axur-incidents', 'audit-activity-summary', 'audit-log', 'automate-recent', 'made-all',
  'value-work', 'demo-settings', 'demo-code', 'demo-runs', 'ai-ask',
])

const rankOf = (why) => {
  const i = RANK.indexOf(why)
  return i < 0 ? RANK.length : i
}

// The reason in full: a refusal says what Infoblox answered, as mockup B1 does.
const whyWords = (why) => (why === DENIED ? `${why}. Infoblox refused the call (HTTP 403).`
  : why === WRITE_DENIED ? `${why}. MCP writes may not be switched on yet, or the key lacks MCP Server Write.`
  : why === WRITE_DENIED_HAS_WRITE ? `${why}. MCP writes may not be switched on yet.` : why)

/** Several summaries as one: counts added, the most useful reason kept, lists merged. */
export function mergeVia(list) {
  let mcp = 0
  let api = 0
  let why = ''
  let best = Infinity
  const by = new Map()
  for (const v of list) {
    if (!v || typeof v !== 'object') continue
    mcp += Number(v.mcp) || 0
    const a = Number(v.api) || 0
    api += a
    if (a && v.why && rankOf(v.why) < best) {
      best = rankOf(v.why)
      why = v.why
    }
    for (const p of Array.isArray(v.by) ? v.by : []) {
      const seen = by.get(p.path)
      if (!seen) {
        by.set(p.path, { ...p })
        continue
      }
      const pa = Number(p.api) || 0
      if (pa && p.why && (!seen.api || rankOf(p.why) < rankOf(seen.why))) seen.why = p.why
      seen.mcp += Number(p.mcp) || 0
      seen.api += pa
    }
  }
  if (!(mcp + api)) return null
  return by.size ? { mcp, api, why, by: [...by.values()] } : { mcp, api, why }
}

/**
 * The part of a page-wide reply's summary that one panel uses: the Infoblox
 * lists at `paths` (prefixes such as '/api/ddi/v1/dns/auth_zone'). A reply
 * with no per-list summary is used whole. Null when none of the panel's lists
 * was read.
 */
export function pickVia(via, paths) {
  if (!via || !Array.isArray(via.by)) return via || null
  const mine = via.by.filter((p) => paths.some((x) => p.path === x || p.path.startsWith(`${x}/`)))
  return mergeVia(mine.map((p) => ({ mcp: p.mcp, api: p.api, why: p.why, by: [p] })))
}

// /api/data's Infoblox lists by the name of their slice (go/internal/dashboard
// dashboard.go), so a panel fed from part of it says only what its own lists did.
const DATA_LISTS = {
  subnets: ['/api/ddi/v1/ipam/subnet'],
  hosts: ['/api/infra/v1/detail_hosts'],
  zones: ['/api/ddi/v1/dns/auth_zone'],
  leases: ['/api/ddi/v1/dhcp/lease'],
  dnsViews: ['/api/ddi/v1/dns/view'],
  feeds: ['/api/atcfw/v1/named_lists'],
  secPolicies: ['/api/atcfw/v1/security_policies'],
  auditLogs: ['/api/auditlog/v1/logs'],
}
/** The part of /api/data's summary for the named slices: dataVia(data.via, 'subnets'). */
export const dataVia = (via, ...slices) => pickVia(via, slices.flatMap((s) => DATA_LISTS[s] ?? []))

const names = (list) =>
  list.length < 3 ? list.join(' and ') : `${list.slice(0, -1).join(', ')}, and ${list[list.length - 1]}`

/** The sentence for a summary, or '' when nothing called Infoblox. */
export function viaSentence(via) {
  if (!via || !(Number(via.mcp) || Number(via.api))) return ''
  if (!Number(via.api)) return 'From the Infoblox MCP'
  // Which lists went to the API, grouped by why, most useful reason first.
  const groups = new Map()
  for (const p of Array.isArray(via.by) ? via.by : []) {
    if (!Number(p.api)) continue
    const why = p.why || "the MCP didn't answer"
    groups.set(why, [...(groups.get(why) || []), p.what])
  }
  const parts = [...groups.entries()].sort((a, b) => rankOf(a[0]) - rankOf(b[0]))
    .map(([why, what]) => `for ${names(what)}: ${whyWords(why)}`)
  // One full stop at the end at most, not one inside each part.
  const joined = parts.map((p) => p.replace(/\.$/, '')).join('; ') + (parts.at(-1)?.endsWith('.') ? '.' : '')
  if (!Number(via.mcp)) {
    if (parts.length > 1) return `Used the Infoblox API ${joined}`
    return `Used the Infoblox API: ${whyWords(via.why || "the MCP didn't answer")}`
  }
  if (parts.length) return `From the Infoblox MCP, and the Infoblox API ${joined}`
  return `Partly from the Infoblox MCP. Used the Infoblox API for the rest: ${whyWords(via.why || "the MCP didn't answer")}`
}
