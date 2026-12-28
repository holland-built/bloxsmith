import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
const source = () => readFileSync(new URL('../tabs/Network.jsx', import.meta.url), 'utf8')
function expression(pattern, scope) {
  const match = source().match(pattern)
  assert.ok(match, String(pattern))
  return new Function(...Object.keys(scope), `return !!(${match[1]})`)(...Object.values(scope))
}
test('Network keeps held inventory including an empty subnet list', () => {
  const check = (data, loading = false) => expression(/const feedDown = ([^\n]+)/, { data: { data, loading, error: new Error('refresh failed') } })
  assert.equal(check({ subnets: [], _meta: { subnets: 'empty' } }), false)
  assert.equal(check(null), true)
  assert.equal(check({ subnets: [] }), true)
  assert.equal(check({ _meta: { subnets: 'ok' } }), true)
  assert.equal(check(null, true), false)
  assert.match(source(), /const subnetsStatus = feedDown \? 'error' : meta.subnets/)
})
test('IP spaces keeps held data and rejects payload errors', () => {
  const check = (data) => expression(/\) : ([^\n]*ipam.error[^\n]*) \? \(/, { ipam: { data, error: new Error('refresh failed') }, status: data?.status })
  assert.equal(check({ status: 'ok' }), false)
  assert.equal(check({ status: 'empty' }), false)
  assert.equal(check({ status: 'error' }), true)
  assert.equal(check(null), true)
})
test('IP spaces only labels displayed held data as from before', () => {
  const check = (data, loading = false) => expression(/\{(ipam.error && ipam.data[^?]+) \? ' · last check failed, showing data from before'/, { ipam: { data, loading, error: new Error('refresh failed') }, status: data?.status })
  assert.equal(check({ status: 'ok' }), true)
  assert.equal(check({ status: 'error' }), false)
  assert.equal(check(null), false)
  assert.equal(check({ status: 'ok' }, true), false)
})
test('a failed refresh over an empty network list shows the failure, not "No networks" (#502)', () => {
  const list = readFileSync(new URL('../tabs/NetworkList.jsx', import.meta.url), 'utf8')
  const failed = list.match(/const listFailed = unused \? !!unusedApi\.error[^:]* : ([^\n]+)/)?.[1]
  assert.ok(failed)
  const check = (subnetsStatus, readFailed) => new Function('subnetsStatus', 'readFailed', `return !!(${failed})`)(subnetsStatus, readFailed)
  assert.equal(check('empty', true), true)
  assert.equal(check('ok', true), true)
  assert.equal(check('error', false), true)
  assert.equal(check('ok', false), false)
  // The body asks that before it asks whether there are any rows, so it matches the count line.
  assert.match(list, /: listFailed && !listed\.length \? <FeedUnavailable [^\n]*\n\s+: !listed\.length \? <Empty>/)
})
