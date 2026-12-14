import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatWhen } from './dates.js'
import { deletedWhen, restoreFailureHeading, restoreItem, restoreOmissions, restoreSummary } from './madeRestore.js'

test('restore sends identity only, then the server confirmation', async () => {
  const oldFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) })
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  }
  try {
    const item = { run: 'd1', kind: 'dns_record', id: 'old-id', name: 'never send', before: { value: 'never send' } }
    await restoreItem(item, true)
    await restoreItem(item, false, 'server-code')
    assert.deepEqual(calls, [
      { url: '/api/made/restore', body: { run: 'd1', kind: 'dns_record', id: 'old-id', dry: true } },
      { url: '/api/made/restore', body: { run: 'd1', kind: 'dns_record', id: 'old-id', dry: false, confirm: 'server-code' } },
    ])
  } finally { globalThis.fetch = oldFetch }
})

test('preview describes returned fields, including zero TTL and disabled state', () => {
  assert.deepEqual(restoreSummary('dns_record', { type: 'A', rdata: { address: '10.1.2.3' }, ttl: 0, zone: 'dns/auth_zone/z1', disabled: true }), {
    what: 'A record, 10.1.2.3, TTL 0 (disabled)', where: 'DNS zone dns/auth_zone/z1 (still there)',
  })
  assert.equal(restoreSummary('host', { name: 'app', addresses: [{ address: '10.1.2.3', space: 's1' }] }).what, 'app, 10.1.2.3')
  assert.equal(restoreSummary('dns_zone', { fqdn: 'example.com', view: 'v1' }).where, 'DNS view v1 (still there)')
  assert.equal(restoreSummary('subnet', { address: '10.1.2.0', cidr: 24 }).what, 'Network, 10.1.2.0/24')
  assert.equal(restoreSummary('address_block', { address: '10.1.0.0', cidr: 16 }).what, 'Address block, 10.1.0.0/16')
  assert.equal(restoreSummary('dhcp_range', { start: '10.1.2.4', end: '10.1.2.9' }).what, 'DHCP range 10.1.2.4 to 10.1.2.9')
})

test('uncertain or completed restores never claim that nothing happened', () => {
  assert.equal(restoreFailureHeading(409, 'That name is taken.'), 'Nothing was restored.')
  for (const [status, reason] of [[0, 'network error'], [200, 'Unreadable response'], [502, 'Bad gateway'], [500, 'The item was restored as new-id, but its new record could not be saved. Check Infoblox.'], [502, 'Infoblox did not return a new ID.']]) {
    assert.equal(restoreFailureHeading(status, reason), 'The restore result needs checking.')
  }
})

test('deleted dates retain date and time, with an honest missing-date fallback', () => {
  assert.equal(deletedWhen('2026-12-09T14:02:00Z'), formatWhen('2026-12-09T14:02:00Z'), 'the one date style')
  assert.equal(deletedWhen('bad'), 'Date not recorded')
})

test('restore omissions keep the server wording and order, without empty or malformed notes', () => {
  assert.deepEqual(restoreOmissions(['The records inside the zone', ' Inherited DNS settings ', '', null, 42, {}, '  ']), [
    'The records inside the zone', 'Inherited DNS settings',
  ])
  for (const value of [undefined, null, [], 'Not a list', {}]) assert.deepEqual(restoreOmissions(value), [])
})
