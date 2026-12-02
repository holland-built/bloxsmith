// Run with: npm test  (node --test, no test framework dependency)
//
// The line under each panel and write button says whether the data came from
// the Infoblox MCP or the Infoblox API and why (owner's pick B1). These pin the
// words and how several feeds' answers are put together.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { mergeVia, NOT_INFOBLOX, viaSentence, WRITE_BEFORE } from './via.js'

const DENIED = "this account doesn't have MCP permission"
const QUIET = "the MCP didn't answer"
const NOT_CHECKED = "the MCP's answer here hasn't been checked against the API yet"

test('the words for each way a read went', () => {
  assert.equal(viaSentence({ mcp: 3, api: 0 }), 'From the Infoblox MCP')
  assert.equal(viaSentence({ mcp: 0, api: 2, why: DENIED }), "Used the Infoblox API: this account doesn't have MCP permission")
  assert.equal(viaSentence({ mcp: 0, api: 1, why: QUIET }), "Used the Infoblox API: the MCP didn't answer")
  assert.equal(viaSentence({ mcp: 2, api: 1, why: NOT_CHECKED }),
    "Partly from the Infoblox MCP. Used the Infoblox API for the rest: the MCP's answer here hasn't been checked against the API yet")
  assert.equal(viaSentence(null), '')
  assert.equal(viaSentence({ mcp: 0, api: 0 }), '')
})

test('a write says before it runs that it goes through the API, and why', () => {
  assert.equal(WRITE_BEFORE, "Through the Infoblox API: the MCP's approval step isn't confirmed yet")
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
