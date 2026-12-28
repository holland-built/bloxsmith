import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import { pageOf } from '../../lib/evidenceRows.js'
import { attentionRows, otherPageRows } from '../../lib/inboxRows.js'
import { ackKey, activeMarks, age, columns, migrateMarks, problemRows, readMarks, signalMark } from './problems.js'

const now = Date.parse('2026-11-30T00:00:00Z')
const stamp = now / 1000 - 2 * 86400
const signal = { category: 'dns-ttl-anomaly', severity: 'warn', detected_at: stamp, entity_id: 'dns/auth_zone/a' }
const zone = { key: 'zones:TTL Too Low', title: '2 DNS zones with cache time too short', sev: 'warn', zones: [{ id: signal.entity_id, name: 'a.test' }] }

test('a seen item reopens when its severity, membership or start changes', () => {
  const marks = { [ackKey(signal)]: signalMark(signal) }
  const seen = (r, s) => problemRows([r], [s], marks)[0].acknowledged
  assert.equal(seen(zone, signal), true)
  assert.equal(seen(zone, { ...signal, severity: 'crit' }), false)
  assert.equal(seen(zone, { ...signal, detected_at: stamp + 1 }), false)
  assert.equal(seen({ ...zone, zones: [...zone.zones, { id: 'other' }] }, signal), false)
  const fallback = problemRows([zone], [], {})[0].markKeys[0]
  assert.equal(problemRows([{ ...zone, sev: 'crit' }], [], { [fallback.key]: fallback })[0].acknowledged, false)
})

test('legacy marks transfer only once and only by exact match, expire on refresh and stay in one account', t => {
  const values = new Map([['bx:incident-acks', JSON.stringify({ [ackKey(signal)]: now, other: now })]])
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => { if (original) Object.defineProperty(globalThis, 'localStorage', original); else delete globalThis.localStorage })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) } })
  assert.equal(migrateMarks('a', [{ ...signal, detected_at: stamp + 1 }], now), null)
  const marks = migrateMarks('a', [signal], now)
  assert.equal(marks[ackKey(signal)].at, now)
  assert.equal(migrateMarks('b', [signal], now), null)
  assert.deepEqual(readMarks('b', now), {})
  assert.deepEqual(activeMarks(marks, now + 14 * 86400000), {})
  assert.deepEqual(JSON.parse(values.get('bx:incident-acks')), { other: now })
})

test('sort by severity, then longest, leaving unknown dates last and distinguishing first seen', () => {
  const rows = problemRows([{ key: 'a', sev: 'warn' }, { key: 'b', sev: 'crit', since: stamp + 12 },
    { key: 'c', sev: 'crit', seen: stamp }, { key: 'd', sev: 'warn', seen: stamp - 20 }], [], {})
  assert.deepEqual(rows.map(r => r.key), ['c', 'b', 'd', 'a'])
  assert.deepEqual(rows.map(r => age(r, now)), ['At least 2 days', '1 day', 'At least 2 days', 'Not known'])
  assert.equal(age({ oldest: stamp, cut: true }, now), 'Oldest at least 2 days')
})

test('name the threat kinds only when every threat has a recorded kind', () => {
  const data = ['C2', 'Phishing', 'C2'].map(description => ({ severity: 'critical', description }))
  const cells = () => columns(otherPageRows({ insights: { data } })[0])
  assert.deepEqual(cells(), ['Critical threats, in 2 kinds', '3 threats'])
  data[1].description = 'C2'
  assert.deepEqual(cells(), ['Critical threats, in 1 kind', '3 threats'])
  delete data[1].description
  assert.deepEqual(cells(), ['Critical threats', '3 threats'])
})

test('5,000 zones are one problem and only the visible page is drawn', () => {
  const zones = Array.from({ length: 5000 }, (_, i) => ({ id: String(i), fqdn: 'z' + i + '.test', issues: ['High Neg-TTL'] }))
  const rows = attentionRows({ inventory: { hosts: [], zones } }, [], [], [], now)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].zones.length, 5000)
  const source = readFileSync(new URL('Problems.jsx', import.meta.url), 'utf8').replace(/^import .*$/gm, '').replaceAll('export default ', '').replaceAll('export function', 'function')
  const { code } = transformSync('Problems.jsx', source, { jsx: { runtime: 'classic', pragma: 'element' } })
  const counts = {}
  const draw = vm.runInNewContext(code + '\n;({ Affected, Rows })', {
    useGroups: () => ({}), linkOn: () => true, React: { Fragment: 'fragment' }, Pager: 'pager', useState: v => [v], pageOf,
    element: tag => { const key = tag.name || tag; counts[key] = (counts[key] || 0) + 1 },
  })
  draw.Affected({ items: rows[0].zones })
  draw.Rows({ rows: zones })
  assert.equal(counts.li, 3)
  assert.equal(counts.Problem, 12)
  const signals = zones.map(z => ({ ...signal, entity_id: z.id, message: z.fqdn }))
  const [group] = problemRows(rows, signals, {})
  assert.equal(group.markKeys.length, zones.length)
})

test('every server category survives missing inventory and incident summaries', () => {
  for (const [category, entity_type, entity_id, message, severity, affects] of [
    ['subnet-utilization', 'subnet', 'ipam/subnet/a', 'Office at 92% utilization', 'crit', '1 network'],
    ['dns-ttl-anomaly', 'zone', signal.entity_id, 'a.test: TTL Too Low', 'warn', '1 zone'],
    ['dhcp-expired-lease', 'lease', '192.0.2.1', 'Lease 192.0.2.1 (printer) expired', 'warn', '1 lease'],
    ['dnssec-unsigned', 'posture', 'dnssec-posture', '1094 of 2000 DNS zones with public names not signed (DNSSEC)', 'info', 'Public DNS zones'],
  ]) {
    const s = { ...signal, category, entity_type, entity_id, message, severity }
    const [row] = problemRows([], [s], { [ackKey(s)]: signalMark(s) })
    assert.equal(row.sev, severity === 'info' ? 'note' : severity)
    assert.equal(columns(row)[1], affects)
    if (category === 'dnssec-unsigned') assert.match(row.title, /^1,094 of 2,000 DNS zones/)
    assert.equal(row.affected[0].id, entity_id)
    assert.equal(age(row, now), 'At least 2 days')
    assert.equal(row.acknowledged, true)
    assert.equal(age(problemRows([], [{ ...s, first_seen_unknown: true }], {})[0], now), 'Not known')
  }
})

test('partial inventory keeps only unmatched signals in the extra row', () => {
  const extra = { ...signal, entity_id: 'dns/auth_zone/b', detected_at: stamp + 1 }
  const rows = problemRows([zone], [signal, extra], { [ackKey(signal)]: signalMark(signal) })
  assert.deepEqual(rows.map(r => r.markKeys), [[signalMark(signal)], [signalMark(extra)]])
  assert.deepEqual(rows.map(r => r.acknowledged), [true, false])
})
