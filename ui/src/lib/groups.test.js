import test from 'node:test'
import assert from 'node:assert/strict'
import { getGroups, jobOn, pageOn, setGroups } from './groups.js'

const only = (g) => ({ product: false, health: false, demo: false, [g]: true })
const PAGES = {
  product: ['overview', 'network', 'dns', 'security', 'infra', 'assets', 'incidents', 'audit', 'changes', 'automate', 'lists', 'made', 'ai', 'chart', 'value', 'investigate', 'reports'],
  health: ['daily', 'best-practices', 'health-report', 'visibility', 'drift', 'protected-names', 'investigate', 'reports'],
  demo: ['automate', 'demo', 'protected-demo', 'lab', 'demos'],
}

test('each page is in its group and no other', () => {
  const all = [...new Set(Object.values(PAGES).flat())]
  for (const [group, ids] of Object.entries(PAGES)) {
    assert.deepEqual(all.filter((id) => pageOn(only(group), id)).sort(), [...ids].sort(), group)
  }
  assert.ok(pageOn(only('health'), 'dossier'))
})

test('Build a demo is Demo; Build a site is Product', () => {
  assert.ok(jobOn(only('demo'), 'demo'))
  assert.ok(!jobOn(only('product'), 'demo'))
  assert.ok(jobOn(only('product'), 'branch'))
  assert.ok(!jobOn(only('demo'), 'branch'))
})

test('an answer older than the one on screen is ignored', () => {
  const on = { product: true, health: true, demo: false }
  setGroups({ ...on, rev: 10 })
  setGroups({ ...on, demo: true, rev: 12 }) // what the save said
  setGroups({ ...on, rev: 10 }) // a status poll that started before it
  assert.equal(getGroups().demo, true)
  setGroups({ ...on, rev: 13 })
  assert.equal(getGroups().demo, false)
})
