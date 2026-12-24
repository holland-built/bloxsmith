import test from 'node:test'
import assert from 'node:assert/strict'
import { JOB_TITLES } from './automateJobs.js'
import { PAGE_NAMES } from './pageNames.js'
import { CHANGE_JOBS, litPage, movedPart, NEW_JOBS, pagesIn, partOf, PARTS } from './parts.js'

const held = PARTS.flatMap((p) => [...p.pages.map(([id]) => id), ...Object.keys(p.under)])

test('every page is in exactly one part', () => {
  assert.deepEqual(PARTS.map((p) => p.label), ['Dashboard', 'Automation', 'Reports'])
  assert.equal(new Set(held).size, held.length, 'a page is in two parts')
  assert.deepEqual(held.filter((id) => id !== 'deleted').toSorted(), Object.keys(PAGE_NAMES).toSorted())
  assert.equal(partOf('dossier'), undefined)
})

test('a page under another lights a tab that is there', () => {
  for (const part of PARTS) {
    const tabs = part.pages.map(([id]) => id)
    for (const id of tabs) if (id !== 'made') assert.equal(litPage(id), id)
    for (const [id, under] of Object.entries(part.under)) {
      assert.equal(litPage(id), under)
      assert.ok(under === '' || tabs.includes(under), id)
    }
  }
  assert.deepEqual([litPage('made'), litPage('made', { show: 'deleted' }), litPage('made', { other: '1' })], ['made', 'deleted', ''])
})

test('old addresses move with everything they carried', () => {
  for (const hash of ['#demo', '#demo-ready', '#demo-data', '#lab?x=1', '#demos?show=runs', '#automate?job=branch', '#automate?job=demo']) assert.equal(movedPart(hash), '#overview')
  assert.equal(movedPart('#audit'), '#history?view=audit')
  assert.equal(movedPart('#changes?day=yesterday'), '#history?day=yesterday')
  assert.equal(movedPart('#investigate'), '#network')
  assert.equal(movedPart('#reports'), '#best-practices')
  assert.equal(movedPart('#investigate?space=one&q=10.0.0.0%2F8'), '#network?space=one&q=10.0.0.0%2F8')
  assert.equal(movedPart('#reports?back=a?b'), '#best-practices?back=a?b')
  for (const hash of ['', '#', undefined, '#network?space=one', '#constructor', '#toString']) assert.equal(movedPart(hash), '', String(hash))
})

test('a part lists only the pages that are on, with their own addresses', () => {
  const [, automation, reports] = PARTS
  assert.deepEqual(pagesIn(automation, () => true).map((p) => p.href), ['#made', '#history', '#made?show=deleted'])
  assert.deepEqual(pagesIn(automation, (id) => id !== 'made').map((p) => p.id), ['history'])
  assert.ok(!pagesIn(reports, (id) => id !== 'health-report').some((p) => p.id === 'health-report'))
})

test('New holds every job once: what makes something, then what changes one thing', () => {
  const jobs = [...NEW_JOBS, ...CHANGE_JOBS].map(([id]) => id)
  assert.equal(new Set(jobs).size, jobs.length)
  assert.deepEqual(Object.keys(JOB_TITLES).filter((id) => !jobs.includes(id)), [])
})
