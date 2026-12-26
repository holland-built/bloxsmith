import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeTitle, countsLine, hoursIn, jobRows, needsPeople, readOf, SORTS, whoGroup, yesterdayGaps, yesterdayRange, yesterdayRows, yesterdayUrl } from './yesterday.js'
import { matchingRows } from './evidenceRows.js'
import * as day from './yesterday.js'
import { NO_PERMISSION } from './api.js'

// Each zone is set for one test and put back, so the order does not matter.
function inZone(zone, fn) {
  const was = process.env.TZ
  process.env.TZ = zone
  try { fn() } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was }
}
const iso = (r) => [new Date(r.startMs).toISOString(), new Date(r.endMs).toISOString()]
const at = (s) => Date.parse(s)

test('yesterday is the calendar day on the reader\'s own clock, and turns over at midnight', () => {
  inZone('America/New_York', () => {
    const day30 = ['2025-12-30T05:00:00.000Z', '2025-12-31T05:00:00.000Z']
    assert.deepEqual(iso(yesterdayRange(at('2026-01-01T04:59:59.999Z'))), day30)
    assert.deepEqual(iso(yesterdayRange(at('2026-01-01T05:00:00Z'))), ['2025-12-31T05:00:00.000Z', '2026-01-01T05:00:00.000Z'])
  })
  inZone('Asia/Kolkata', () => assert.deepEqual(iso(yesterdayRange(at('2026-01-01T12:00:00Z'))), ['2025-12-30T18:30:00.000Z', '2025-12-31T18:30:00.000Z']))
})

test('the two days a year the clocks change are 23 and 25 hours long', () => {
  inZone('America/New_York', () => {
    const spring = yesterdayRange(at('2026-03-09T16:00:00Z'))
    assert.deepEqual([iso(spring), hoursIn(spring)], [['2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'], 23])
    const autumn = yesterdayRange(at('2026-11-02T17:00:00Z'))
    assert.deepEqual([iso(autumn), hoursIn(autumn)], [['2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'], 25])
    // On the changed day itself, yesterday is an ordinary day.
    assert.equal(hoursIn(yesterdayRange(at('2026-03-08T16:00:00Z'))), 24)
  })
})

const RANGE = { startMs: at('2025-12-31T00:00:00Z'), endMs: at('2026-01-01T00:00:00Z') }
const row = (id, time, more = {}) => ({ id, ts: `2025-12-31T${time}Z`, user: 'sam', who_kind: 'user', resource: 'auth_zone', action: 'UPDATE', result: 'success', ...more })

test('the read names both ends of the day', () => {
  assert.equal(yesterdayUrl(RANGE), '/api/csp-audit?since=2025-12-31T00%3A00%3A00.000Z&until=2026-01-01T00%3A00%3A00.000Z')
  assert.match(yesterdayUrl(RANGE, 'people'), /^\/api\/csp-audit\?kind=people&since=/)
})

test('a change in both reads is listed once, and nothing outside the day is listed', () => {
  const all = { rows: [row('a', '10:00:00'), { ...row('b', '00:00:00') }, { ...row('next', '10:00:00'), ts: '2026-01-01T00:00:00Z' }, { ...row('x', '10:00:00'), ts: '' }] }
  const people = { rows: [row('a', '10:00:00'), row('c', '09:00:00')] }
  const { rows, counts } = yesterdayRows(RANGE, { all, people, runs: [], tenant: 't' })
  // The one with no time may be that day's, so it stays, last.
  assert.deepEqual(rows.map((r) => r.id), ['portal:a', 'portal:c', 'portal:b', 'portal:x'])
  assert.equal(counts.People, 4)
})

test('who: people, programs and nobody-recorded are three things', () => {
  assert.deepEqual(['person', 'user', 'service', 'device', 'other', '', null].map(whoGroup), ['People', 'People', 'Automatic', 'Automatic', 'Not known', 'Not known', 'Not known'])
})

