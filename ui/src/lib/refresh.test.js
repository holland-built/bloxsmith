// Run with: npm test  (node --test, no test framework dependency)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

function makeStorage(seed) {
  const map = new Map(Object.entries(seed || {}))
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  }
}

// One fresh module per test: the choice is module-level state.
let instance = 0
async function load(seed, { breakStorage = false } = {}) {
  globalThis.localStorage = breakStorage
    ? {
        getItem() { throw new Error('storage disabled') },
        setItem() { throw new Error('storage disabled') },
      }
    : makeStorage(seed)
  const mod = await import(`./refresh.js?case=${instance++}`)
  return { mod, store: globalThis.localStorage }
}

test.afterEach(() => { delete globalThis.localStorage })

test('the choices are 30 sec, 1 min, 5 min, 15 min and Off, and 30 sec is the default', async () => {
  const { mod } = await load()
  assert.deepEqual(mod.REFRESH_CHOICES.map((c) => c.label), ['30 sec', '1 min', '5 min', '15 min', 'Off'])
  assert.equal(mod.getRefresh(), '30s')
  assert.equal(mod.getRefreshMs(), 30_000)
})

test('the choice is remembered in this browser', async () => {
  const first = await load()
  first.mod.setRefresh('5m')
  assert.equal(first.store.getItem('refreshEvery'), '5m')
  const again = await load({ refreshEvery: '5m' })
  assert.equal(again.mod.getRefresh(), '5m')
  assert.equal(again.mod.getRefreshMs(), 300_000)
})

test('an unrecognised stored value falls back to 30 sec', async () => {
  const { mod } = await load({ refreshEvery: 'soon' })
  assert.equal(mod.getRefresh(), '30s')
})

test('unusable storage still lets the choice change', async () => {
  const { mod } = await load(null, { breakStorage: true })
  mod.setRefresh('off')
  assert.equal(mod.getRefresh(), 'off')
  assert.equal(mod.getRefreshMs(), null)
})

test('a change tells subscribers, and setting the same value does not', async () => {
  const { mod } = await load()
  let told = 0
  const stop = mod.subscribeRefresh(() => { told += 1 })
  mod.setRefresh('1m')
  mod.setRefresh('1m')
  assert.equal(told, 1)
  stop()
})

test('30 sec leaves every interval in the app exactly as it was', async () => {
  const { mod } = await load()
  for (const poll of [30_000, 60_000, 300_000, 3_600_000]) {
    assert.equal(mod.feedIntervalMs(poll, false, 30_000), poll)
  }
})

test('a normal feed runs at the slower of its own interval and the choice', async () => {
  const { mod } = await load()
  assert.equal(mod.feedIntervalMs(30_000, false, 300_000), 300_000)
  assert.equal(mod.feedIntervalMs(3_600_000, false, 900_000), 3_600_000)
})

test('Off stops a normal feed', async () => {
  const { mod } = await load()
  assert.equal(mod.feedIntervalMs(60_000, false, null), null)
  assert.equal(mod.isFeedDue(1000, 60_000, false, null), false)
})

test('a feed under 30 sec and a live feed ignore the choice, including Off', async () => {
  const { mod } = await load()
  assert.equal(mod.feedIntervalMs(15_000, false, null), 15_000)
  assert.equal(mod.feedIntervalMs(20_000, false, 900_000), 20_000)
  assert.equal(mod.feedIntervalMs(60_000, true, null), 60_000)
  assert.equal(mod.feedIntervalMs(60_000, true, 900_000), 60_000)
})

test('a feed comes due on the tick that reaches its interval', async () => {
  const { mod } = await load()
  assert.equal(mod.isFeedDue(1, 30_000, false, 30_000), true)
  assert.equal(mod.isFeedDue(1, 30_000, false, 60_000), false)
  assert.equal(mod.isFeedDue(2, 30_000, false, 60_000), true)
})

