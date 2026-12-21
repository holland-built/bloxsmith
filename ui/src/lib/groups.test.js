import test from 'node:test'
import assert from 'node:assert/strict'
import { getGroups, jobOn, lastOn, linkOn, offNames, pageOn, partsFor, setGroups } from './groups.js'
import { CHANGE_JOBS, jobHref, movedPart, NEW_JOBS, pagesIn, partOf, PARTS } from './parts.js'

const IDS = PARTS.map((p) => p.id)
const only = (...on) => Object.fromEntries(IDS.map((id) => [id, on.includes(id)]))
// Every way to tick the four boxes with at least one ticked.
const TICKED = Array.from({ length: 15 }, (_, i) => IDS.filter((_id, bit) => (i + 1) & (1 << bit)))
const PAGES = PARTS.flatMap((p) => [...p.pages.map(([id]) => id), ...Object.keys(p.under)]).filter((id) => id !== 'deleted')

test('a page is on when its own part is on, and for no other part', () => {
  assert.equal(TICKED.length, 15)
  for (const on of TICKED) {
    for (const id of PAGES) {
      // Make a change also holds Build a demo.
      const want = on.includes(partOf(id).id) || (id === 'automate' && on.includes('demos'))
      assert.equal(pageOn(only(...on), id), want, `${on}: ${id}`)
    }
    assert.ok(pageOn(only(...on), 'dossier'), 'Search result is in no part')
  }
})

test('with any of the 15 ways to tick, each tab shown opens a page that is on', () => {
  for (const on of TICKED) {
    const groups = only(...on)
    const tabs = PARTS.map((part) => ({ part, pages: pagesIn(part, (id) => pageOn(groups, id)) })).filter((t) => t.pages.length)
    assert.deepEqual(tabs.map((t) => t.part.id), on)
    for (const { pages } of tabs) for (const { href } of pages) assert.ok(linkOn(groups, href), `${on}: ${href}`)
  }
})

test('Build a demo is Demos; every other job is Automation', () => {
  assert.ok(jobOn(only('demos'), 'demo') && !jobOn(only('automation'), 'demo'))
  for (const job of [...NEW_JOBS, ...CHANGE_JOBS]) {
    assert.ok(linkOn(only('automation'), jobHref(job)), job[0])
    assert.ok(!linkOn(only('dashboard', 'reports', 'demos'), jobHref(job)), job[0])
  }
})

test('a link is hidden by the part it leads into, whatever it carries, and another site never is', () => {
  const off = only('dashboard')
  for (const href of ['#automate?job=ip&space=a', '#automate?job=demo', '#lists', '#made?show=deleted', '#audit?q=x', '#protected-names', '#demo']) assert.ok(!linkOn(off, href), href)
  for (const href of ['#dns?zone=a', '#network', '#dossier?q=10.0.0.1', 'https://csp.infoblox.com/#lists', undefined]) assert.ok(linkOn(off, href), String(href))
  assert.ok(linkOn(only('demos'), '#automate?job=demo') && !linkOn(only('demos'), '#automate?job=dns'))
  assert.ok(linkOn(only('reports'), movedPart('#reports')))
})

test('the last part that is on is named, and a page that is off says which ticks bring it back', () => {
  for (const on of TICKED) assert.equal(lastOn(only(...on)), on.length === 1 ? on[0] : '')
  assert.equal(offNames(partsFor('dns')), 'Dashboard')
  assert.equal(offNames(partsFor('automate')), 'Automation or Demos')
})

test('an answer older than the one on screen is ignored', () => {
  const on = only('dashboard', 'automation')
  setGroups({ ...on, rev: 10 })
  setGroups({ ...on, demos: true, rev: 12 }) // what the save said
  setGroups({ ...on, rev: 10 }) // a status poll that started before it
  assert.equal(getGroups().demos, true)
  setGroups({ ...on, rev: 13 })
  assert.equal(getGroups().demos, false)
})
