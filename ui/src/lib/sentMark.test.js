// A change that was sent is remembered until a clear answer (lib/sentMark.js),
// so no reload, other job, other tab or other form can send it a second time.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import * as wizardState from './wizardState.js'
import { builtParts } from './buildResult.js'
import { isUnclear, WRITE_UNKNOWN, writeFailureText } from './writeFailure.js'

const ACCOUNT = 'acme/-', DOUBT = 'The last try may have worked. Check before you make it again.'
const url = (file) => new URL(file, import.meta.url)
/** One browser: storage every tab shares, and each tab's own window. */
function browser({ full = false } = {}) {
  const data = new Map(), tabs = []
  const tab = () => {
    const heard = new Map()
    const window = {
      addEventListener: (k, fn) => heard.set(k, [...(heard.get(k) || []), fn]),
      removeEventListener: (k, fn) => heard.set(k, (heard.get(k) || []).filter((f) => f !== fn)),
      dispatchEvent: (e) => (heard.get(e.type) || []).forEach((fn) => fn(e)),
    }
    const localStorage = { getItem: (k) => data.get(k) ?? null, setItem(k, v) {
      if (full) throw new Error('QuotaExceededError')
      data.set(k, String(v))
      for (const t of tabs) if (t.window !== window) t.window.dispatchEvent({ type: 'storage', key: k })
    } }
    const t = { window, localStorage }
    tabs.push(t)
    return t
  }
  return { tab, draft: (job) => wizardState.readDraft({ getItem: (k) => data.get(k) ?? null }, `job-${job}`, ACCOUNT),
    save: (job, v) => wizardState.saveDraft({ setItem: (k, x) => data.set(k, x) }, `job-${job}`, ACCOUNT, v) }
}
function hook(files, name, tab, supplied, args) {
  let at = 0, dirty = false, now
  const slots = [], effects = []
  const cell = (first) => { const i = at++; if (!(i in slots)) slots[i] = first(); return i }
  const context = { ...wizardState, ...tab, useHold() {}, useOnPartOff() {}, Event: class { constructor(type) { this.type = type } },
    useState(first) { const i = cell(() => (typeof first === 'function' ? first() : first)); return [slots[i], (next) => { const v = typeof next === 'function' ? next(slots[i]) : next; if (!Object.is(v, slots[i])) { slots[i] = v; dirty = true } }] },
    useRef: (first) => slots[cell(() => ({ current: first }))], useCallback: (fn) => fn,
    useEffect(fn, deps) { const i = cell(() => ({})); if (!slots[i].deps || deps.some((d, j) => !Object.is(d, slots[i].deps[j]))) { const was = slots[i]; slots[i] = { deps }; effects.push(() => { was.off?.(); slots[i].off = fn() }) } },
    ...supplied }
  const source = files.filter((f) => existsSync(url(f))).map((f) => readFileSync(url(f), 'utf8').replace(/^import .*\n/gm, '').replace(/export (?:default )?/g, '')).join('\n')
  const { code, errors } = transformSync('x.jsx', source.replace("import('./deskFailure.js')", 'deskFailureFile()'), {})
  assert.deepEqual(errors, [])
  const run = vm.runInNewContext(`${code}\n${name}`, context)
  return {
    get flow() { for (let i = 0; i < 20; i++) { dirty = false; at = 0; now = run(...args); effects.splice(0).forEach((fn) => fn()); if (!dirty) return now } return assert.fail('did not settle') },
    leave() { slots.forEach((s) => s?.off?.()) },
  }
}
const settle = () => new Promise((done) => setTimeout(done, 5))
const FLOWS = {
  network: (tab, answer, sent) => hook(['./sentMark.js', './deskFlow.js'], 'useDeskFlow', tab, { deskFailureFile: () => import('./deskFailure.js'),
    authFetch: (_u, o) => { const b = JSON.parse(o.body); sent.push(b); return b.dry ? Promise.resolve({ ok: true, status: 200, data: { ok: true, account: ACCOUNT } }) : answer() } }, ['network', () => {}, ACCOUNT]),
  ip: (tab, answer, sent) => hook(['./sentMark.js', './writeFlow.js'], 'useWriteFlow', tab, { isUnclear, WRITE_UNKNOWN, writeFailureText, failureText: () => 'failed',
    tokenFetch: async (_u, o) => {
      const b = JSON.parse(o.body)
      sent.push(b)
      const r = b.dry ? { ok: true, status: 200, data: { ok: true, account: ACCOUNT, addresses: [] } } : await answer()
      if (r.status === 0) throw new Error('cut')
      return { ...r, json: async () => r.data }
    } }, ['/api/selfservice/allocate', 'ip', ACCOUNT]),
}
const preview = async (at) => { at.flow.runPreview({ name: 'lab' }, 'x'); await settle() }
const press = async (at) => { const f = at.flow; (f.runBuild || f.runApply)({ name: 'lab' }, () => 'Done.'); await settle() }
const live = (sent) => sent.filter((b) => !b.dry).length
const YES = { ok: true, status: 200, data: { ok: true, run: { objects: [] } } }, CUT = { ok: false, status: 0, data: null }, NO = { ok: false, status: 409, data: { ok: false, error: 'It was refused.' } }

