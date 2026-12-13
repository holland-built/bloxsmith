// Run with: npm test  (node --test)
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { JOB_TITLES } from './automateJobs.js'
import { JOB_WORDS, PAGE_NAMES, PAGE_WORDS } from './pageNames.js'
import { searchRows } from './searchRows.js'

// The app's own pages and jobs, as App.jsx hands them to the search.
const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8')
const tabs = [...app.match(/const TABS = \[([\s\S]*?)\n\]/)[1].matchAll(/\{ id: '([^']+)'[^\n]*/g)]
  .map(([line, id]) => ({ id, label: PAGE_NAMES[id], words: PAGE_WORDS[id], href: line.match(/href: '([^']+)'/)?.[1] }))
const jobs = Object.entries(JOB_TITLES).map(([id, label]) => ({ id: `automate?job=${id}`, label, words: JOB_WORDS[id] || '' }))
// What each row opens: a job's own address, or the page's, which may be an old one.
const opens = (q) => searchRows(tabs, jobs, q).map((r) => [r.label, r.href || `#${r.id}`, r.note])

const GUIDED = ['Create a network', '#automate?job=network', undefined]
const FULL = ['Create a network', '#automate?job=network&more=1', 'More options']

test('the old and new network names open the guided form first', () => {
  assert.deepEqual(opens('make a new network'), [GUIDED])
  assert.deepEqual(opens('Create a network'), [GUIDED, FULL])
})

test('the full form keeps its own row, and says it is the one with more options', () => {
  assert.deepEqual(opens('build a network or site')[0], FULL)
  const rows = opens('provision')
  assert.deepEqual(rows[0], FULL)
  for (const job of ['network', 'branch', 'demo']) assert.ok(rows.some(([, to]) => to === `#automate?job=${job}`), job)
})

test('a job that opens the same address as its page is one row', () => {
  for (const [q, to] of [['reserve an ip', 'ip'], ['get an ip address', 'ip'], ['editor', 'edit'], ['get a demo ready', 'demo']]) {
    const rows = opens(q).filter(([, href]) => href === `#automate?job=${to}`)
    assert.equal(rows.length, 1, q)
  }
})

test('every job is found by its own name at its own guided address', () => {
  for (const [id, label] of Object.entries(JOB_TITLES)) {
    assert.equal(opens(label).find(([name]) => name === label)?.[1], `#automate?job=${id}`, label)
  }
})

test('an empty search lists every page once', () => {
  assert.deepEqual(searchRows(tabs, jobs, '').map((r) => r.id), tabs.map((t) => t.id))
})
