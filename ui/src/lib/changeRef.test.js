// The change reference: remembered per tenant for the session, sent as a header
// on writes to this server only, and as ?change_ref= on streams.
import { test, beforeEach, afterEach } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { tokenFetch, withChangeRef } from './authFetch.js'
import { forgetRefs, setRef, setRefTenant, validRef } from './changeRef.js'
import { writeFailureText } from './writeFailure.js'

const saved = {}
let sent
let store

beforeEach(() => {
  for (const k of ['location', 'localStorage', 'sessionStorage', 'fetch']) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k)
  const define = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true })
  define('location', new URL('http://localhost:8090/#x'))
  define('localStorage', { getItem: () => null })
  store = {}
  define('sessionStorage', { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v } })
  sent = []
  define('fetch', async (url, opts = {}) => { sent.push({ url, opts }); return new Response('{}') })
  forgetRefs()
  setRefTenant('t1/-')
})

afterEach(() => {
  for (const [k, d] of Object.entries(saved)) {
    if (d) Object.defineProperty(globalThis, k, d)
    else delete globalThis[k]
  }
  setRefTenant('')
})

test('validRef follows the server rule', () => {
  for (const ok of ['CHG0012345', 'a', 'INC-7_x', ' CHG1 ']) assert.equal(validRef(ok), true, ok)
  for (const bad of ['', '  ', 'CHG 1', 'a;b', 'é', 'a'.repeat(65)]) assert.equal(validRef(bad), false, bad)
})

test('a write to this server carries X-Change-Ref, a read does not', async () => {
  setRef('CHG1')
  await tokenFetch('/api/dns/records', { method: 'POST' })
  await tokenFetch('/api/dns/records', { method: 'DELETE' })
  await tokenFetch('/api/data')
  assert.equal(sent[0].opts.headers['X-Change-Ref'], 'CHG1')
  assert.equal(sent[1].opts.headers['X-Change-Ref'], 'CHG1')
  assert.equal(sent[2].opts.headers, undefined)
})

test('nothing is sent with no reference, an invalid one, or to another origin', async () => {
  await tokenFetch('/api/x', { method: 'POST' })
  setRef('bad ref')
  await tokenFetch('/api/x', { method: 'POST' })
  setRef('CHG1')
  await tokenFetch('https://other.example/api/x', { method: 'POST' })
  for (const s of sent) assert.equal(s.opts.headers?.['X-Change-Ref'], undefined)
})

test('the reference is kept per tenant', async () => {
  setRef('CHG1')
  setRefTenant('t2/-')
  await tokenFetch('/api/x', { method: 'POST' })
  assert.equal(sent[0].opts.headers?.['X-Change-Ref'], undefined)
  setRefTenant('t1/-')
  await tokenFetch('/api/x', { method: 'POST' })
  assert.equal(sent[1].opts.headers['X-Change-Ref'], 'CHG1')
})

test('streams get it in the query, other origins do not', () => {
  setRef('CHG1')
  assert.equal(withChangeRef('/api/provision/stream?dry=0'), '/api/provision/stream?dry=0&change_ref=CHG1')
  assert.equal(withChangeRef('/api/x'), '/api/x?change_ref=CHG1')
  assert.equal(withChangeRef('https://other.example/api/x'), 'https://other.example/api/x')
})

test('two fields share one store: editing one updates what the other reads', async () => {
  const { subscribeRef, getRef } = await import('./changeRef.js')
  const seenA = []
  const seenB = []
  const offA = subscribeRef(() => seenA.push(getRef()))
  const offB = subscribeRef(() => seenB.push(getRef()))
  setRef('CHG1')
  setRef('CHG2')
  offA()
  setRef('CHG3')
  offB()
  assert.deepEqual(seenA, ['CHG1', 'CHG2'])
  assert.deepEqual(seenB, ['CHG1', 'CHG2', 'CHG3'])
  // The value the next write sends is the value both boxes just showed.
  await tokenFetch('/api/x', { method: 'POST' })
  assert.equal(sent[0].opts.headers['X-Change-Ref'], getRef())
})

test('with storage unavailable the typed value is still kept and sent', async () => {
  const { getRef } = await import('./changeRef.js')
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } },
    configurable: true, writable: true,
  })
  setRefTenant('t-nostore/-')
  setRef('CHG42')
  assert.equal(getRef(), 'CHG42')
  await tokenFetch('/api/x', { method: 'POST' })
  assert.equal(sent[0].opts.headers['X-Change-Ref'], 'CHG42')
})

test('a 428 shows the server sentence', () => {
  const said = 'needs a change reference. Nothing was changed.'
  assert.equal(writeFailureText(428, { error: said }, 'do it'), said)
})

test('ticket prompts cover Undo all and previews that the server gates before Apply', () => {
  const read = file => readFileSync(new URL(`../${file}.jsx`, import.meta.url), 'utf8')
  const undo = read('components/UndoAll')
  assert.ok(undo.includes('useRefGate()') && undo.includes('gate.box'), 'missing ticket field')
  const buttons = undo.match(/<[Bb]utton\b[^\n]*onClick=\{(?:start|\(\) => run\()[^\n]*/g)
  assert.equal(buttons.length, 3)
  for (const button of buttons) assert.match(button, /disabled=\{[^}]*gate\.blocked/)

  const demo = read('tabs/DemoServer')
  assert.ok(demo.includes('previewGate: refGate'))
  assert.ok(/disabled=\{[^}]*refGate\.blocked[^}]*tearDownOff/.test(demo))
  assert.ok(read('tabs/Editor').includes("previewGate: type === 'tags'"))
  const wizard = read('components/Wizard')
  assert.ok(wizard.includes('previewGate?.box') && wizard.includes('previewGate?.blocked'))
})
