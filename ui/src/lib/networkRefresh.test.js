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
test('the subnet landing keeps held empty results after a failed refresh', () => {
  const check = (subnetsStatus) => expression(/const listFailed = ([^\n]+)/, { subnetsStatus, readFailed: true })
  assert.equal(check('empty'), false)
  assert.equal(check('ok'), false)
  assert.equal(check('error'), true)
})
test('an empty subnet list from before says it may be out of date', () => {
  const src = source()
  assert.match(src, /listComplete \? `No \$\{landingWhat\}\.\$\{readFailed \? ' The latest read failed, so this may be out of date\.' : ''\}`/)
  assert.match(src, /some may be \$\{minUtil\}% full or more\.\$\{readFailed \? ' The latest read failed, so this may be out of date\.' : ''\}`/)
})
test('a search over subnets from before says it may be out of date', () => {
  assert.match(source(), /`None of the \$\{landingWhat\} match your search\.\$\{readFailed \? ' The latest read failed, so this may be out of date\.' : ''\}`/)
})
