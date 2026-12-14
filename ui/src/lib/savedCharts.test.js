// Run with: npm test  (node --test, no test framework dependency)
import { PAGE_NAMES } from './pageNames.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SAVED_CHART_PAGES, newChartId, chartViewName, buildChartBlob, parseSavedChart, loadSavedCharts, saveChart, removeChart,
  loadSavedChart, replacePanel,
} from './savedCharts.js'

const picks = { count: 'dns', split: 'domain', window: '7d', over: 'none', top: 10 }

// A fetch that answers from a fixed table and records what it was asked.
function fakeFetch(routes) {
  const calls = []
  const impl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method ?? 'GET', body: opts.body && JSON.parse(opts.body) })
    const r = routes[`${opts.method ?? 'GET'} ${url}`]
    if (!r) return { ok: false, status: 404, json: async () => ({}) }
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.body }
  }
  return { impl, calls }
}

test('the pages a chart can go on, with their plain names', () => {
  assert.deepEqual(SAVED_CHART_PAGES.map((p) => p.id), ['overview', 'dns', 'security', 'network', 'infra'])
  assert.deepEqual(SAVED_CHART_PAGES.map((p) => p.name), ['overview', 'dns', 'security', 'network', 'infra'].map((id) => PAGE_NAMES[id]))
  assert.equal(SAVED_CHART_PAGES.at(-1).name, 'Servers and services')
})

test('a new id is random lower-case letters and digits, never the title', () => {
  const a = newChartId()
  assert.match(a, /^[a-z0-9]{12}$/)
  assert.notEqual(newChartId(), a)
  assert.equal(chartViewName('k3x9q2m7ab12'), '__chart_k3x9q2m7ab12')
})

test('the saved body is the picks and nothing else, the name trimmed', () => {
  assert.deepEqual(buildChartBlob({ id: 'k3x9q2m7ab12', title: '  Top domains ', tab: 'dns', picks }), {
    name: '__chart_k3x9q2m7ab12',
    chart: { v: 1, title: 'Top domains', tab: 'dns', picks },
  })
})

test('a stored record reads back, and a broken one is ignored', () => {
  const rec = { name: '__chart_k3x9q2m7ab12', saved_at: '2026-10-22T10:00:00Z', chart: { v: 1, title: 'Top domains', tab: 'dns', picks } }
  assert.deepEqual(parseSavedChart(rec), { id: 'k3x9q2m7ab12', title: 'Top domains', tab: 'dns', picks, savedAt: '2026-10-22T10:00:00Z' })
  assert.equal(parseSavedChart({ name: '__layout_dns', order: [] }), null)
  assert.equal(parseSavedChart({ name: '__chart_k3x9q2m7ab12', chart: { v: 2, title: 'x', tab: 'dns', picks } }), null)
  assert.equal(parseSavedChart({ name: '__chart_k3x9q2m7ab12', chart: { v: 1, title: 'x', tab: 'dns' } }), null)
  assert.equal(parseSavedChart(null), null)
})

test("a page loads only its own saved charts, oldest first, and skips every other view", async () => {
  const chart = (id, tab, at) => ({ name: `__chart_${id}`, saved_at: at, chart: { v: 1, title: id, tab, picks } })
  const { impl, calls } = fakeFetch({
    'GET /api/views': { body: { views: [
      { name: '__chart_bbbbbbbb', saved_at: '2026-10-22T11:00:00Z' },
      { name: '__chart_aaaaaaaa', saved_at: '2026-10-22T12:00:00Z' },
      { name: '__chart_cccccccc', saved_at: '2026-10-22T09:00:00Z' },
      { name: '__layout_dns', saved_at: '2026-10-22T09:00:00Z' },
    ] } },
    'GET /api/views/__chart_aaaaaaaa': { body: chart('aaaaaaaa', 'dns', '2026-10-22T12:00:00Z') },
    'GET /api/views/__chart_bbbbbbbb': { body: chart('bbbbbbbb', 'dns', '2026-10-22T11:00:00Z') },
    'GET /api/views/__chart_cccccccc': { body: chart('cccccccc', 'security', '2026-10-22T09:00:00Z') },
  })
  const got = await loadSavedCharts('dns', impl)
  assert.deepEqual(got.map((c) => c.id), ['bbbbbbbb', 'aaaaaaaa'])
  assert.ok(!calls.some((c) => c.url.includes('__layout_')), 'a layout is never read as a chart')
})

