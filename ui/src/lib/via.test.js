// Run with: npm test  (node --test, no test framework dependency)
//
// The line under each panel and write button says whether the data came from
// the Infoblox MCP or the Infoblox API and why (owner's pick B1). These pin the
// words and how several feeds' answers are put together.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { mergeVia, NOT_INFOBLOX, pickVia, viaSentence, WRITE_BEFORE, writeAfter, writeBefore } from './via.js'

const DENIED = "this account doesn't have MCP permission"
const QUIET = "the MCP didn't answer"
const NOT_CHECKED = "the MCP's answer here hasn't been checked against the API yet"

test('the words for each way a read went', () => {
  assert.equal(viaSentence({ mcp: 3, api: 0 }), 'From the Infoblox MCP')
  // Mockup B1's words: the refusal says what Infoblox answered.
  assert.equal(viaSentence({ mcp: 0, api: 2, why: DENIED }),
    "Used the Infoblox API: this account doesn't have MCP permission. Infoblox refused the call (HTTP 403).")
  assert.equal(viaSentence({ mcp: 0, api: 1, why: QUIET }), "Used the Infoblox API: the MCP didn't answer")
  assert.equal(viaSentence({ mcp: 2, api: 1, why: NOT_CHECKED }),
    "Partly from the Infoblox MCP. Used the Infoblox API for the rest: the MCP's answer here hasn't been checked against the API yet")
  assert.equal(viaSentence(null), '')
  assert.equal(viaSentence({ mcp: 0, api: 0 }), '')
})

// A page-wide reply (/api/data) reads a dozen lists; each panel says only what
// its own lists did, and names a list that went the other way.
const PAGE = {
  mcp: 3, api: 2, why: DENIED,
  by: [
    { path: '/api/ddi/v1/ipam/subnet', what: 'subnets', mcp: 3, api: 0 },
    { path: '/api/ddi/v1/dns/auth_zone', what: 'zones', mcp: 0, api: 1, why: NOT_CHECKED },
    { path: '/api/atcfw/v1/named_lists', what: 'custom lists', mcp: 0, api: 1, why: DENIED },
  ],
}

test('a panel says only what its own lists did', () => {
  assert.equal(viaSentence(pickVia(PAGE, ['/api/ddi/v1/ipam/subnet'])), 'From the Infoblox MCP')
  assert.equal(viaSentence(pickVia(PAGE, ['/api/ddi/v1/dns/auth_zone'])),
    "Used the Infoblox API: the MCP's answer here hasn't been checked against the API yet")
  assert.equal(viaSentence(pickVia(PAGE, ['/api/ddi/v1/ipam/subnet', '/api/ddi/v1/dns/auth_zone'])),
    "From the Infoblox MCP, and the Infoblox API for zones: the MCP's answer here hasn't been checked against the API yet")
  assert.equal(pickVia(PAGE, ['/api/ddi/v1/dhcp/lease']), null)
})

test('lists that went to the API for different reasons each say theirs', () => {
  assert.equal(viaSentence(PAGE),
    "From the Infoblox MCP, and the Infoblox API for custom lists: this account doesn't have MCP permission. Infoblox refused the call (HTTP 403); for zones: the MCP's answer here hasn't been checked against the API yet")
})

test('a many-change job says before it runs that it goes through the API, and why', () => {
  assert.equal(WRITE_BEFORE, 'Through the Infoblox API: this makes many changes, and the MCP needs an approval for each one')
})

test('a single change says before it runs which way it will go', () => {
  assert.equal(writeBefore({ mcp: true, why: '' }), 'Through the Infoblox MCP')
  assert.equal(writeBefore({ mcp: false, why: "Infoblox refused MCP writes for this key" }),
    "Through the Infoblox API: Infoblox refused MCP writes for this key")
  // Not known yet: say nothing rather than guess.
  assert.equal(writeBefore(null), '')
})

test('after a refused approval the line says Infoblox refused it', () => {
  assert.equal(viaSentence({ mcp: 0, api: 1, why: "Infoblox refused MCP writes for this key" }),
    "Used the Infoblox API: Infoblox refused MCP writes for this key. MCP writes may not be switched on yet, or the key lacks MCP Server Write.")
  assert.equal(writeAfter({ mcp: 1, api: 0 }), 'Made through the Infoblox MCP')
  assert.equal(writeAfter({ mcp: 0, api: 1, why: "Infoblox refused MCP writes for this key" }),
    "Used the Infoblox API: Infoblox refused MCP writes for this key. MCP writes may not be switched on yet, or the key lacks MCP Server Write.")
})

test('a refusal for a key that has MCP Server Write names only the other cause', () => {
  const why = 'Infoblox refused MCP writes for this key, although it has MCP Server Write'
  assert.equal(writeBefore({ mcp: false, why }), `Through the Infoblox API: ${why}`)
  assert.equal(writeAfter({ mcp: 0, api: 1, why }),
    `Used the Infoblox API: ${why}. MCP writes may not be switched on yet.`)
  // Ranked with the other refusals, above a reason the person cannot act on.
  assert.equal(mergeVia([{ mcp: 0, api: 1, why: NOT_CHECKED }, { mcp: 0, api: 1, why }]).why, why)
})

test('merging keeps the reason the person can act on', () => {
  const m = mergeVia([{ mcp: 1, api: 1, why: NOT_CHECKED }, null, { mcp: 0, api: 1, why: DENIED }, { mcp: 2, api: 0 }])
  assert.deepEqual(m, { mcp: 3, api: 2, why: DENIED })
  assert.equal(mergeVia([]), null)
  assert.equal(mergeVia([{ mcp: 0, api: 0 }]), null)
})

test('panels with no Infoblox data are exactly the local and vendor ones', () => {
  const sources = JSON.parse(readFileSync(new URL('./panelSources.json', import.meta.url), 'utf8'))
  const want = sources.filter((p) => p.kind === 'local' || p.kind === 'vendor').map((p) => p.id).sort()
  assert.deepEqual([...NOT_INFOBLOX].sort(), want)
})
