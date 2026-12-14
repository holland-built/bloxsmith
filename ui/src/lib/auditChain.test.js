// Run with: npm test  (node --test, no test framework dependency)
//
// ---------------------------------------------------------------------------
// The shapes here are copied from a real `/api/audit/log` response on the live
// tenant (2026-08-20, 837 entries), not invented. That matters for two of them:
// `ts` is float epoch SECONDS, and `seq`/`key_id`/`mac` are present on 718 of
// the 837 and absent on the rest, so "an entry with no seq" is a normal state
// and not a corrupt one.

import assert from 'node:assert/strict'
import test from 'node:test'
import { chainRows, detailText, entryTimeMs, eventTally, joinPages, olderPages, pageOf, readShortfall, truncationNote } from './auditChain.js'

test('asset action rows retain the confirmed count and change reference', () => {
  for (const event of ['asset-manage', 'asset-unmanage', 'asset-undo']) {
    const [row] = chainRows([{ event, detail: { count: 3, change_ref: 'CHG-42', tenant: 't1' } }])
    assert.match(row.detail, /Count: 3/)
    assert.match(row.detail, /Change ref: CHG-42/)
  }
})

const REAL_ENTRY = {
  actor: 'loopback',
  event: 'write-refused-read-only',
  ts: 1784580619.265203,
  detail: {
    image_digest: 'app-vdev-cda9016',
    instance_id: '52066f34',
    method: 'GET',
    path: '/api/teardown/seed-demo/stream',
    reason: 'tenant-read-only',
    tenant: 'a1b2c3d4e5f6/-',
  },
  hash: '123ba6f',
  prev_hash: '0000000',
  seq: 41,
}

// --- the 1970 bug -----------------------------------------------------------

test('float epoch seconds become milliseconds, not a date in 1970', () => {
  const ms = entryTimeMs(1784580619.265203)
  assert.equal(ms, 1784580619265.203)
  assert.equal(new Date(ms).getUTCFullYear(), 2026)
  // The whole point: the naive reading is off by a factor of 1000 and produces
  // a date that renders without complaint.
  assert.equal(new Date(1784580619.265203).getUTCFullYear(), 1970)
})

test('an ISO string still works, so a portal row handed here does not become 1970 either', () => {
  const ms = entryTimeMs('2026-08-20T14:54:18.899007Z')
  assert.equal(new Date(ms).getUTCFullYear(), 2026)
})

test('a numeric STRING is epoch seconds, not whatever Date.parse makes of it', () => {
  assert.equal(entryTimeMs('1784580619.265203'), 1784580619265.203)
})

test('an unusable timestamp is null, never a guess', () => {
  for (const bad of [undefined, null, '', '   ', 'not a date', {}, [], NaN, Infinity]) {
    assert.equal(entryTimeMs(bad), null, `${JSON.stringify(bad)} must be null`)
  }
})

// --- detail ----------------------------------------------------------------

test('detail drops the two keys every entry carries and says the rest in words', () => {
  assert.equal(
    detailText(REAL_ENTRY.detail),
    'Request: GET /api/teardown/seed-demo/stream · Reason: tenant-read-only · Account: a1b2c3d4e5f6/-',
  )
})

test('detail names known keys in words and de-underscores unknown ones', () => {
  assert.equal(
    detailText({ block: 'ipam/address_block/1', cidr: 24, subnet: '10.10.0.0' }),
    'Address block: ipam/address_block/1 · Prefix length: 24 · Network: 10.10.0.0',
  )
  assert.equal(detailText({ error: 'request refused', id: 'dns/record/1' }), 'Error: request refused · Item: dns/record/1')
  assert.equal(detailText({ from: 'v1.0.0' }), 'From version: v1.0.0')
  assert.equal(detailText({ demo_change: true }), 'Demo change: true')
  assert.equal(detailText({ path: '/api/x' }), 'Request: /api/x')
})