test('one chart that cannot be read does not hide the others', async () => {
  const good = { name: '__chart_aaaaaaaa', saved_at: '2026-10-22T12:00:00Z', chart: { v: 1, title: 'a', tab: 'dns', picks } }
  const impl = async (url) => {
    if (url === '/api/views') return { ok: true, json: async () => ({ views: [{ name: '__chart_aaaaaaaa' }, { name: '__chart_bbbbbbbb' }] }) }
    if (url.endsWith('aaaaaaaa')) return { ok: true, json: async () => good }
    return { ok: true, json: async () => { throw new SyntaxError('bad JSON') } }
  }
  assert.deepEqual((await loadSavedCharts('dns', impl)).map((c) => c.id), ['aaaaaaaa'])
})

test('a failed listing gives no charts rather than an error on the page', async () => {
  const { impl } = fakeFetch({ 'GET /api/views': { status: 500, body: {} } })
  assert.deepEqual(await loadSavedCharts('dns', impl), [])
})

test('save posts the body and throws when the server refuses it; remove deletes by id', async () => {
  const { impl, calls } = fakeFetch({
    'POST /api/views': { body: { ok: true } },
    'DELETE /api/views/__chart_k3x9q2m7ab12': { body: { ok: true } },
  })
  await saveChart({ id: 'k3x9q2m7ab12', title: 'Top domains', tab: 'dns', picks }, impl)
  assert.deepEqual(calls[0].body, buildChartBlob({ id: 'k3x9q2m7ab12', title: 'Top domains', tab: 'dns', picks }))
  await removeChart('k3x9q2m7ab12', impl)
  assert.equal(calls[1].method, 'DELETE')

  const refused = fakeFetch({ 'POST /api/views': { status: 400, body: { ok: false, error: "that combination of choices isn't available" } } })
  await assert.rejects(saveChart({ id: 'k3x9q2m7ab12', title: 'x', tab: 'dns', picks }, refused.impl), /isn't available/)
})

test('a replacing chart carries the panel it replaces, there and back', () => {
  const blob = buildChartBlob({ id: 'k3x9q2m7ab12', title: 'Queries', tab: 'dns', picks, replaces: 'dns-query-volume-7d' })
  assert.equal(blob.chart.replaces, 'dns-query-volume-7d')
  assert.equal(parseSavedChart({ ...blob, saved_at: 't' }).replaces, 'dns-query-volume-7d')
  assert.equal('replaces' in buildChartBlob({ id: 'k3x9q2m7ab12', title: 'Q', tab: 'dns', picks }).chart, false)
})

test('one saved chart reads back by id, or null when it is gone', async () => {
  const rec = { name: '__chart_k3x9q2m7ab12', saved_at: 't', chart: { v: 1, title: 'Q', tab: 'dns', picks } }
  const { impl } = fakeFetch({ 'GET /api/views/__chart_k3x9q2m7ab12': { body: rec } })
  assert.equal((await loadSavedChart('k3x9q2m7ab12', impl)).title, 'Q')
  assert.equal(await loadSavedChart('nothere12345', impl), null)
})

// A fake of the view store: listing, read, write and delete over one Map.
function fakeStore(initial = {}) {
  const views = new Map(Object.entries(initial))
  const calls = []
  const impl = async (url, opts = {}) => {
    const method = opts.method ?? 'GET'
    calls.push(`${method} ${url}`)
    const name = decodeURIComponent(url.replace('/api/views/', ''))
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => body })
    if (url === '/api/views' && method === 'GET') return reply(200, { views: [...views.keys()].map((n) => ({ name: n })) })
    if (url === '/api/views' && method === 'POST') {
      const b = JSON.parse(opts.body)
      views.set(b.name, b)
      return reply(200, { ok: true })
    }
    if (method === 'DELETE') return views.delete(name) ? reply(200, { ok: true }) : reply(404, {})
    return views.has(name) ? reply(200, views.get(name)) : reply(404, {})
  }
  return { impl, views, calls }
}

test('replace saves the chart and hides the original in the page layout, keeping the rest of it', async () => {
  const store = fakeStore({
    __layout_dns: { name: '__layout_dns', order: ['dns-zones'], layout: { version: 1, spans: { 'dns-zones': 3 }, hidden: ['dns-rpz'] } },
  })
  const chart = { id: 'k3x9q2m7ab12', title: 'Queries', tab: 'dns', picks, replaces: 'dns-query-volume-7d' }
  await replacePanel(chart, store.impl)
  assert.equal(store.views.get('__chart_k3x9q2m7ab12').chart.replaces, 'dns-query-volume-7d')
  const layout = store.views.get('__layout_dns')
  assert.deepEqual(layout.layout.hidden, ['dns-rpz', 'dns-query-volume-7d'])
  assert.deepEqual(layout.order, ['dns-zones'])
  assert.deepEqual(layout.layout.spans, { 'dns-zones': 3 })
})