test('a person comes before 500 newer automatic changes', () => {
  const rows = Array.from({ length: 500 }, (_, i) => row(`r${i}`, `20:00:${String(i % 60).padStart(2, '0')}`, { who_kind: 'service', user: 'robot' }))
  const list = yesterdayRows(RANGE, { all: { rows: [...rows, row('sam', '01:00:00')] }, runs: [], tenant: 't' })
  assert.equal(matchingRows(list.rows, { sort: { key: SORTS[0].key, dir: SORTS[0].first } })[0].id, 'portal:sam')
  assert.equal(countsLine(list.counts), '1 by people · 500 automatic · 0 Bloxsmith jobs started')
})

test('a title never claims what Infoblox refused or did not report', () => {
  assert.equal(changeTitle(row('a', '10:00:00')), 'Changed a DNS zone')
  assert.equal(changeTitle(row('a', '10:00:00', { action: 'DELETE', resource: 'addressservice' })), 'Deleted an IP address')
  assert.equal(changeTitle(row('a', '10:00:00', { action: 'DELETE', result: 'failure' })), 'Tried to delete a DNS zone')
  assert.equal(changeTitle(row('a', '10:00:00', { action: 'CREATE', result: 'unknown' })), 'Asked to create a DNS zone')
  assert.equal(changeTitle(row('a', '10:00:00', { action: 'unknown', resource: '' })), 'Action not recorded: something')
  // The item's name, when Infoblox recorded one.
  assert.equal(changeTitle(row('a', '10:00:00', { action: 'DELETE', resource: 'addressservice', resource_name: '10.0.0.5' })), 'Deleted an IP address: 10.0.0.5')
  assert.equal(changeTitle(row('a', '10:00:00', { resource_id: 'dns/auth_zone/2f34e1ed-e8cb-4a1b-9c2d-0123456789ab' })), 'Changed a DNS zone')
})

test("Bloxsmith's own jobs: this account only, and a refused delete is not called a delete", () => {
  const job = (id, more = {}) => ({ id, title: `Job ${id}`, created: '2025-12-31T09:00:00Z', tenant: 't', status: 'built', objects: [], ...more })
  const del = (id, state) => job(id, { source: 'delete', title: 'Deleted web.example', status: state === 'failed' ? 'failed' : 'built', objects: [{ id: 'x', kind: 'dns_record', label: 'web.example', state }] })
  const { rows, elsewhere } = jobRows(RANGE, [job('1'), job('2', { tenant: 'other' }), job('3', { created: '2026-01-01T09:00:00Z' }), del('4', 'failed'), del('5', 'removed'), del('6', 'gone')], 't')
  assert.deepEqual(rows.map((r) => r.title), ['Job 1', 'Tried to delete web.example', 'Deleted web.example', 'web.example was already gone'])
  assert.equal(rows[1].status.word, 'Did not finish')
  assert.equal(elsewhere, 1)
})

test('a read is whole, cut short, refused, failed or still going, never guessed', () => {
  assert.equal(readOf({ loading: true }), 'loading')
  assert.equal(readOf({ data: { rows: [], status: 'ok' } }), 'whole')
  assert.equal(readOf({ data: { rows: [], status: 'ok', truncated: true } }), 'cut')
  assert.equal(readOf({ data: { rows: [], status: 'error' } }), 'failed')
  assert.equal(readOf({ data: { rows: [], status: 'error', permission_denied: true } }), 'refused')
  assert.equal(readOf({ data: null, error: new Error('x') }), 'failed')
  assert.equal(readOf({ data: null, error: { message: NO_PERMISSION } }), 'refused')
  assert.deepEqual(['whole', 'cut', 'failed', 'refused', 'loading'].filter(needsPeople), ['cut', 'failed'])
})

test('only a whole day has nothing to say about what is missing', () => {
  const all = { rows: [row('a', '21:00:00')] }
  const gaps = (o) => yesterdayGaps(RANGE, { all, people: null, peopleRead: 'whole', runsRead: 'whole', tenant: 't', ...o }).map((g) => [g.key, g.retry ?? null])
  assert.deepEqual(gaps({ allRead: 'whole' }), [])
  assert.deepEqual(gaps({ allRead: 'refused' }), [['refused', null]])
  assert.deepEqual(gaps({ allRead: 'failed', peopleRead: 'whole' }), [['all', 'all']])
  assert.deepEqual(gaps({ allRead: 'cut', peopleRead: 'failed' }), [['cut', 'people']])
  assert.deepEqual(gaps({ allRead: 'whole', runsRead: 'failed', elsewhere: 2 }), [['runs', 'runs']])
  assert.deepEqual(gaps({ allRead: 'whole', elsewhere: 2 }), [['elsewhere', null]])
  const text = yesterdayGaps(RANGE, { all, people: null, allRead: 'cut', peopleRead: 'whole', runsRead: 'whole' })[0].text
  assert.match(text, /^Every change by people is here\. Automatic changes before .+ were not read/)
})

