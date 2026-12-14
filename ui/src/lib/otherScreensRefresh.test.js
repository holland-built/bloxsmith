import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
const source = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
function expression(file, pattern, scope) {
  const match = source(file).match(pattern)
  assert.ok(match, String(pattern))
  return new Function(...Object.keys(scope), `return !!(${match[1]})`)(...Object.values(scope))
}
const error = new Error('refresh failed')
test('saved charts retain both held catalog and held results', () => {
  const check = (optionsData, resultData) => expression('../components/SavedChart.jsx', /\) : ([^\n]*options.error[^\n]*) \? \(/, {
    options: { data: optionsData, error }, result: { data: resultData, error }, status: resultData?.status,
  })
  assert.equal(check({ combos: [] }, { status: 'ok', rows: [{}] }), false)
  assert.equal(check({ combos: [] }, { status: 'empty', rows: [] }), false)
  assert.equal(check(null, { status: 'ok' }), true)
  assert.equal(check({ combos: [] }, null), true)
  assert.equal(check({ combos: [] }, { status: 'error' }), true)
})
for (const [feed, pattern] of [['list', /if \(([^\n]*list.error[^\n]*)\) \{/], ['result', /if \(([^\n]*result.error[^\n]*)\) return/]]) {
  test(`other-data chart ${feed} retains held data and rejects errors`, () => {
    const check = (data) => expression('../tabs/ChartAnyData.jsx', pattern, { [feed]: { data, error }, status: data?.status })
    assert.equal(check({ status: 'ok' }), false)
    assert.equal(check({ status: 'error' }), true)
    assert.equal(check(null), true)
  })
}
test('item detail retains held rows and empty results', () => {
  const check = (body) => expression('../components/ItemPage.jsx', /const failed = ([^\n]+)/, { api: { data: body, error }, body })
  assert.equal(check({ availability: 'ok' }), false)
  assert.equal(check({ availability: 'empty' }), false)
  assert.equal(check({ availability: 'error' }), true)
  assert.equal(check(null), true)
})
test('Portal audit retains only results belonging to the failed search', () => {
  const check = (result, resultQuery, lastQuery) => expression('../tabs/Audit.jsx', /\) : ([^\n]*error[^\n]*) \? \(\n\s*\/\/ The same words/, { result, resultQuery, lastQuery, error })
  assert.equal(check({ status: 'ok', rows: [{}] }, 'alice', 'alice'), false)
  assert.equal(check({ status: 'ok', rows: [] }, 'alice', 'alice'), false)
  assert.equal(check({ status: 'ok', rows: [{}] }, 'alice', 'bob'), true)
  assert.equal(check(null, null, 'alice'), true)
})
test('Portal audit records the query with the successful result', async () => {
  const fn = source('../tabs/Audit.jsx').match(/  function runSearch\(query\) \{[^]*?\n  \}/)[0]
  let resultQuery, result
  const payload = { rows: [{ user: 'alice' }] }
  const held = {}
  const runSearch = new Function('q', 'setLoading', 'setError', 'setLastQuery', 'setResult', 'setResultQuery', 'fetch', 'asked', `${fn}; return runSearch`)(
    '', () => {}, () => {}, () => {}, (v) => { result = v }, (v) => { resultQuery = v },
    async (url) => { await held[url]; return { ok: true, json: async () => ({ ...payload, url }) } }, { current: 0 },
  )
  runSearch('alice')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(result.rows, payload.rows)
  assert.equal(resultQuery, 'alice')
  // An older search that answers last never replaces the newer one.
  let answer
  held['/api/csp-audit?q=bob'] = new Promise((r) => { answer = r })
  runSearch('bob')
  runSearch('carol')
  await new Promise((resolve) => setImmediate(resolve))
  answer()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual([result.url, resultQuery], ['/api/csp-audit?q=carol', 'carol'])
})
test('Portal audit only marks displayed results as from before', () => {
  const check = (result, resultQuery, lastQuery, loading = false) => expression('../tabs/Audit.jsx', /\{(error && result[^?]+) \? ' · last check failed, showing data from before'/, { result, resultQuery, lastQuery, loading, error })
  assert.equal(check({ status: 'ok' }, 'alice', 'alice'), true)
  assert.equal(check({ status: 'error' }, 'alice', 'alice'), false)
  assert.equal(check({ status: 'ok' }, 'alice', 'bob'), false)
  assert.equal(check(null, 'alice', 'alice'), false)
  assert.equal(check({ status: 'ok' }, 'alice', 'alice', true), false)
})
test('other-data picker marks its held list in the existing count note', () => {
  const check = (data, loading = false) => expression('../tabs/ChartAnyData.jsx', /\{(list.error && list.data[^?]+) \? ' · last check failed, showing data from before'/, { list: { data, error, loading } })
  assert.equal(check({ status: 'ok' }), true)
  assert.equal(check({ status: 'error' }), false)
  assert.equal(check(null), false)
  assert.equal(check({ status: 'ok' }, true), false)
})