test('detail survives a nested value, a null and a non-object', () => {
  assert.equal(detailText({ a: { b: 1 }, c: null }), 'A: {"b":1} · C: —')
  for (const bad of [undefined, null, 'string', 42, ['a']]) assert.equal(detailText(bad), '')
})

test('an entry whose detail is only the two noise keys renders an empty cell, not "{}"', () => {
  assert.equal(detailText({ image_digest: 'app-v3.68.2', instance_id: 'abc' }), '')
})

// --- rows -------------------------------------------------------------------

test('a chain entry becomes a row whose time and sort key are the same number', () => {
  const [row] = chainRows([REAL_ENTRY])
  assert.equal(row.actor, 'loopback')
  assert.equal(row.event, 'write-refused-read-only')
  assert.equal(row._ms, 1784580619265.203)
  assert.equal(row._key, 'seq-41')
  assert.ok(row._search.includes('tenant-read-only'))
  assert.ok(row._search.includes('write-refused-read-only'))
  assert.equal(row._search, row._search.toLowerCase(), 'the haystack must be pre-lowercased')
})

test('an entry with no seq still gets a unique key — 119 of 837 real entries have none', () => {
  const { seq, ...noSeq } = REAL_ENTRY
  void seq
  const rows = chainRows([noSeq, noSeq])
  assert.equal(rows[0]._key, 'idx-0')
  assert.equal(rows[1]._key, 'idx-1')
  assert.notEqual(rows[0]._key, rows[1]._key)
})

test('order is preserved exactly — the panel owns sort, this does not', () => {
  const rows = chainRows([{ event: 'a' }, { event: 'b' }, { event: 'c' }])
  assert.deepEqual(rows.map((r) => r.event), ['a', 'b', 'c'])
})

test('a missing or non-array entries field is an empty list, never a throw', () => {
  for (const bad of [undefined, null, {}, 'entries', 7]) assert.deepEqual(chainRows(bad), [])
})

test('a garbage entry renders blank fields rather than "undefined" on screen', () => {
  const [row] = chainRows([{}])
  assert.equal(row.actor, '')
  assert.equal(row.event, '')
  assert.equal(row.detail, '')
  assert.equal(row._ms, null)
})

// --- tally ------------------------------------------------------------------

test('the tally counts event kinds, most frequent first', () => {
  // The real distribution, scaled down.
  const entries = [
    ...Array(6).fill({ event: 'write-authorized' }),
    ...Array(4).fill({ event: 'write-refused-read-only' }),
    ...Array(2).fill({ event: 'update-apply' }),
    { event: 'provision-subnet' },
  ]
  assert.deepEqual(eventTally(entries), [
    { event: 'write-authorized', count: 6 },
    { event: 'write-refused-read-only', count: 4 },
    { event: 'update-apply', count: 2 },
    { event: 'provision-subnet', count: 1 },
  ])
})

test('a tie breaks by name, so the chart does not reshuffle between polls', () => {
  const a = eventTally([{ event: 'zeta' }, { event: 'alpha' }])
  const b = eventTally([{ event: 'alpha' }, { event: 'zeta' }])
  assert.deepEqual(a, b)
  assert.equal(a[0].event, 'alpha')
})

test('an event with no name is counted as "unnamed" rather than dropped', () => {
  assert.deepEqual(eventTally([{ event: '' }, {}]), [{ event: 'unnamed', count: 2 }])
})

test('a kind this code has never seen counts on the day it is added', () => {
  // The guard against the outcome-binary this replaced: nothing here enumerates
  // event names, so a new one needs no edit.
  assert.deepEqual(eventTally([{ event: 'some-event-invented-tomorrow' }]), [
    { event: 'some-event-invented-tomorrow', count: 1 },
  ])
})

// --- the list saying it is short --------------------------------------------

test('a clean response disclaims nothing', () => {
  assert.equal(readShortfall({ entries: [], chain_valid: true }), null)
  assert.equal(readShortfall(undefined), null)
  // Present-but-zero must read the same as absent: the server omits these, and a
  // consumer that renders on the key existing would show a banner for a healthy log.
  assert.equal(readShortfall({ skipped_lines: 0, read_error: '' }), null)
})

