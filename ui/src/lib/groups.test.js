import test from 'node:test'
import assert from 'node:assert/strict'
import { getGroups, lastOn, linkOn, offNames, pageOn, partsFor, setGroups } from './groups.js'
import { JOB_TITLES } from './automateJobs.js'
import { movedPart, pagesIn, partOf, PARTS } from './parts.js'

const IDS = PARTS.map((p) => p.id)
const only = (...on) => Object.fromEntries(IDS.map((id) => [id, on.includes(id)]))
// Every way to tick the three boxes with at least one ticked.
const TICKED = Array.from({ length: 7 }, (_, i) => IDS.filter((_id, bit) => (i + 1) & (1 << bit)))
const PAGES = PARTS.flatMap((p) => [...p.pages.map(([id]) => id), ...Object.keys(p.under)]).filter((id) => id !== 'deleted')

test('a page is on when its own part is on, and for no other part', () => {
  assert.equal(TICKED.length, 7)
  for (const on of TICKED) {
    for (const id of PAGES) {
      const want = on.includes(partOf(id).id)
      assert.equal(pageOn(only(...on), id), want, `${on}: ${id}`)
    }
    assert.ok(pageOn(only(...on), 'dossier'), 'Search result is in no part')
  }
})

test('with any of the 7 ways to tick, each tab shown opens a page that is on', () => {
  for (const on of TICKED) {
    const groups = only(...on)
    const tabs = PARTS.map((part) => ({ part, pages: pagesIn(part, (id) => pageOn(groups, id)) })).filter((t) => t.pages.length)
    assert.deepEqual(tabs.map((t) => t.part.id), on)
    for (const { pages } of tabs) for (const { href } of pages) assert.ok(linkOn(groups, href), `${on}: ${href}`)
  }
})

test('all jobs use Automation', () => {
  for (const job of Object.keys(JOB_TITLES)) {
    const href = '#automate?job=' + job
    assert.ok(linkOn(only('automation'), href), job)
    assert.ok(!linkOn(only('dashboard', 'reports'), href), job)
  }
})

test('a link is hidden by the part it leads into, whatever it carries, and another site never is', () => {
  const off = only('dashboard')
  for (const href of ['#automate?job=ip&space=a', '#editor', '#made?show=deleted', '#audit?q=x', '#protected-names', '#protected-demo']) assert.ok(!linkOn(off, href), href)
  for (const href of ['#dns?zone=a', '#network', '#dossier?q=10.0.0.1', 'https://csp.infoblox.com/#lists', undefined]) assert.ok(linkOn(off, href), String(href))
  assert.ok(linkOn(only('reports'), movedPart('#reports')))
})

test('the last part that is on is named, and a page that is off says which ticks bring it back', () => {
  for (const on of TICKED) assert.equal(lastOn(only(...on)), on.length === 1 ? on[0] : '')
  assert.equal(offNames(partsFor('dns')), 'Dashboard')
  assert.equal(offNames(partsFor('automate')), 'Automation')
})

test('an answer older than the one on screen is ignored', () => {
  const on = only('dashboard', 'automation')
  setGroups({ ...on, rev: 10 })
  setGroups({ ...on, reports: true, rev: 12 }) // what the save said
  setGroups({ ...on, rev: 10 }) // a status poll that started before it
  assert.equal(getGroups().reports, true)
  setGroups({ ...on, rev: 13 })
  assert.equal(getGroups().reports, false)
})
