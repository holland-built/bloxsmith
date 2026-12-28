import test from 'node:test'
import assert from 'node:assert/strict'
import { asText, overviewSections } from './share.js'
import { headingWords, incidentWarning, inventorySummary } from './model.js'

test('copy and print use the page counts, ages and named gaps, including unseen pages', () => {
  const now = 1800000000000
  const board = { firstSeen: { old: now / 1000 - 90000 }, sources: [], allRead: true }
  const head = headingWords({ board, rows: [], others: ['Security', 'Setup check'] })
  const rows = Array.from({ length: 13 }, (_, i) => ({
    key: 'row' + i, sev: i ? 'warn' : 'note', title: 'problem ' + i, seen: now / 1000 - 3600, affected: [],
    found: { category: 'dhcp-expired-lease', count: 1094 },
  }))
  const list = { head, rows, seen: [] }
  const text = asText(overviewSections(board, list, list, { error: true }, now))
  assert.match(text, /New since yesterday[\s\S]*problem 0 · New/)
  assert.match(text, /Security and Setup check were not fully read, so something new may be missing/)
  assert.match(text, /Changes · Not checked/)
  assert.match(text, /Needs a look[\s\S]*Security and Setup check not fully checked/)
  assert.match(text, /Note · Expired DHCP leases/)
  assert.equal(text.match(/1,094 leases · At least 1 hour/g).length, 13)
  assert.match(inventorySummary({ subnets: Array(1094), _meta: { subnets: 'ok' } }).checked, /1,094 networks/)
})

test('a failed, denied or short read cannot look like zero findings', () => {
  assert.match(incidentWarning({ error: { status: 403 } }), /No permission/)
  assert.match(incidentWarning({ data: {} }), /not checked/)
  const data = { signals: Array(1000), signals_total: 5000, signals_truncated: true, _meta: { zones: 'error' } }
  assert.match(incidentWarning({ data, error: true }), /earlier findings.*Could not read zones.*1,000 of 5,000/)
})
