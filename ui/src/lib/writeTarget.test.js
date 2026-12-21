import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import vm from 'node:vm'

// The production file with a made-up window, clock and server, and just enough
// of React to run its hooks. Playwright checks the same on the pages.
const SOURCE = readFileSync(new URL('./writeTarget.js', import.meta.url), 'utf8').replace(/^import .*\n/gm, '').replace(/^export /gm, '')
const A = { known: true, tenant: 'a/-', label: 'Account A', writable: true }

function tab(groups = { dashboard: true, automation: true, reports: true, demos: true }) {
  let now = 0, nextId = 0
  const timers = new Map()
  const later = (fn, ms, every) => { timers.set(++nextId, { fn, at: now + ms, every }); return nextId }
  const stop = (id) => { timers.delete(id) }
  const settle = () => new Promise((r) => setImmediate(r))
  const reads = []
  const window = new EventTarget(), document = Object.assign(new EventTarget(), { hidden: false })
  const ask = (url, { signal } = {}) => new Promise((resolve, reject) => {
    const r = { at: now, answer: (data, ok = true) => { resolve({ ok, status: ok ? 200 : 500, data: ok ? data : null, json: async () => data }); return settle() } }
    r.fail = () => r.answer(null, false)
    signal?.addEventListener('abort', () => reject(new Error('aborted')))
    reads.push(r)
  })
  const named = [], reloaded = []
  let ref = 'a/-', cursor = 0, slots = [], effects = []
  const react = {
    useState(init) { const s = slots, i = cursor++; if (!(i in s)) s[i] = typeof init === 'function' ? init() : init; return [s[i], (v) => { s[i] = typeof v === 'function' ? v(s[i]) : v }] },
    useRef(init) { return slots[cursor++] ||= { current: init } },
    useCallback: (fn) => { const i = cursor++; return slots[i] ||= fn },
    useMemo: (fn) => fn(),
    useEffect(fn, deps) { const i = cursor++, was = slots[i]; if (!was || !deps || deps.some((d, n) => !Object.is(d, was[n]))) { slots[i] = deps || []; effects.push(fn) } },
    useSyncExternalStore(sub, get) { const i = cursor++; if (!slots[i]) { slots[i] = true; effects.push(() => sub(() => {})) } return get() },
  }
  const hooks = vm.runInNewContext(`${SOURCE}\n;({ useReadOnly, useChangeRef, useWriteTarget })`, {
    ...react, window, document, Event, Promise, Set, Map, JSON, Error, AbortController,
    AbortSignal: { timeout: (ms) => { const c = new AbortController(); later(() => c.abort(), ms); return c.signal } },
    setTimeout: later, clearTimeout: stop, setInterval: (fn, ms) => later(fn, ms, ms), clearInterval: stop,
    fetch: ask, authFetch: (...a) => ask(...a).catch(() => ({ ok: false, data: null })),
    noteTenant() {}, noteAccount: (id) => named.push(id), reloadFeed: (url) => reloaded.push(url), validRef: (v) => !!v, getRef: () => 'CHG1', setRef() {}, subscribeRef: () => () => {},
    setRefTenant: (id) => { ref = id }, useGroups: () => groups,
  })
  return {
    reads, named, reloaded, get ref() { return ref },
    mount(name) {
      const mine = []
      const look = (...args) => { slots = mine; cursor = 0; effects = []; const v = hooks[name](...args); effects.forEach((f) => f()); return v }
      look()
      return look
    },
    say: (type, more) => { window.dispatchEvent(Object.assign(new Event(type), more)); return settle() },
    back: () => { document.dispatchEvent(new Event('visibilitychange')); return settle() },
    async pass(ms) {
      for (const end = now + ms; ;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((x, y) => x[1].at - y[1].at)[0]
        if (!due) { now = end; break }
        now = due[1].at
        if (due[1].every) due[1].at += due[1].every
        else timers.delete(due[0])
        due[1].fn()
        await settle()
      }
      await settle()
    },
    last: () => reads.at(-1),
  }
}
// Every read on its way, old or new, gets this answer.
const answerAll = async (t, data) => { for (const r of t.reads) await r.answer(data) }

test('change buttons are off until the permission is known, with a short reason', async () => {
  const t = tab(), ro = t.mount('useReadOnly')
  assert.equal(ro().blocked, true)
  assert.equal(ro().readOnly, false)
  assert.match(ro().off, /^Checking/)
  await answerAll(t, A)
  assert.equal(ro().blocked, false)
  assert.equal(ro().off, '')
})

test('a part that is switched off keeps its change buttons off on every page, and says so first', async () => {
  const groups = { dashboard: true, automation: false, reports: true, demos: true }
  const t = tab(groups), ro = t.mount('useReadOnly')
  assert.deepEqual([ro().off, ro().blocked, ro().partOff], ['Automation is switched off', true, true])
  await answerAll(t, A)
  // The account allows changes. The part still does not.
  assert.deepEqual([ro().off, ro().blocked, ro().writable, ro().readOnly], ['Automation is switched off', true, false, false])
  assert.deepEqual([ro('demos').off, ro('demos').blocked], ['', false])
  Object.assign(groups, { automation: true, demos: false })
  assert.deepEqual([ro().off, ro().blocked, ro().writable], ['', false, true])
  assert.equal(ro('demos').off, 'Demos is switched off')
})

