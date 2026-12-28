import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = () => readFileSync(new URL('../tabs/Security.jsx', import.meta.url), 'utf8')
function expression(pattern, scope) {
  const match = source().match(pattern)
  assert.ok(match, String(pattern))
  return new Function(...Object.keys(scope), `return !!(${match[1]})`)(...Object.values(scope))
}

for (const feed of ['ctem', 'threats', 'assetInsights', 'assetRisk', 'ctemAssets']) {
  test(`${feed} keeps held data, but rejects missing data and failed payloads`, () => {
    const loading = feed === 'threats' ? 'ChartLoading type="upDownBars"' : 'Skeleton'
    const pattern = new RegExp(`${feed}\\.loading \\? <${loading}[^]*? : ([^\\n]+) \\? \\(`)
    const check = (data) => expression(pattern, { [feed]: { data, error: new Error('refresh failed') }, status: data?.status })
    assert.equal(check({ status: 'ok' }), false)
    assert.equal(check({ status: 'empty' }), false)
    assert.equal(check({ status: 'error' }), true)
    assert.equal(check(null), true)
  })
}
for (const [feed, name, avail] of [['hostnames', 'hDead', 'hAvail'], ['ips', 'iDead', 'iAvail']]) {
  test(`${feed} keeps its own held surface data`, () => {
    const check = (data) => expression(new RegExp(`const ${name} = ([^\\n]+)`), {
      [feed]: { data, error: new Error('refresh failed') }, [avail]: data?.availability,
    })
    assert.equal(check({ availability: 'ok' }), false)
    assert.equal(check({ availability: 'error' }), true)
    assert.equal(check(null), true)
  })
}
test('security inventory keeps held sections', () => {
  const check = (data) => expression(/const dead = ([^\n]+)/, { hub: { data, error: new Error('refresh failed'), loading: false }, body: data })
  assert.equal(check({}), false)
  assert.equal(check(null), true)
  assert.equal(check({ availability: 'error' }), true)
})
test('threat insights keeps held arrays and rejects failed payloads', () => {
  const check = (data) => expression(/function InsightsPanel[^]*?const unavailable = ([^]*?)\n  const rows/, { d: data })
  assert.equal(check([]), false)
  assert.equal(check({ results: [{}] }), false)
  assert.equal(check({ data: [], unavailable: 'Failed' }), true)
  assert.equal(check({}), true)
  assert.equal(check({ availability: 'error' }), true)
  assert.equal(check(null), true)
})
for (const [feed, guard, good, bad] of [
  ['ctem', 'status', 'ok', 'error'], ['assetRisk', 'status', 'ok', 'error'],
  ['ctemAssets', 'status', 'ok', 'error'], ['insights', 'unavailable', false, true],
  ['hostnames', 'hDead', false, true], ['ips', 'iDead', false, true], ['hub', 'dead', false, true],
]) {
  test(`${feed} labels only displayed held data as from before`, () => {
    const pattern = new RegExp(`\\{(${feed}\\.error && ${feed}\\.data[^?]+) \\? (?:'|<span className="text-note text-muted">) · last check failed, showing data from before`)
    const check = (data, loading, failed, error = new Error('refresh failed')) => expression(pattern, { [feed]: { data, loading, error }, [guard]: failed })
    assert.equal(check({}, false, good), true)
    assert.equal(check({}, false, bad), false)
    assert.equal(check(null, false, good), false)
    assert.equal(check({}, true, good), false)
    assert.equal(check({}, false, good, null), false)
  })
}
test('the Exposure-by-severity from-before note uses the note style', () => {
  const src = readFileSync(new URL('../tabs/Security.jsx', import.meta.url), 'utf8')
  assert.match(src, /ctem\.error && ctem\.data && !ctem\.loading && status !== 'error' \? <span className="text-note text-muted"> · last check failed, showing data from before<\/span> : null/)
})