for (const [job, open] of Object.entries(FLOWS)) {
  test(`1: ${job}: after a reload during the send, nothing can be sent until Start another`, async () => {
    const b = browser(), sent = []
    const first = open(b.tab(), () => new Promise(() => {}), sent)
    await preview(first); await press(first)
    const again = open(b.tab(), async () => YES, sent)
    assert.deepEqual([again.flow.stuck, again.flow.doubt], [true, DOUBT])
    await preview(again); await press(again)
    assert.equal(sent.length, 2, 'no preview and no change')
    again.flow.forget()
    assert.equal(again.flow.stuck, false)
    await preview(again); await press(again)
    assert.equal(live(sent), 2)
  })
  test(`1: ${job}: a second tab that is already reviewed cannot send it too`, async () => {
    const b = browser(), sent = []
    const one = open(b.tab(), () => new Promise(() => {}), sent), two = open(b.tab(), async () => YES, sent)
    await preview(one); await preview(two)
    await press(one)
    assert.equal(two.flow.stuck, true)
    await press(two)
    assert.equal(live(sent), 1)
  })
  test(`1: ${job}: the mark is read again at the press, when no news of it came`, async () => {
    const b = browser(), sent = []
    const quiet = b.tab()
    quiet.window.dispatchEvent = () => {}
    const two = open(quiet, async () => YES, sent)
    await preview(two)
    const one = open(b.tab(), () => new Promise(() => {}), sent)
    await preview(one); await press(one); await press(two)
    assert.equal(live(sent), 1)
    assert.equal(two.flow.stuck, true)
  })
  test(`1: ${job}: an unclear answer keeps the mark, a clear one takes it away`, async () => {
    for (const [answer, stuck] of [[CUT, true], [NO, false], [YES, false]]) {
      const b = browser(), sent = []
      const one = open(b.tab(), async () => answer, sent)
      await preview(one); await press(one)
      assert.equal(one.flow.stuck, stuck)
      assert.equal(open(b.tab(), async () => YES, sent).flow.stuck, stuck)
    }
  })
  test(`1: ${job}: one that is made after its form was left leaves no answers to send again`, async () => {
    const b = browser(), sent = [], tab = b.tab()
    b.save(job, { name: 'lab' })
    let answer
    const one = open(tab, () => new Promise((done) => { answer = done }), sent)
    await preview(one); await press(one)
    one.leave()
    const back = open(tab, async () => YES, sent)
    assert.equal(back.flow.stuck, true, 'the same tab, back before the answer')
    answer(YES); await settle()
    assert.deepEqual(b.draft(job), { completed: true })
    await preview(back); await press(back)
    assert.equal(live(sent), 1, 'its old answers stay unsent')
    assert.equal(open(tab, async () => YES, sent).flow.stuck, false)
  })
  test(`1: ${job}: with no room to save the mark it is still sent, with the warning`, async () => {
    const sent = []
    const one = open(browser({ full: true }).tab(), async () => CUT, sent)
    await preview(one); await press(one)
    assert.equal(live(sent), 1)
    assert.deepEqual([one.flow.stuck, one.flow.doubt], [false, DOUBT])
    await preview(one)
    assert.deepEqual([one.flow.status, one.flow.doubt], ['previewed', DOUBT])
  })
}
test('1: while a change is in doubt every step offers only Start another', () => {
  for (const status of ['idle', 'previewed']) for (const isWrite of [true, false]) {
    assert.equal(wizardState.wizardAction({ step: isWrite ? 4 : 3, total: 5, isWrite, flow: { status, stuck: true } }), 'stuck')
  }
  assert.equal(wizardState.wizardAction({ step: 4, total: 5, isWrite: true, flow: { status: 'busy', stuck: true } }), 'busy')
})
test('2: one that was made but not recorded cannot be previewed or built again in the same form', async () => {
  const sent = [], error = 'The change was made (x) but Bloxsmith could not save its record'
  const one = FLOWS.network(browser().tab(), async () => ({ ok: false, status: 500, data: { ok: false, error, result: { ok: true } } }), sent)
  await preview(one); await press(one)
  assert.equal(one.flow.unsaved, error)
  one.flow.reset() // an answer was changed
  await preview(one); await press(one)
  assert.equal(sent.length, 2)
  assert.equal(one.flow.unsaved, error)
})
test('3: only real addresses are compared with the preview', () => {
  const at = (address) => ({ would_create: { address } })
  const run = { objects: [{ label: 'x' }] }
  const result = { subnet: { address: '10.0.50.0/24' } }
  for (const address of ['(unavailable)/24', '', undefined]) assert.deepEqual(builtParts({ run, previewed: at(address), result }).notes, [])
  assert.equal(builtParts({ run, previewed: at('10.0.51.0/24'), result }).notes.length, 1)
  assert.equal(builtParts({ run, previewed: at('2001:db8::/64'), result: { subnet: { address: '2001:db8:1::/64' } } }).notes.length, 1)
  assert.deepEqual(builtParts({ run, previewed: { would_create: { address: '(unavailable)', cidr: 28 } }, result: { subnet: { address: '10.0.60.0', cidr: 28 } } }).notes, [])
})

