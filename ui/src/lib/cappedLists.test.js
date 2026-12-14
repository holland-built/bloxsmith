// Run with: npm test  (node --test)
//
// Four feeds stop at a row limit: DHCP leases, zone signing, blocklist zones
// and load-balanced names. The server says `truncated` with the `limit` when
// more rows exist. These prove the words, then that the pages use them.
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { countOf } from './plainWords.js'
import { countPlus, cutAt, dnsSigningWords, leaseNoMatch, leasesHeadline, leasesShown, plusIf } from './cappedLists.js'

const read = (p) => fs.readFileSync(new URL(`../tabs/${p}`, import.meta.url), 'utf8')
const CUT = { status: 'ok', count: 5000, truncated: true, limit: 5000 }
const WHOLE = { status: 'ok', count: 4999 }

test('cutAt trusts only a true flag with its limit', () => {
  assert.equal(cutAt(CUT), 5000)
  for (const d of [WHOLE, null, undefined, { truncated: true }, { limit: 5000 }, { truncated: 'yes', limit: 5000 }]) assert.equal(cutAt(d), null)
})

test('the leases figure is "5,000+" when the list was cut and plain when it was not', () => {
  assert.equal(leasesHeadline(CUT, 5000).value, '5,000+')
  assert.match(leasesHeadline(CUT, 5000).tip, /Only the first 5,000 leases were read/)
  assert.equal(leasesHeadline(WHOLE, 4999).value, '4,999')
  assert.equal(leasesHeadline(WHOLE, 4999).tip, 'Leases on record from DHCP, in every state.')
  assert.equal(leasesHeadline(CUT, null).value, null)
})

test('a search with no match says only the first 5,000 leases were searched', () => {
  assert.equal(leaseNoMatch(CUT), 'No match. Only the first 5,000 leases were searched, and there are more.')
  assert.equal(leaseNoMatch(WHOLE), 'no leases match')
})

test('the lease count names the rows read, never a false total', () => {
  assert.equal(leasesShown(CUT, 12, 5000), '12 of the first 5,000 read')
  assert.equal(leasesShown(WHOLE, 12, 4999), '12 of 4,999')
})

test('unsigned zones are partial when the list was cut', () => {
  const cut = dnsSigningWords(CUT, { unsigned: 1204, publicCount: 1300 })
  assert.deepEqual([cut.value, cut.sub], ['1,204+', 'of 1,300+ public'])
  assert.match(cut.note, /Only the first 5,000 zones were read/)
  const whole = dnsSigningWords(WHOLE, { unsigned: 1204, publicCount: 1300 })
  assert.deepEqual([whole.value, whole.sub, whole.note], ['1,204', 'of 1,300 public', ''])
})

test('a zero in a cut list stays 0: "0+" says nothing', () => {
  assert.equal(plusIf(CUT, 0), '0')
  assert.equal(plusIf(CUT, 500), '500+')
  assert.equal(plusIf(WHOLE, 500), '500')
  assert.equal(countOf(countPlus(WHOLE, 1), 'zone'), '1 zone')
  assert.equal(countOf(countPlus(CUT, 500), 'zone'), '500+ zones')
})

// The pages' own headline functions, run as refresh.test.js runs them.
async function headlinesOf(page, extra = {}) {
  const src = read(page)
  const pick = (name, scope) => {
    const start = src.indexOf(`function ${name}(`)
    return new Function(...Object.keys(scope), `${src.slice(start, src.indexOf('\n}', start) + 2)}; return ${name}`)(...Object.values(scope))
  }
  const libs = {
    ...await import('./measured.js'), ...await import('./utilBands.js'), ...await import('./severity.js'),
    ...await import('./dnsCompare.js'), ...await import('./cappedLists.js'), ...extra,
  }
  return pick('headlines', page === 'Dns.jsx' ? { ...libs, signing: pick('signing', {}) } : libs)
}

test('the Network headline shows "5,000+" leases when cut, "4,999" when not', async () => {
  const headlines = await headlinesOf('Network.jsx')
  const leases = (data) => headlines([], {}, 'empty', { data }).find((r) => r.label === 'Leases').value
  assert.equal(leases(CUT), '5,000+')
  assert.equal(leases(WHOLE), '4,999')
})

test('the Zone signing headline is partial when cut, and never Healthy', async () => {
  const headlines = await headlinesOf('Dns.jsx', { ttlChecked: () => true, hasIssues: () => false, SERVICES_LIMIT: 200 })
  const tile = (data, statuses) => headlines({
    qps: {}, services: {}, zones: [], zonesStatus: 'empty',
    dnssec: { data: { ...data, rows: statuses.map((s) => ({ public_name: true, dnssec_status: s })) } },
  }).find((r) => r.key === 'signing')
  const cut = tile(CUT, ['UNSIGNED', 'UNSIGNED', 'SIGNED'])
  assert.deepEqual([cut.value, cut.sub], ['2+', 'of 3+ public'])
  assert.match(cut.tip, /Only the first 5,000 zones were read/)
  const whole = tile(WHOLE, ['UNSIGNED', 'UNSIGNED', 'SIGNED'])
  assert.deepEqual([whole.value, whole.sub], ['2', 'of 3 public'])
  assert.doesNotMatch(whole.tip, /Only the first/)
  assert.equal(tile(CUT, ['SIGNED']).word, 'Partly checked')
  assert.equal(tile(WHOLE, ['SIGNED']).word, 'Healthy')
})

// No JSX transform in this suite, so the wiring is checked from source.
test('Network uses the words', () => {
  const s = read('Network.jsx')
  assert.match(s, /<Empty>\{leaseNoMatch\(dhcp\.data\)\}<\/Empty>/)
  assert.match(s, /leasesShown\(dhcp\.data, filtered\.length, rows\.length\)/)
  assert.match(s, /data-leases-partial=""/)
})

test('Dns uses the words', () => {
  const s = read('Dns.jsx')
  // With some zones unread, "all signed" is not known.
  assert.match(s, /cut !== null \? 'no public zones without signing in the part read' : 'all zones with public names are signed'/)
  assert.match(s, /\{cut !== null \? 'Signed share of those read' : 'Signed share'\}/)
  assert.match(s, /data-signing-partial=""/)
  assert.match(s, /countOf\(countPlus\(rpz\.data, total\), 'zone'\)/)
  assert.match(s, /countOf\(countPlus\(dtcLbdn\.data, total\), 'name'\)/)
})
