// Words and sums for the line under each panel and write button
// (components/ViaLine.jsx) that says which way Bloxsmith went: through the
// Infoblox MCP, or straight to the Infoblox API and why. The server sends the
// summary as `_via` ({ mcp, api, why }) on every reply that called Infoblox
// (go/internal/server/via.go); `why` is the end of the sentence "Used the
// Infoblox API: ...", in the words go/internal/via/via.go defines.

// Same order as go/internal/via rank: what the person can act on first.
const RANK = [
  "this account doesn't have MCP permission",
  "the MCP didn't accept this key",
  "the MCP didn't answer",
  'the MCP was busy, so Bloxsmith didn\'t wait',
]

// Writes stay on the Infoblox API until the MCP's approval step has been seen
// to work. go/internal/via.Write is the same words.
export const WRITE_WHY = "the MCP's approval step isn't confirmed yet"
export const WRITE_BEFORE = `Through the Infoblox API: ${WRITE_WHY}`

// Panels whose data is not Infoblox's (panel_sources.go kind local or vendor):
// no line under them. ViaLine.test.js keeps this in step with panelSources.json.
export const NOT_INFOBLOX = new Set([
  'security-axur-incidents', 'audit-activity-summary', 'audit-log', 'automate-recent', 'made-all',
  'value-work', 'demo-settings', 'demo-code', 'demo-runs', 'ai-ask',
])

const rankOf = (why) => {
  const i = RANK.indexOf(why)
  return i < 0 ? RANK.length : i
}

/** Several summaries as one: counts added, the most useful reason kept. */
export function mergeVia(list) {
  let mcp = 0
  let api = 0
  let why = ''
  let best = Infinity
  for (const v of list) {
    if (!v || typeof v !== 'object') continue
    mcp += Number(v.mcp) || 0
    const a = Number(v.api) || 0
    api += a
    if (a && v.why && rankOf(v.why) < best) {
      best = rankOf(v.why)
      why = v.why
    }
  }
  return mcp + api ? { mcp, api, why } : null
}

/** The sentence for a summary, or '' when nothing called Infoblox. */
export function viaSentence(via) {
  if (!via || !(Number(via.mcp) || Number(via.api))) return ''
  if (!Number(via.api)) return 'From the Infoblox MCP'
  const why = via.why || "the MCP didn't answer"
  if (!Number(via.mcp)) return `Used the Infoblox API: ${why}`
  return `Partly from the Infoblox MCP. Used the Infoblox API for the rest: ${why}`
}
