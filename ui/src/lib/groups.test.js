import test from 'node:test'
import assert from 'node:assert/strict'
import { jobOn, pageOn } from './groups.js'

const only = (g) => ({ product: false, health: false, demo: false, [g]: true })
const PAGES = {
  product: ['overview', 'network', 'dns', 'security', 'infra', 'assets', 'incidents', 'audit', 'changes', 'automate', 'lists', 'made', 'ai', 'chart', 'value'],
  health: ['daily', 'best-practices', 'visibility', 'drift', 'protected-names'],
  demo: ['automate', 'demo', 'protected-demo', 'lab'],
}

test('each page is in its group and no other', () => {
  const all = [...new Set(Object.values(PAGES).flat())]
  for (const [group, ids] of Object.entries(PAGES)) {
    assert.deepEqual(all.filter((id) => pageOn(only(group), id)).sort(), [...ids].sort(), group)
  }
  assert.ok(pageOn(only('health'), 'dossier'))
})

test('Get a demo ready is Demo; branch office is Product', () => {
  assert.ok(jobOn(only('demo'), 'demo'))
  assert.ok(!jobOn(only('product'), 'demo'))
  assert.ok(jobOn(only('product'), 'branch'))
  assert.ok(!jobOn(only('demo'), 'branch'))
})