test('replace on a page with no saved layout starts one with only that panel hidden', async () => {
  const store = fakeStore()
  await replacePanel({ id: 'k3x9q2m7ab12', title: 'Q', tab: 'dns', picks, replaces: 'dns-query-volume-7d' }, store.impl)
  assert.deepEqual(store.views.get('__layout_dns').layout.hidden, ['dns-query-volume-7d'])
})

// Answers for the store above, except what `down` says about a request.
const failing = (store, down) => async (url, opts = {}) => {
  const how = down(opts.method ?? 'GET', url)
  if (how === 'lost') throw new TypeError('network')
  if (how === 'garbled') return { ok: true, status: 200, json: async () => { throw new SyntaxError('cut short') } }
  return how ? { ok: false, status: how, json: async () => ({ error: 'x' }) } : store.impl(url, opts)
}
const REPLACING = { id: 'k3x9q2m7ab12', title: 'Q', tab: 'dns', picks, replaces: 'dns-query-volume-7d' }
const ARRANGED = { name: '__layout_dns', order: ['dns-zones'], layout: { version: 1, spans: { 'dns-zones': 3 }, hidden: ['dns-rpz'] } }

for (const how of [500, 'lost', 'garbled']) for (const url of ['/api/views', '/api/views/__layout_dns']) {
  test(`replace never saves over an arrangement it could not read (${how} from ${url}), and a second try finishes`, async () => {
    const store = fakeStore({ __layout_dns: ARRANGED })
    await assert.rejects(replacePanel(REPLACING, failing(store, (m, u) => m === 'GET' && u === url && how)), /new chart is saved, but the original panel may still be there/)
    assert.deepEqual(store.views.get('__layout_dns'), ARRANGED)
    assert.ok(store.views.has('__chart_k3x9q2m7ab12'))
    await replacePanel(REPLACING, store.impl)
    assert.deepEqual(store.views.get('__layout_dns').layout.hidden, ['dns-rpz', 'dns-query-volume-7d'])
    assert.equal([...store.views.keys()].filter((k) => k.startsWith('__chart_')).length, 1)
  })
}

test('a refused chart save hides nothing', async () => {
  const store = fakeStore({ __layout_dns: ARRANGED })
  await assert.rejects(replacePanel(REPLACING, failing(store, (m) => m === 'POST' && 400)), /^Error: x$/)
  assert.deepEqual([...store.views.entries()], [['__layout_dns', ARRANGED]])
})

test('a saved chart that could not be read is not one that is gone', async () => {
  const rec = { name: '__chart_k3x9q2m7ab12', chart: { v: 1, title: 'Q', tab: 'dns', picks } }
  const store = fakeStore({ [rec.name]: rec })
  for (const how of [500, 'lost', 'garbled']) await assert.rejects(loadSavedChart('k3x9q2m7ab12', failing(store, () => how)))
  assert.equal(await loadSavedChart('nothere12345', store.impl), null)
})

// Answers that came back fine but do not say how the page is arranged.
const answering = (store, at, body) => async (url, opts = {}) =>
  (opts.method ?? 'GET') === 'GET' && url === at ? { ok: true, status: 200, json: async () => body } : store.impl(url, opts)
const NEWER = { ...ARRANGED, layout: { ...ARRANGED.layout, version: 2 } }
for (const [what, at, body] of [
  ['an arrangement of another version', '/api/views/__layout_dns', NEWER],
  ['an arrangement with an unknown part', '/api/views/__layout_dns', { ...ARRANGED, layout: { ...ARRANGED.layout, x: 1 } }],
  ['an empty arrangement', '/api/views/__layout_dns', {}],
  ['a list without views', '/api/views', {}],
  ['a list that is nothing', '/api/views', null],
]) {
  test(`replace never saves over ${what}`, async () => {
    const store = fakeStore({ __layout_dns: ARRANGED })
    await assert.rejects(replacePanel(REPLACING, answering(store, at, body)), /could not read how the page is arranged/)
    assert.deepEqual(store.views.get('__layout_dns'), ARRANGED)
  })
}

test('an arrangement deleted after the list was read counts as never arranged', async () => {
  const store = fakeStore({})
  await replacePanel(REPLACING, answering(store, '/api/views', { views: [{ name: '__layout_dns' }] }))
  assert.deepEqual(store.views.get('__layout_dns').layout.hidden, ['dns-query-volume-7d'])
})

for (const how of [500, 'lost']) {
  test(`an arrangement that could not be saved (${how}) is said in plain words`, async () => {
    const store = fakeStore({ __layout_dns: ARRANGED })
    let posts = 0
    await assert.rejects(replacePanel(REPLACING, failing(store, (m) => m === 'POST' && ++posts === 2 && how)),
      { message: "The new chart is saved, but the original panel may still be there too. Bloxsmith could not save the page's arrangement. Press Replace to try again." })
  })
}
