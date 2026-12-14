import test from 'node:test'
import assert from 'node:assert/strict'
import { reloadList } from './listChange.js'

const feed = (act) => {
  const ref = { current: { error: null, readAtRef: { current: new Date(1) } } }
  ref.current.refetch = () => setTimeout(() => act(ref), 5)
  return ref
}
test('a reload says whether the list was really read again', async () => {
  assert.equal(await reloadList(feed((r) => { r.current.readAtRef.current = new Date(2) })), true)
  assert.equal(await reloadList(feed((r) => { r.current = { ...r.current, error: new Error('offline') } })), false)
  assert.equal(await reloadList(feed(() => {}), 120), false, 'no answer at all is not a refresh')
})
test('an error from before the reload does not count as its answer', async () => {
  const ref = feed((r) => { r.current.readAtRef.current = new Date(2) })
  ref.current.error = new Error('before')
  assert.equal(await reloadList(ref), true)
})
