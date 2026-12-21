// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as tour from './tour.js'
import { litPage, partOf } from '../lib/parts.js'
import { checkSamples } from '../lib/samples.js'

const { FRESH, clock, move, reopen, restore, usedTime } = tour
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LIVE = ['App.jsx', 'main.jsx', 'lib/api.js', 'lib/authFetch.js']
const SENDS = /\b(fetch|EventSource|XMLHttpRequest|WebSocket|sendBeacon)\b/g
const PACKAGES = new Set(['react', 'react-dom/client'])

/** Every file an entry reaches, through static, re-exported and lazy imports. */
function walk(entry) {
  const files = new Set()
  const problems = []
  const queue = [path.join(SRC, entry)]
  while (queue.length) {
    const file = queue.pop()
    if (files.has(file)) continue
    files.add(file)
    const name = path.relative(SRC, file)
    if (LIVE.includes(name) && name !== entry) problems.push(`${name} is live code`)
    if (!/\.(js|jsx)$/.test(file)) continue
    const code = fs.readFileSync(file, 'utf8')
    for (const word of new Set(code.match(SENDS))) problems.push(`${name} uses ${word}`)
    for (const m of code.matchAll(/\bimport\s*\(\s*(?!['"])/g)) problems.push(`${name} has an import the test cannot follow at ${m.index}`)
    for (const m of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)) {
      if (m[1].startsWith('.')) queue.push(path.resolve(path.dirname(file), m[1].split('?')[0]))
      else if (!PACKAGES.has(m[1])) problems.push(`${name} imports the package ${m[1]}`)
    }
  }
  return { files: [...files].map((f) => path.relative(SRC, f)), problems }
}

test('the presentation reaches no live code and nothing that can send a request', () => {
  const { files, problems } = walk('present/main.jsx')
  assert.deepEqual(problems, [])
  assert.deepEqual(files.sort(), [
    'lib/ibLogo.js', 'lib/parts.js', 'lib/samples.js', 'present/Present.jsx', 'present/bodies.jsx', 'present/main.jsx', 'present/parts.jsx', 'present/present.css', 'present/stops.js', 'present/tour.js',
  ])
})

test('the same walk catches the live app, so it would catch a slip here', () => {
  const { problems } = walk('main.jsx')
  for (const live of ['App.jsx is live code', 'lib/api.js is live code', 'lib/authFetch.js is live code', 'lib/authFetch.js uses fetch']) {
    assert.ok(problems.includes(live), live)
  }
  // The app's own display kit is off limits too: it brings the live code along.
  assert.ok(walk('components/kit.jsx').problems.some((p) => p.includes('is live code')))
})

test('present.html runs only its own entry and the same theme script as index.html', () => {
  const [present, index] = ['present.html', 'index.html'].map((f) => fs.readFileSync(path.join(SRC, '..', f), 'utf8'))
  const inline = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
  assert.deepEqual(inline(present), inline(index))
  assert.deepEqual([...present.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]), ['/src/present/main.jsx'])
})

// The page takes in the app's own frame, list and table styles, but not
// index.css. So the values those styles read are kept here by hand, and this is
// what keeps them the app's.
test('its colours and sizes are the app’s, and every one its styles ask for is there', () => {
  const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const vars = (css) => Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*([^;{}]+);/g)].map(([, name, value]) => [name, value.trim().toLowerCase()]))
  const follow = (all, value) => { let v = value; while (/^var\(--[\w-]+\)$/.test(v)) v = all[v.slice(4, -1)]; return v }
  const [mine, app] = [read('present/present.css'), read('index.css')]
  const cut = app.indexOf(':root[data-theme="light"] {')
  const appDark = vars(app.slice(0, cut)) // what follows the light block is for one part of a page
  const appLight = { ...appDark, ...vars(app.slice(cut, app.indexOf('\n}', cut))) }
  const at = mine.indexOf(':root[data-theme="dark"] {')
  const light = vars(mine.slice(0, at))
  const dark = { ...light, ...vars(mine.slice(at, mine.indexOf('}', at))) }
  let same = 0
  for (const [name, ours, theirs] of [['light', light, appLight], ['dark', dark, appDark]]) {
    for (const key of Object.keys(ours)) {
      if (!(key in theirs)) continue
      same++
      assert.equal(follow(ours, ours[key]), follow(theirs, theirs[key]), `${key}, ${name}`)
    }
  }
  assert.ok(same > 60, 'the comparison found the values')

  const taken = [...mine.matchAll(/@import "([^"]+)"/g)].map((m) => read(path.join('present', m[1])))
  assert.equal(taken.length, 3)
  // The search box's floating name and the panels are not drawn here.
  const notDrawn = /^--(color-chart-tooltip|color-card$)/
  const asked = new Set([mine, ...taken].join('\n').match(/(?<=var\()--[\w-]+(?=\))/g))
  const known = vars([mine, ...taken].join('\n'))
  assert.deepEqual([...asked].filter((name) => !(name in known) && !notDrawn.test(name)), [])
})