// ---- a change in one row of a list: its name, and what ends the doubt ----
const listMark = (tab) => hook(['./sentMark.js'], 'useSentMark', tab, {}, ['records', ACCOUNT, true])
test('2, 3: the name and list stay with the mark; only a read of the list after a clear wait ends it', () => {
  const b = browser(), one = listMark(b.tab())
  one.flow.begin('Change DNS record intranet A in corp.example', 'z-in')
  const other = listMark(b.tab())
  assert.equal(other.flow.saved().sentWhat, 'Change DNS record intranet A in corp.example')
  assert.equal(other.flow.saved().sentList, 'z-in')
  assert.equal(other.flow.settle(other.flow.saved()), false, 'still on its way in the first tab')
  assert.equal(other.flow.stuck, true)
  one.flow.keep()
  const before = other.flow.saved()
  assert.equal(other.flow.settle({ ...before, sent: 5 }), false, 'another change than the one read for')
  assert.equal(other.flow.settle(before), true)
  assert.deepEqual([one.flow.stuck, other.flow.stuck], [false, false])
})
test('3: a mark from before it had a name still blocks, and a read ends it', () => {
  const b = browser(), tab = b.tab()
  wizardState.saveDraft(tab.localStorage, 'sent-records', ACCOUNT, { sent: 1.5 })
  const at = listMark(tab)
  assert.equal(at.flow.stuck, true)
  assert.equal(at.flow.settle(at.flow.saved()), true)
  assert.equal(at.flow.stuck, false)
})