test("review 6: the accounts the server's people read leaves out are not counted as people here", () => {
  const go = readFileSync(new URL('../../../go/internal/dashboard/csp.go', import.meta.url), 'utf8')
  const server = [...go.match(/var cspAuditMachine = \[\]string\{([^}]+)\}/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
  assert.ok(server.includes('test.'))
  assert.deepEqual(day.PROGRAM_NAMES, server)
  for (const name of server) {
    const { counts, rows } = yesterdayRows(RANGE, { all: { rows: [row('a', '10:00:00', { user: `${name.toUpperCase()}x@example.com`, who_kind: 'person' })] }, runs: [], tenant: 't' })
    assert.equal(counts.Automatic, 1, name)
    assert.equal(rows[0].kind, 'automated account', name)
  }
  const { counts } = yesterdayRows(RANGE, { all: { rows: [row('a', '10:00:00', { user: 'greatest.hits@example.com', who_kind: 'person' })] }, runs: [], tenant: 't' })
  assert.equal(counts.People, 1)
})

test('yesterday leaves out account checks', () => {
  const range = { startMs: Date.parse('2026-12-01T00:00:00Z'), endMs: Date.parse('2026-12-02T00:00:00Z') }
  const rows = [{ id: 'a', ts: '2026-12-01T10:00:00Z', resource: 'Validateaccount API' }, { id: 'b', ts: '2026-12-01T09:00:00Z', resource: 'subnet' }]
  assert.deepEqual(day.portalChanges(range, { rows }).map((r) => r.id), ['b'])
})

test('Yesterday keeps each unidentified change from both History reads', () => {
  const blank = row('', '10:00:00')
  const all = { rows: [blank, { ...blank }] }
  const people = { rows: [{ ...blank }, { ...blank, id: ' ' }, { ...blank, id: ' ' }] }
  const { rows } = yesterdayRows(RANGE, { all, people, runs: [], tenant: 't' })
  assert.equal(rows.length, 5)
  assert.equal(new Set(rows.map(r => r.id)).size, 5)
})

test('Yesterday keeps an unidentified change with no time and warns about coverage', () => {
  const all = { rows: [{ ...row('', '10:00:00'), ts: '' }] }
  const { rows } = yesterdayRows(RANGE, { all, runs: [], tenant: 't' })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].number, 'Unknown')
  const gaps = yesterdayGaps(RANGE, { all, allRead: 'whole', peopleRead: 'whole', runsRead: 'whole' })
  assert.match(gaps[0].text, /partial/i)
})

// Astra's review: a change with an ID but no usable time was dropped, and the
// day could then say there were no changes.
test('Yesterday keeps a change whose time cannot be read, and says so', () => {
  const all = { rows: [{ ...row('bad', '10:00:00'), ts: 'not-a-time' }, { ...row('none', '10:00:00'), ts: undefined }] }
  const { rows } = yesterdayRows(RANGE, { all, people: all, runs: [], tenant: 't' })
  assert.deepEqual(rows.map((r) => [r.id, r.number]), [['portal:bad', 'Unknown'], ['portal:none', 'Unknown']])
  const gaps = yesterdayGaps(RANGE, { all, allRead: 'whole', peopleRead: 'whole', runsRead: 'whole' })
  assert.deepEqual(gaps.map((g) => g.key), ['untimed'])
  assert.match(gaps[0].text, /no time/i)
  // A whole day with every time readable still has nothing to say.
  assert.deepEqual(yesterdayGaps(RANGE, { all: { rows: [row('a', '10:00:00')] }, allRead: 'whole', peopleRead: 'whole', runsRead: 'whole' }), [])
})