test('allowed, then the read fails: off at once, not called read-only, and back by itself', async () => {
  const t = tab(), ro = t.mount('useReadOnly')
  await answerAll(t, A)
  await t.say('bx:write-target')
  await t.last().fail()
  assert.equal(ro().blocked, true)
  assert.equal(ro().readOnly, false)
  assert.match(ro().off, /^Could not check/)
  const before = t.reads.length
  await t.pass(30000)
  assert.ok(t.reads.length > before, 'asked again without a press')
  await t.last().answer(A)
  assert.equal(ro().blocked, false)
})

test('look only, then the server cannot tell: still off, but the words change', async () => {
  const t = tab(), ro = t.mount('useReadOnly')
  await answerAll(t, { ...A, writable: false })
  assert.deepEqual([ro().blocked, ro().readOnly], [true, true])
  await t.say('bx:write-target')
  await t.last().answer({ known: false, reason: 'locked' })
  assert.deepEqual([ro().blocked, ro().readOnly, ro().read], [true, false, 'failed'])
})

test('the account changed: off until the new one is read', async () => {
  const t = tab(), ro = t.mount('useReadOnly')
  await answerAll(t, A)
  await t.say('bx:tenant-changed', { tenant: 'b' })
  assert.deepEqual([ro().blocked, ro().readOnly, ro().read], [true, false, 'checking'])
  await t.last().answer({ ...A, tenant: 'b/-', label: 'Account B' })
  assert.deepEqual([ro().blocked, ro().name], [false, 'Account B'])
})

test('another account inside the same saved one starts the pages afresh; another saved one asks which is in use', async () => {
  const t = tab()
  t.mount('useReadOnly')
  await answerAll(t, A)
  await t.back(); await t.last().answer(A)
  assert.deepEqual([t.named, t.reloaded], [['a/-'], []])
  await t.back(); await t.last().answer({ ...A, tenant: 'a/two' })
  assert.deepEqual([t.named, t.reloaded], [['a/-', 'a/two'], []])
  await t.back(); await t.last().answer({ ...A, tenant: 'b/-' })
  assert.deepEqual([t.named, t.reloaded], [['a/-', 'a/two', 'b/-'], ['/api/vault/status']])
})

for (const name of ['useReadOnly', 'useChangeRef', 'useWriteTarget']) {
  test(`${name}: a read that is never answered is given up after 8 seconds, and a newer one adds no time`, async () => {
    const t = tab(), hook = t.mount(name), ro = t.mount('useReadOnly')
    await answerAll(t, A)
    assert.equal(ro().blocked, false)
    await t.say('bx:write-target')
    await t.pass(5000)
    await t.back()
    await t.pass(2900)
    assert.equal(ro().blocked, false)
    await t.pass(200)
    assert.equal(ro().blocked, true, '8.1 seconds after the first read')
    if (name === 'useWriteTarget') assert.deepEqual([hook().checking, hook().error, hook().data], [false, true, null])
    // Late, but the newest one: it still counts.
    await t.last().answer(A)
    assert.equal(ro().blocked, false)
  })
}

test('the header: a held first read is called failed at 8 seconds, through a return to the page at 5', async () => {
  const t = tab(), w = t.mount('useWriteTarget')
  await t.pass(5000)
  await t.back()
  await t.pass(2900)
  assert.equal(w().checking, true)
  await t.pass(200)
  assert.deepEqual([w().checking, w().error], [false, true])
})

test('only the newest answer counts, and it counts for every part of the page', async () => {
  const t = tab(), w = t.mount('useWriteTarget'), ro = t.mount('useReadOnly')
  const first = t.reads.slice()
  await t.say('bx:write-target')
  await t.last().answer({ ...A, writable: false })
  for (const r of first) await r.answer(A)
  assert.equal(ro().blocked, true)
  assert.equal(w().data.writable, false)
})

test('a failed read keeps the change reference that was typed, and the box for it', async () => {
  const t = tab(), cr = t.mount('useChangeRef')
  await answerAll(t, { ...A, require_ref: true })
  cr(); cr()
  assert.deepEqual([cr().on, t.ref], [true, 'a/-'])
  await t.say('bx:write-target')
  await t.last().fail()
  cr()
  assert.deepEqual([cr().on, t.ref], [true, 'a/-'])
  // Another account: nothing typed for the old one is shown or sent.
  await t.say('bx:tenant-changed', { tenant: 'b' })
  cr()
  assert.deepEqual([cr().on, t.ref], [false, ''])
})

test('no change button goes by "read-only", which is false when the permission is not known', () => {
  const at = new URL('../', import.meta.url)
  const wrong = readdirSync(at, { recursive: true }).filter((f) => f.endsWith('.jsx')).flatMap((f) =>
    readFileSync(new URL(f, at), 'utf8').split('\n').filter((line) => /(?:[dD]isabled(?:=\{|:)|\bro(?:=\{|:)|\breadOnly:(?! lookOnly))[^}<]*\.readOnly\b|\|\| readOnly \|\|/.test(line)
      // Wizard.jsx is handed "blocked" under this name, and the website review notes what an earlier read said.
      && !/applyDisabled=\{!!\(flow\.readOnly|was\.current = /.test(line)).map((line) => `${f}: ${line.trim()}`))
  assert.deepEqual(wrong, [])
})