test('an unreadable log says so', () => {
  assert.match(readShortfall({ read_error: 'is a directory' }), /could not be read \(is a directory\)/)
})

test('dropped lines say how many, and singular reads correctly', () => {
  assert.match(readShortfall({ skipped_lines: 2 }), /2 lines on disk could not be decoded/)
  assert.match(readShortfall({ skipped_lines: 1 }), /1 line on disk could not be decoded/)
})

test('both failures at once are both said — they are different failures', () => {
  const s = readShortfall({ read_error: 'boom', skipped_lines: 3 })
  assert.match(s, /could not be read/)
  assert.match(s, /3 lines/)
})

// --- the list saying it is only the newest page ------------------------------

test('a complete response says nothing about truncation', () => {
  assert.equal(truncationNote({ entries: [], returned: 12, total: 12, truncated: false }), null)
})

test('a payload from before these fields existed renders exactly as it did', () => {
  // A tab left open across a deploy holds this shape. Nothing may be inferred
  // from returned-versus-total here, so the older payload gets no banner at all.
  assert.equal(truncationNote({ entries: [], chain_valid: true }), null)
  assert.equal(truncationNote({ returned: 200, total: 837 }), null)
})

test('no data at all is null, never a throw', () => {
  assert.equal(truncationNote(undefined), null)
  assert.equal(truncationNote(null), null)
})

test('a capped page names the newest N, the real total, and the filter it limits', () => {
  const s = truncationNote({ returned: 200, total: 837, truncated: true })
  assert.match(s, /newest 200/)
  assert.match(s, /837/, 'the authoritative total must be on screen')
  assert.match(s, /filter/, 'the browser-side filter only covers what was sent, and must say so')
  assert.match(s, /not the rest of the log/)
})

test('the sentence says where the rest of the log is, because this screen cannot fetch it', () => {
  // The cap was justified by /api/audit/export staying the complete record, and
  // `grep -rn "audit/export" ui/src tests docs README.md` returns nothing: there
  // is no Export control in the app. Without this clause the note names a
  // shortfall and offers no way to act on it. panelHelp.js documents the log as
  // "not downloadable" on purpose, so the way out is the log on disk, named the
  // way Audit.jsx's OfflineCheckHint names `bloxsmith audit verify`.
  const s = truncationNote({ returned: 200, total: 837, truncated: true })
  assert.match(s, /audit_log\.jsonl/, 'the rest of the log is a file, and the reader is told which')
  assert.match(s, /bloxsmith audit verify/, 'the command that locates it, per OfflineCheckHint')
  // Two overclaims this must never make.
  assert.doesNotMatch(s, /api\/audit\/export/, 'an API route is not an instruction a reader can follow')
  assert.doesNotMatch(s, /download/i, 'panelHelp.js documents the log as not downloadable from here')
})

test('both figures are locale-formatted, so 12,500 does not render as 12500', () => {
  const s = truncationNote({ returned: 1000, total: 12500, truncated: true })
  assert.match(s, /1,000/)
  assert.match(s, /12,500/)
})

test('a truncated payload with no total never dresses the page size up as one', () => {
  // The malformed case. `total ?? returned` here would print "200 of 200
  // entries" and re-ship the bug sampleCount.js was written for.
  const s = truncationNote({ returned: 200, truncated: true })
  assert.doesNotMatch(s, /of 200/, '200 is the page size, never the figure after "of"')
  assert.doesNotMatch(s, /200\+/, '"200+ entries" reads as a measured lower bound, not a page size')
  assert.match(s, /not known from this response/)
  assert.match(s, /longer log/)
  assert.match(s, /filter/)
  // The pointer is part of the shared clause, so a degraded payload still says
  // where the entries it cannot count are.
  assert.match(s, /audit_log\.jsonl/)
})

