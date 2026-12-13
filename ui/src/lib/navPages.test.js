import assert from 'node:assert/strict'
import test from 'node:test'
import { groupPage, noviceMenu, pagesUnder } from './navPages.js'

const tabs = [['overview', 'Overview'], ['daily', 'Morning review'], ['dns', 'DNS'], ['automate', 'Make a change'], ['changes', 'Changes by item'], ['demo', 'Demo server'], ['value', 'Monthly results']].map(([id, label]) => ({ id, label }))
const groups = [
  { id: 'overview', label: 'Overview', tabIds: ['overview', 'daily'] },
  { id: 'investigate', label: 'Investigate', href: '#investigate', tabIds: ['dns'] },
  { id: 'make-a-change', label: 'Make a change', tabIds: ['automate'] },
  { id: 'history', label: 'History', tabIds: ['changes'] },
  { id: 'demos', label: 'Demos', href: '#demos', tabIds: ['demo'] },
  { id: 'reports', label: 'Reports', href: '#reports', tabIds: ['value'] },
]

test('the Novice menu is five choices in order, without Reports', () => {
  assert.deepEqual(noviceMenu(groups, tabs).map((e) => [e.label, e.href]), [
    ['Overview', '#overview'], ['Investigate', '#investigate'], ['Make a change', '#automate'], ['History', '#changes'], ['Demos', '#demos'],
  ])
})

test('a choice never leads to a page that is switched off', () => {
  // Product off: Overview is gone, so its place says which page it opens.
  const on = [{ ...groups[0], tabIds: ['daily'] }, groups[1]]
  assert.deepEqual(noviceMenu(on, tabs).map((e) => [e.label, e.href]), [['Morning review', '#daily'], ['Investigate', '#investigate']])
  assert.deepEqual(noviceMenu([], tabs), [])
})

test('a choice is marked for every page inside it, and Ask AI belongs to none', () => {
  const on = [{ ...groups[0], tabIds: ['overview', 'daily', 'ai'] }, ...groups.slice(1)]
  const here = (tab) => noviceMenu(on, tabs).filter((e) => e.here(tab)).map((e) => e.id)
  assert.deepEqual([here('daily'), here('dns'), here('investigate'), here('ai'), here('value')], [['overview'], ['investigate'], ['investigate'], [], []])
})

test("a group's name opens one page in both views, and that page is not listed again under it", () => {
  const all = groups.map((g) => g.id === 'history' ? { ...g, tabIds: ['changes', 'made'] } : g)
  const pages = [...tabs, { id: 'made', label: 'Undo a job' }]
  assert.deepEqual(all.map((g) => [g.label, groupPage(g, pages).href, pagesUnder(g, pages).map((p) => p.id)]), [
    ['Overview', '#overview', ['daily']], ['Investigate', '#investigate', ['dns']], ['Make a change', '#automate', []],
    ['History', '#changes', ['made']], ['Demos', '#demos', ['demo']], ['Reports', '#reports', ['value']],
  ])
  for (const e of noviceMenu(all, pages)) assert.equal(e.href, groupPage(all.find((g) => g.id === e.id), pages).href, e.id)
  // Overview itself off: its name opens the first page left, and that page keeps its own row.
  const off = { ...groups[0], tabIds: ['daily'] }
  assert.deepEqual([groupPage(off, tabs).href, pagesUnder(off, tabs).map((p) => p.id)], ['#daily', ['daily']])
})