test('connection and job progress feeds are marked live', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const conn = read('../components/ConnStatus.jsx')
  assert.match(conn, /useApi\('\/api\/vault\/status', \{[^}]*live: true/)
  assert.match(conn, /useApi\('\/api\/data', \{[^}]*live: true/)
  assert.match(read('../tabs/Infra.jsx'), /useApi\('\/api\/csp\/jobs', \{[^}]*live: true/)
  assert.match(read('../components/MadeList.jsx'), /useApi\('\/api\/desk\/runs', \{[^}]*live: true/)
  assert.match(read('../components/MadeRecent.jsx'), /useApi\('\/api\/desk\/runs', \{[^}]*live: true/)
})

// Exercise the page-local pure readers without loading React or a browser.
function pageReader(file, name, scope = {}) {
  const src = readFileSync(new URL(file, import.meta.url), 'utf8')
  const fn = src.match(new RegExp(`function ${name}\\([^]*?\\n\\}`))?.[0]
  assert.ok(fn, `${name} exists in ${file}`)
  return new Function(...Object.keys(scope), `${fn}; return ${name}`)(...Object.values(scope))
}

for (const page of ['Infra', 'Daily']) {
  test(`held ${page} slices survive a failed refresh`, () => {
    const sliceState = pageReader('./data.js', 'sliceState')
    const feedStatus = pageReader(`../tabs/${page}.jsx`, 'feedStatus', { sliceState })
    const error = new Error('refresh failed')
    assert.equal(feedStatus({ data: { hosts: [], _meta: { hosts: 'empty' } }, error }, 'hosts'), 'empty')
    assert.equal(feedStatus({ data: { hosts: [], _meta: { hosts: 'error' } }, error }, 'hosts'), 'error')
    assert.equal(feedStatus({ data: null, error }, 'hosts'), 'error')
  })
}

test('held down services survive a failed refresh', () => {
  const read = pageReader('../tabs/Infra.jsx', 'servicesDownLine')
  const error = new Error('refresh failed')
  const data = [{ name: 'DNS', availability: 'ok', not_running: [{ name: 'ns1' }] }]
  assert.equal(read('DNS', { data, error }).state, 'ok')
  assert.equal(read('DNS', { data: [{ ...data[0], availability: 'error' }], error }).state, 'failed')
})

test('held DNS signing counts survive a failed refresh', () => {
  const signing = pageReader('../tabs/Dns.jsx', 'signing')
  const error = new Error('refresh failed')
  const data = { status: 'ok', rows: [{ public_name: true, dnssec_status: 'SIGNED' }] }
  assert.equal(signing({ data, error }).failed, false)
  assert.equal(signing({ data, error }).signed, 1)
  assert.equal(signing({ data: { ...data, status: 'error' }, error }).failed, true)
})

test('held audit verdict survives a failed refresh with a visible warning', () => {
  const verdictOf = pageReader('../tabs/Audit.jsx', 'verdictOf')
  const error = new Error('refresh failed')
  assert.equal(verdictOf({ chain_valid: true }, error, false).word, 'Intact')
  assert.equal(verdictOf({ chain_valid: true }, error, false).state, 'warn')
  assert.equal(verdictOf({ chain_valid: true }, null, false).state, 'ok')
  assert.equal(verdictOf({ chain_valid: false, broken_index: 4 }, error, false).word, 'Tampered')
  assert.equal(verdictOf({ chain_verify_error: 'key lost' }, error, false).why, 'key lost')
  assert.equal(verdictOf(null, error, false).word, 'Not verified')
  const src = readFileSync(new URL('../tabs/Audit.jsx', import.meta.url), 'utf8')
  assert.match(src, /\{chain\.error && chain\.data && <span[^>]*>The latest check could not be loaded\. Showing the verdict from before\.<\/span>\}/)
})

test('held DNS headlines survive a failed refresh', async () => {
  const compare = await import('./dnsCompare.js')
  const severity = await import('./severity.js')
  const headlines = pageReader('../tabs/Dns.jsx', 'headlines', {
    ...compare, ...severity, ...await import('./cappedLists.js'), signing: pageReader('../tabs/Dns.jsx', 'signing'),
    ttlChecked: (await import('./dnsRows.js')).ttlChecked,
    hasIssues: () => false, clock: String, fmtQps: String, SERVICES_LIMIT: 200,
  })
  const error = new Error('refresh failed')
  const rows = headlines({
    qps: { data: { status: 'ok', rows: [{ hour: '2026-11-20T13:00:00Z', avg_value: 12 }] }, error },
    services: { data: { status: 'ok', rows: [{ name: 'dns1' }] }, error },
    dnssec: { data: { status: 'ok', rows: [] } }, zones: [], zonesStatus: 'empty',
  })
  assert.equal(rows.find((r) => r.key === 'queries').value, '12')
  assert.equal(rows.find((r) => r.key === 'services').value, '1')
})

test('held DHCP lease headline survives a failed refresh', async () => {
  const headlines = pageReader('../tabs/Network.jsx', 'headlines', {
    ...await import('./measured.js'), ...await import('./utilBands.js'), ...await import('./severity.js'),
    ...await import('./cappedLists.js'),
  })
  const error = new Error('refresh failed')
  const count = (data) => headlines([], {}, 'empty', { data, error }).find((r) => r.label === 'Leases').value
  assert.equal(count({ status: 'ok', count: 12 }), '12')
  assert.equal(count({ status: 'error', count: 12 }), null)
  assert.equal(count(null), null)
})

// Evaluate the note's actual JSX condition, so an unavailable panel cannot
// claim to be displaying a held result.
for (const [page, feed, scope, good, bad] of [
  ['Security', 'exposures', 'availability', 'ok', 'error'],
  ['Dns', 'qps', 'status', 'ok', 'error'],
  ['Dns', 'services', 'status', 'ok', 'error'],
  ['Dns', 'rpz', 'status', 'ok', 'error'],
  ['Dns', 'dtcLbdn', 'status', 'ok', 'error'],
  ['Network', 'overlaps', 'failed', false, true],
  ['overview/Briefing', 'audit', 'changes', { state: 'ok' }, { state: 'unavailable' }],
]) {
  test(`${page} ${feed} only labels displayed data as held`, () => {
    const src = readFileSync(new URL(`../tabs/${page}.jsx`, import.meta.url), 'utf8')
    const line = src.split('\n').find((s) => s.includes(`${feed}.error && ${feed}.data`) && s.includes('showing data from before'))
    assert.ok(line)
    const condition = line.slice(line.indexOf(`{${feed}.error`) + 1).split(/\s\?\s|\s&&\s<span/)[0]
    const shown = new Function(feed, scope, `return !!(${condition})`)
    const held = { error: new Error('refresh failed'), data: {}, loading: false }
    assert.equal(shown(held, good), true)
    assert.equal(shown(held, bad), false)
    assert.equal(shown({ ...held, data: null }, good), false)
    assert.equal(shown({ ...held, loading: true }, good), false)
  })
}

test('Overview DNS key only labels displayed data as held', async () => {
  const { keyNumbers } = await import('../tabs/overview/model.js')
  const data = { status: 'ok', rows: [{ hour: '2026-12-12T12:00:00Z', avg_value: 12 }] }
  const held = { error: new Error('refresh failed'), data, loading: false }
  const shown = dns => /showing data from before/.test(keyNumbers({ dns }).find(item => item.key === 'dns').line)
  assert.equal(shown(held), true)
  assert.equal(shown({ ...held, data: { ...data, status: 'error' } }), false)
  assert.equal(shown({ ...held, data: null }), false)
  assert.equal(shown({ ...held, loading: true }), false)
})

function pageExpression(page, pattern, scope) {
  const src = readFileSync(new URL(`../tabs/${page}${page.includes('/') ? '.js' : '.jsx'}`, import.meta.url), 'utf8')
  const expression = src.match(pattern)?.[1]
  assert.ok(expression, `${page}: ${pattern}`)
  return new Function(...Object.keys(scope), `return !!(${expression})`)(...Object.values(scope))
}

for (const [page, name, feedName, data, badData] of [
  ['Infra', 'failed', 'hostMetrics', { availability: 'ok', metrics: [{}] }, { availability: 'error' }],
  ['Infra', 'dead', 'feed', [{ availability: 'ok' }], [{ availability: 'error' }]],
  ['Daily', 'secDead', 'sec', { availability: 'ok' }, { availability: 'error' }],
]) {
  test(`${page} ${feedName} retains held data but rejects failed payloads`, () => {
    const pattern = new RegExp(`const ${name} = (${name === 'dead' ? '!feed.loading' : ''}[^\\n]+)`)
    const check = (data) => pageExpression(page, pattern, {
      [feedName]: { data, error: new Error('refresh failed'), loading: false },
      rows: Array.isArray(data) ? data : [],
    })
    assert.equal(check(data), false)
    assert.equal(check(badData), true)
    assert.equal(check(null), true)
  })
}

test('Overview allRead accepts held complete sources', () => {
  const check = (data) => pageExpression('overview/board', /const allRead = ([^]*?)\n  return/, {
    health: { data, error: new Error('refresh failed') },
    sitelists: { data, error: new Error('refresh failed') },
    HAS_HEALTH: ['DNS'], svc: { DNS: { availability: 'ok' } },
    issuesChecked: { DNS: true }, board: [],
  })
  assert.equal(check({}), true)
  assert.equal(check(null), false)
})

test('Audit summary count, summary body and log retain held entries', async () => {
  const { readShortfall } = await import('./auditChain.js')
  const src = readFileSync(new URL('../tabs/Audit.jsx', import.meta.url), 'utf8')
  const lines = src.split('\n').filter((line) => line.includes('readShortfall(chain.data)) ?'))
  assert.equal(lines.length, 3)
  for (const line of lines) {
    const expression = line.replace(/^.*?(?:right=\{|\) : )/, '').split(' ?')[0]
    const check = new Function('chain', 'total', 'entries', 'readShortfall', `return !!(${expression})`)
    const error = new Error('refresh failed')
    assert.equal(check({ data: { entries: [{}] }, error }, 1, [{}], readShortfall), false)
    assert.equal(check({ data: null, error }, 0, [], readShortfall), true)
    assert.equal(check({ data: { read_error: 'unreadable' }, error }, 0, [], readShortfall), true)
  }
})

test('Overview Updated pill marks held results as a failed refresh', () => {
  const src = readFileSync(new URL('../tabs/Overview.jsx', import.meta.url), 'utf8')
  const expression = src.match(/function Updated[^]*?const label = ([^\n]+)/)?.[1]
  const label = new Function('board', 'formatTime', `return ${expression}`)
  assert.equal(label({ stale: true, inventoryStale: true, fetchedAt: 123 }, () => '12:00 PM'), "Couldn't refresh · 12:00 PM")
  // Another feed failed while the inventory kept refreshing: its time is not when anything stopped.
  assert.equal(label({ stale: true, inventoryStale: false, fetchedAt: 123 }, () => '12:00 PM'), "Couldn't refresh")
  assert.equal(label({ stale: false, fetchedAt: 123 }, () => '12:00 PM'), 'Updated 12:00 PM')
  // An earlier copy arrived just now, so its arrival says nothing about its age.
  assert.equal(label({ older: true, stale: true, inventoryStale: true, fetchedAt: 123 }, () => '12:00 PM'), 'Showing an earlier copy')
  assert.equal(label({ feedDown: true }, String), 'Information is unavailable')
})

test('each Overview source can mark the page stale', () => {
  const names = ['data', 'sec', 'inc', 'health', 'sitelists', 'dns', 'dnsHealth', 'licenses', 'audit']
  const fresh = { older: false, ...Object.fromEntries(names.map((name) => [name, { data: {}, error: null, loading: false }])) }
  const pattern = /const stale = ([^\n]+)/
  for (const name of names) {
    assert.equal(pageExpression('overview/board', pattern, { ...fresh, [name]: { data: {}, error: new Error('refresh failed'), loading: false } }), true, name)
  }
  assert.equal(pageExpression('overview/board', pattern, { ...fresh, older: true }), true)
  assert.equal(pageExpression('overview/board', pattern, fresh), false)
  assert.equal(pageExpression('overview/board', pattern, { ...fresh, data: { data: null, error: new Error('first read failed') } }), false)
})

test('the Overview pill dates a failure only when the inventory itself failed', () => {
  const fresh = { data: {}, error: null, loading: false }
  const failed = { data: {}, error: new Error('refresh failed'), loading: false }
  const pattern = /const inventoryStale = ([^\n]+)/
  assert.equal(pageExpression('overview/board', pattern, { older: false, data: failed }), true)
  assert.equal(pageExpression('overview/board', pattern, { older: true, data: fresh }), true)
  // The inventory recovered while another feed stays down: still stale, but no time to show.
  assert.equal(pageExpression('overview/board', pattern, { older: false, data: fresh }), false)
  assert.equal(pageExpression('overview/board', pattern, { older: false, data: { data: null, error: new Error('first read failed') } }), false)
})