test('each stop is a page of the app and has that page’s name', () => {
  // Read as text: the stops bring their drawings along, which Node cannot load.
  const code = fs.readFileSync(path.join(SRC, 'present/stops.js'), 'utf8')
  const stops = [...code.matchAll(/id: '(\w+)', page: '(\w+)', title: (?:named\('(\w+)'\)|'([^']+)')/g)].map(([, id, page, named, own]) => {
    if (named) assert.equal(named, page)
    const part = partOf(page)
    return [id, part.label, litPage(page), own ?? part.pages.find(([p]) => p === page)[1]]
  })
  assert.deepEqual(stops, [
    ['overview', 'Dashboard', 'overview', 'Overview'], ['network', 'Dashboard', 'network', 'Networks'], ['servers', 'Dashboard', 'infra', 'Servers'],
    ['dns', 'Dashboard', 'dns', 'DNS'], ['security', 'Dashboard', 'security', 'Security'], ['site', 'Automation', '', 'Build a site'], ['results', 'Reports', 'value', 'Results'],
  ])
  assert.deepEqual(checkSamples(stops.map(([id]) => id)).map((c) => c.title), stops.map(([, , , title]) => title))
})

const STOPS = [{}, { opens: true }, {}]
const run = (s, ...steps) => steps.reduce((state, [type, now, more]) => move(state, { type, now, ...more }, STOPS), s)

test('time leaves out pauses, and Leave then Resume', () => {
  let s = run(FRESH, ['start', 1000], ['next', 11000], ['pause', 21000])
  assert.equal(clock(usedTime(s, 999000)), '0:20')
  s = run(s, ['next', 50000], ['pause', 100000])
  assert.deepEqual([s.stop, usedTime(s, 105000)], [2, 25000])
  s = run(s, ['leave', 105000], ['resume', 500000])
  assert.deepEqual([s.screen, s.stop, usedTime(s, 501000)], ['stop', 2, 26000])
  s = run(s, ['next', 502000])
  assert.deepEqual([s.screen, s.stop, usedTime(s, 999000)], ['ended', 2, 27000])
  assert.deepEqual(run(s, ['start', 5000]), { ...FRESH, screen: 'stop', begun: true, since: 5000 })
})

test('Back from the first stop keeps the presentation, and a stop opens fresh', () => {
  const s = run(FRESH, ['start', 0], ['pick', 1, { row: 4 }], ['next', 2])
  assert.deepEqual([s.stop, s.pick, s.open], [1, 0, true])
  const left = run(s, ['back', 3], ['back', 4])
  assert.deepEqual([left.screen, left.begun, left.since], ['ready', true, null])
  assert.equal(usedTime(run(left, ['go', 100, { stop: 2 }]), 110), 14)
})

test('time away in the app is not counted, and a link opens the first page with the place kept', () => {
  const s = run(FRESH, ['start', 1000], ['next', 2000]) // left at 5000, back at 905000
  assert.equal(reopen(s, 'reload', 5000, 905000, STOPS), s)
  const back = reopen(s, 'back_forward', 5000, 905000, STOPS)
  assert.deepEqual([back.screen, back.stop, usedTime(back, 906000)], ['stop', 1, 5000])
  const link = reopen(s, 'navigate', 5000, 905000, STOPS)
  assert.deepEqual([link.screen, link.stop, link.begun, usedTime(link, 990000)], ['ready', 1, true, 4000])
  const ended = run(s, ['end', 3000])
  assert.deepEqual(reopen(ended, 'navigate', 5000, 905000, STOPS), ended)
  // With no leaving time saved, nothing is guessed.
  assert.equal(usedTime(reopen(s, 'back_forward', 0, 905000, STOPS), 905000), 904000)
})

test('saved state comes back, and nonsense starts fresh', () => {
  const s = run(FRESH, ['start', 1000], ['next', 2000], ['pause', 3000])
  assert.deepEqual(restore(JSON.stringify(s), STOPS), s)
  const running = run(FRESH, ['start', 1000])
  assert.deepEqual(restore(JSON.stringify(running), STOPS), running)
  for (const bad of [null, '', '{', '[]', '{"screen":"stop","stop":9,"used":0,"since":null}', '{"screen":"stop","stop":1,"used":"soon","since":null}', '{"screen":"live","stop":0,"used":0,"since":null}']) {
    assert.deepEqual(restore(bad, STOPS), FRESH, String(bad))
  }
})

test('only a good last stop counts as complete', () => {
  const last = run(FRESH, ['start', 0], ['go', 1, { stop: 2 }])
  assert.equal(run(last, ['next', 2, { ok: true }]).complete, true)
  assert.equal(run(last, ['end', 2, { ok: true }]).complete, true)
  for (const type of ['next', 'end']) {
    assert.equal(run(last, [type, 2, { ok: false }]).complete, false, `${type} on a stop whose samples are broken`)
    assert.equal(run(last, ['fail', 2], [type, 3, { ok: true }]).complete, false, `${type} on a stop that could not be drawn`)
  }
  assert.equal(run(last, ['back', 2], ['end', 3, { ok: true }]).complete, false, 'End before the last stop')
  // A failure belongs to its own stop, and the answer survives a reload.
  const ended = run(last, ['fail', 2], ['back', 3], ['next', 4], ['next', 5, { ok: true }])
  assert.equal(ended.complete, true)
  assert.equal(restore(JSON.stringify(ended), STOPS).complete, true)
  assert.equal(run(ended, ['start', 9]).complete, false)
})

test('a picked row that is not there becomes the first row', () => {
  assert.deepEqual([tour.rowAt(['a', 'b'], 1), tour.rowAt(['a', 'b'], 999), tour.rowAt(['a', 'b'], -1), tour.rowAt(['a', 'b'], undefined)], [1, 0, 0, 0])
})
