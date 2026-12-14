import test from 'node:test'
import assert from 'node:assert/strict'
import { blockOutcome, clearBlock, getBlock, isWebsite, readingOf, sendBlock, settleBlock, siteOf } from './websiteBlock.js'

const READY = { ok: true, configured: true, list: '77', name: 'Blocked websites', account: 'lab/-', policies: ['All offices'], listed: false, never_add: false }
const reply = (data, status = 200) => ({ status, ok: status < 400, data })

test('only a website can be blocked: no IP, network, single word or empty event', () => {
  for (const q of ['bad.example.com', 'bad.example.com.', 'BAD.Example.com']) assert.ok(isWebsite(q), q)
  for (const q of ['10.0.0.5', '2001:db8::1', '10.0.0.0/24', 'printer02', '', null, undefined, 'two words.com']) assert.ok(!isWebsite(q), String(q))
  assert.equal(siteOf(' bad.example.com. '), 'bad.example.com')
})

test('a check names its list and account, and what Infoblox did not say stays not known', () => {
  assert.deepEqual(readingOf(reply(READY)), { state: 'ready', list: '77', name: 'Blocked websites', account: 'lab/-', policies: ['All offices'], listed: false, neverAdd: false, coveredBy: '' })
  assert.equal(readingOf(reply({ ...READY, covered_by: 'example.com' })).coveredBy, 'example.com')
  const bare = readingOf(reply({ ...READY, policies: null, listed: null, never_add: undefined }))
  assert.deepEqual([bare.policies, bare.listed, bare.neverAdd], [null, null, null])
  assert.deepEqual(readingOf(reply({ ...READY, policies: [] })).policies, [])
  assert.equal(readingOf(reply({ ok: true, configured: false })).state, 'unset')
  for (const bad of [reply(null), reply({ ok: false, error: 'x' }, 502), reply({ ...READY, name: undefined }), reply({ ...READY, list: undefined }), reply({ ...READY, account: '' })]) {
    assert.equal(readingOf(bad).state, 'failed')
  }
})

test('only a list that was read back is done; no clear answer is never called refused', () => {
  assert.equal(blockOutcome(reply({ ok: true, outcome: 'verified' })).state, 'done')
  const unsure = [
    reply({ ok: true }), reply(null), reply(null, 504), reply({ error: 'network error' }, 0), reply({ ok: false, error: 'internal error' }, 500),
    reply({ outcome: 'unverified', error: 'write submitted but read-back did not confirm' }, 504),
    reply({ outcome: 'rejected', error: 'block request rejected: EOF' }, 502),
  ]
  for (const r of unsure) assert.equal(blockOutcome({ ...r, ok: r.status === 200 }).state, 'unsure', JSON.stringify(r))
  assert.match(blockOutcome(reply({ outcome: 'unverified', error: 'Infoblox did not answer within 12s. The change may already have applied.' }, 504)).text, /^Infoblox did not answer within 12s\.$/)
})

test('a clear no keeps its reason', () => {
  for (const [status, data] of [
    [502, { outcome: 'rejected', error: 'Infoblox refused to block bad.example.com (HTTP 403). Nothing was changed.' }],
    [502, { outcome: 'rejected', error: 'Infoblox refused the call (HTTP 403). This key needs a group.' }],
    [502, { outcome: 'not-sent', error: 'Infoblox did not answer within 30s. Nothing was sent.' }],
    [409, { outcome: 'not-sent', error: 'This was previewed on another Infoblox account.' }],
    [428, { error: 'needs a change reference. Nothing was changed.' }],
    [403, { error: 'this account is look only' }],
  ]) assert.deepEqual(blockOutcome(reply(data, status)), { state: 'refused', text: data.error })
  assert.match(blockOutcome(reply({ error: 'unauthorized' }, 401)).text, /dashboard token is required/)
})

test('nothing is sent without a finished check, and a second press while sending sends nothing', async () => {
  const sent = []
  let answer
  const fetchWas = globalThis.fetch
  globalThis.fetch = (url, opts) => { sent.push([url, opts.method, JSON.parse(opts.body)]); return new Promise((done) => { answer = done }) }
  try {
    for (const reading of [undefined, { state: 'checking' }, { state: 'again' }, { state: 'failed' }]) await sendBlock({ site: 'bad.example.com', action: 'block', reading })
    assert.deepEqual(sent, [])
    const job = { site: 'bad.example.com', action: 'block', reading: readingOf(reply(READY)), accountName: 'Lab' }
    const first = sendBlock(job)
    await sendBlock(job)
    clearBlock(job.site)
    assert.equal(getBlock('BAD.example.com.').state, 'sending')
    assert.deepEqual(sent, [['/api/block-domain', 'POST', { domain: 'bad.example.com', account: 'lab/-', list: '77' }]])
    answer(new Response(JSON.stringify({ ok: true, outcome: 'verified' })))
    await first
    assert.equal(getBlock(job.site).state, 'done')
    clearBlock(job.site)
    assert.equal(getBlock(job.site), undefined)
  } finally { globalThis.fetch = fetchWas }
})

test('a new check replaces an old result only with what it knows about the same account', async () => {
  const site = 'old.example.com', was = globalThis.fetch
  const ready = (more) => readingOf(reply({ ...READY, ...more }))
  const now = () => [getBlock(site)?.state, getBlock(site)?.action]
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, outcome: 'unverified', error: 'no answer' }), { status: 504 })
  try {
    settleBlock(site, ready({ listed: true }))
    assert.equal(getBlock(site), undefined, 'a check alone is no result')
    await sendBlock({ site, action: 'unblock', reading: ready() })
    for (const r of [{ state: 'failed' }, { state: 'unset' }, ready({ listed: null }), ready({ listed: false, account: 'other/-' })]) settleBlock(site, r)
    assert.deepEqual(now(), ['unsure', 'unblock'])
    settleBlock(site, ready({ listed: true }))
    assert.deepEqual(now(), ['done', 'block'])
    settleBlock(site, ready({ listed: false }))
    assert.equal(getBlock(site), undefined)
  } finally { globalThis.fetch = was }
})
