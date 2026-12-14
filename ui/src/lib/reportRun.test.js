import test from 'node:test'
import assert from 'node:assert/strict'
import { forgetRun, startRun } from './reportRun.js'
import { isAccount } from './writeTarget.js'

const yes = async () => true

test('a report already reading is never started twice', async () => {
  let reads = 0; let done
  const read = () => { reads += 1; return new Promise((r) => { done = r }) }
  const first = startRun('twice', read, { check: yes })
  startRun('twice', read, { check: yes })
  assert.equal(reads, 1)
  done({})
  await first
  const again = startRun('twice', read, { check: yes })
  assert.equal(reads, 2)
  done({})
  await again
})

test('forgetting a run stops its read and drops a late answer', async () => {
  let signal; let done; let checked = 0
  const run = startRun('gone', (s) => { signal = s; return new Promise((r) => { done = r }) }, { account: 'a/-', check: async () => { checked += 1; return true } })
  forgetRun('gone')
  assert.equal(signal.aborted, true)
  done({ old: true })
  await run
  assert.equal(checked, 1)
})

test('the account event names the first part of the write target', () => {
  assert.equal(isAccount('a/-', 'a'), true)
  assert.equal(isAccount('a/b', 'b'), false)
  assert.equal(isAccount('', ''), false)
})