test('a truncated payload with neither figure still refuses to invent one', () => {
  const s = truncationNote({ truncated: true })
  assert.doesNotMatch(s, /\d/, 'no number is knowable from this payload, so none may appear')
  assert.match(s, /only the newest entries/)
  // The filename carries no digit, so naming it cannot smuggle a figure in.
  assert.match(s, /audit_log\.jsonl/)
})

// --- paging back past the cap (issue #172) ----------------------------------
//
// A page is {first, entries}: entries[i] sits at position first + i in the log.
// The log is append-only, so a position never moves, and pages join on position.

const at = (first, n, tag = 'h') =>
  Array.from({ length: n }, (_, i) => ({ event: `event-${first + i}`, hash: `${tag}${first + i}`, prev_hash: `${tag}${first + i - 1}` }))
const events = (page) => page.entries.map((e) => e.event)

test('pageOf reads first_index, and refuses a payload without it', () => {
  assert.deepEqual(pageOf({ first_index: 6, entries: at(6, 2) }), { first: 6, entries: at(6, 2) })
  assert.equal(pageOf({ entries: at(0, 2) }), null) // a server from before #172
  assert.equal(pageOf({ first_index: 3 }), null)
  assert.equal(pageOf(undefined), null)
})

test('joinPages puts an older page directly before a newer one', () => {
  const j = joinPages({ first: 2, entries: at(2, 4) }, { first: 6, entries: at(6, 4) })
  assert.equal(j.first, 2)
  assert.deepEqual(events(j), ['event-2', 'event-3', 'event-4', 'event-5', 'event-6', 'event-7', 'event-8', 'event-9'])
})

test('joinPages takes the overlap once, from the newer page', () => {
  // The newest window slid forward by two between polls: 6..9 then 8..11.
  const j = joinPages({ first: 2, entries: at(2, 8) }, { first: 8, entries: at(8, 4) })
  assert.equal(j.first, 2)
  assert.equal(j.entries.length, 10)
  assert.deepEqual(events(j).slice(-4), ['event-8', 'event-9', 'event-10', 'event-11'])
})

test('joinPages refuses a gap rather than hiding it', () => {
  // More than one page of appends between polls: positions 6 and 7 were never seen.
  assert.equal(joinPages({ first: 2, entries: at(2, 4) }, { first: 8, entries: at(8, 4) }), null)
})

test('joinPages refuses pages that disagree about the same position', () => {
  // Same positions, different hashes: the log on disk is not the one the older
  // page was read from. Mixing the two would show rows from two different logs.
  const older = { first: 2, entries: at(2, 8) }
  assert.equal(joinPages(older, { first: 8, entries: at(8, 4, 'x') }), null)
})

test('joinPages refuses a log that got shorter', () => {
  assert.equal(joinPages({ first: 2, entries: at(2, 8) }, { first: 6, entries: at(6, 2) }), null)
})

test('olderPages: a poll with nothing loaded changes nothing', () => {
  const s = { gen: 0, view: null }
  assert.equal(olderPages(s, { type: 'poll', data: { first_index: 6, entries: at(6, 4) } }), s)
})

test('olderPages: a loaded page joins the polled one, and later polls extend it', () => {
  let s = { gen: 0, view: null }
  const polled = { first_index: 6, entries: at(6, 4) }
  s = olderPages(s, { type: 'older', gen: 0, data: polled, page: { first_index: 2, entries: at(2, 4) } })
  assert.equal(s.view.first, 2)
  assert.equal(s.view.entries.length, 8)
  s = olderPages(s, { type: 'poll', data: { first_index: 8, entries: at(8, 4) } })
  assert.equal(s.view.first, 2)
  assert.deepEqual(events(s.view).slice(-2), ['event-10', 'event-11'])
})

test('olderPages: a gap drops what was loaded and starts a new generation', () => {
  let s = { gen: 0, view: { first: 2, entries: at(2, 8) } }
  s = olderPages(s, { type: 'poll', data: { first_index: 20, entries: at(20, 4) } })
  assert.deepEqual(s, { gen: 1, view: null })
})

test('olderPages: a reply from before a reset is ignored', () => {
  const s = { gen: 1, view: null }
  const late = { type: 'older', gen: 0, data: { first_index: 6, entries: at(6, 4) }, page: { first_index: 2, entries: at(2, 4) } }
  assert.equal(olderPages(s, late), s)
})

test('olderPages: a page that does not end where the view starts is ignored', () => {
  const s = { gen: 0, view: { first: 2, entries: at(2, 8) } }
  // A duplicate reply for a cursor already loaded.
  const dup = { type: 'older', gen: 0, data: { first_index: 6, entries: at(6, 4) }, page: { first_index: 2, entries: at(2, 4) } }
  assert.equal(olderPages(s, dup).view.first, 2)
  assert.equal(olderPages(s, dup).view.entries.length, 8)
})

test('truncationNote counts what is loaded, and goes quiet once all of it is', () => {
  const data = { returned: 200, total: 837, truncated: true, first_index: 637 }
  assert.doesNotMatch(truncationNote({ returned: 200, total: 837, truncated: true }), /Load older/) // cannot page
  assert.match(truncationNote(data, 400), /Showing the newest 400 of 837 entries/)
  assert.match(truncationNote(data, 400), /Load older/)
  assert.doesNotMatch(truncationNote(data, 400), /download/i)
  assert.equal(truncationNote(data, 837), null)
})

test('joinPages refuses touching pages whose link does not match', () => {
  // No overlap to compare, so the chain link is the only check: a log rewritten
  // to the same length between two reads must not join.
  assert.equal(joinPages({ first: 2, entries: at(2, 4, 'x') }, { first: 6, entries: at(6, 4) }), null)
})

test('olderPages: a reply joins the poll that landed while it was out', () => {
  const s = { gen: 0, view: null }
  const next = olderPages(s, {
    type: 'older', gen: 0,
    data: { first_index: 6, entries: at(6, 4) },
    latest: { first_index: 8, entries: at(8, 4) },
    page: { first_index: 2, entries: at(2, 4) },
  })
  assert.equal(next.view.first, 2)
  assert.deepEqual(events(next.view).slice(-1), ['event-11'])
})

// --- plain detail (GUI audit C8, round 3) -------------------------------------

test('plain detail says a subnet with its size, names an item by its kind, and drops version tags', async () => {
  const { plainDetail } = await import('./auditChain.js')
  assert.equal(plainDetail({ block: 'ipam/address_block/1', cidr: '24', subnet: '10.10.0.0' }), 'Network: 10.10.0.0/24')
  // The item keeps its own name on screen, so two records never read the same.
  assert.equal(plainDetail({ error: 'request refused', id: 'dns/record/1' }), 'Error: request refused · Item: DNS record 1')
  assert.equal(plainDetail({ id: 'ipam/address_block/abc-2' }), 'Item: Address block abc-2')
  assert.equal(plainDetail({ from: 'v1.0.0', image_digest: 'x' }), 'Was version 1.0.0')
  assert.equal(plainDetail({ from: 'v1.0.0', to: 'v1.1.0' }), 'Version 1.0.0 to 1.1.0')
  assert.equal(plainDetail({ cidr: 24 }), 'Network size: /24')
  assert.equal(plainDetail({ demo_change: true }), 'Demo change: true')
})

test('a chain row shows the plain detail and keeps the record for its title and the filter', () => {
  const [row] = chainRows([{ actor: 'a', event: 'provision-subnet', ts: 1, detail: { block: 'ipam/address_block/1', cidr: '24', subnet: '10.10.0.0' } }])
  assert.equal(row.detail, 'Network: 10.10.0.0/24')
  assert.equal(row._record, 'Address block: ipam/address_block/1 · Prefix length: 24 · Network: 10.10.0.0')
  assert.match(row._search, /ipam\/address_block\/1/)
})
