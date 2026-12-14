// Run with: npm test  (node --test, no test framework dependency)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addAssetWork, countWork, hoursSaved, MINUTES_PER_JOB, readAssetHistory, workLine } from './valueWork.js'

const RANGE = ['2026-10-21', '2026-11-19']
const run = (extra = {}) => ({ source: 'address', status: 'built', tenant: 't1', created: '2026-11-10T12:00:00Z', objects: [{}], ...extra })
const workWithAssets = (data, range, audit) => addAssetWork(countWork(data, range), audit, data.tenant, range)

test('counts only the whole UTC days the page names', () => {
  const w = countWork({ tenant: 't1', runs: [
    run({ created: '2026-10-20T23:59:59Z' }),
    run({ created: '2026-10-21T00:00:00Z' }),
    run({ created: '2026-11-19T23:59:59Z' }),
    run({ created: '2026-11-20T00:00:00Z' }),
  ] }, RANGE)
  assert.equal(w.jobs, 2)
})

test('leaves out recorded deletes, failed runs, runs stopped part way, and removed runs', () => {
  const w = countWork({
    tenant: 't1',
    runs: [
      run({ source: 'delete' }), run({ status: 'failed' }), run({ status: 'building' }),
      // Remove also runs on a failed run and overwrites its status, so these
      // cannot prove the job ever finished.
      run({ status: 'removed' }), run({ status: 'remove-failed' }), run({ status: 'removing' }),
      run(),
    ],
  }, RANGE)
  assert.equal(w.jobs, 1)
})

test('counts jobs and objects made, by page', () => {
  const w = countWork({
    tenant: 't1',
    runs: [run({ source: '', objects: [{}, {}, {}] }), run({ source: 'lists', objects: [{}, {}] }), run({ source: 'lists' }), run({ source: 'editor', objects: [] })],
  }, RANGE)
  assert.equal(w.jobs, 4)
  assert.equal(w.objects, 6)
  assert.deepEqual(w.bySource, [['Make a change', 1, 3, 'object', undefined], ['Block or allow websites', 2, 3, 'object', undefined], ['Create or edit an item', 1, 0, 'object', undefined]])
})

test('a runs list that failed to load is null (not checked), never 0', () => {
  assert.equal(countWork(null, RANGE), null)
  assert.equal(countWork(undefined, RANGE), null)
  assert.equal(countWork({ error: 'boom' }, RANGE), null)
  assert.equal(countWork({ runs: [] }, RANGE).jobs, 0, 'a list that loaded empty is a real 0')
})

test('no usable period is not a count', () => {
  for (const range of [undefined, null, ['2026-10-21'], ['nope', 'nope'], ['2026-11-19', '2026-10-21']]) {
    assert.deepEqual(countWork({ tenant: 't1', runs: [run()] }, range), { noPeriod: true })
  }
})

test('runs with no tenant or another tenant earn no credit, and are counted apart', () => {
  const w = countWork({ tenant: 't1', runs: [run({ tenant: '', objects: [{}, {}] }), run({ tenant: undefined }), run({ tenant: 't2' }), run()] }, RANGE)
  assert.equal(w.jobs, 1)
  assert.equal(w.objects, 1)
  assert.deepEqual(w.bySource, [['Reserve an IP', 1, 1, 'item', undefined]])
  assert.equal(w.hours, 0.2)
  assert.equal(w.older, 2)
  assert.equal(w.other, 1)
})

test('time saved is jobs x 10 minutes, in hours', () => {
  assert.equal(MINUTES_PER_JOB, 10)
  assert.equal(hoursSaved(0), 0)
  assert.equal(hoursSaved(6), 1)
  assert.equal(hoursSaved(4), 0.7)
  assert.equal(countWork({ tenant: 't1', runs: [run(), run(), run()] }, RANGE).hours, 0.5)
})

test('a job line names the page once and says what was made', () => {
  const w = countWork({ tenant: 't1', runs: [run({ source: 'address', objects: [{}, {}] }), run({ source: 'dns', objects: [{}] })] }, RANGE)
  assert.deepEqual(w.bySource.map(workLine), [
    // An address with a DNS name records two things: the address and its record.
    'Reserve an IP: 1 job, 2 items created',
    'Add a DNS record: 1 job, 1 DNS name created',
  ])
})

test('asset audit actions count proven assets once per plan and action without creating objects', () => {
  const action = (event, count, plan_id, extra = {}) => ({ event, ts: Date.parse('2026-11-10T12:00:00Z') / 1000, detail: { count, plan_id, tenant: 't1', outcome: 'verified', ...extra } })
  const audit = { entries: [action('asset-manage', 3, 'p1'), action('asset-manage', 3, 'p1'), action('asset-unmanage', 2, 'p2'), action('asset-undo', 1, 'p1', { outcome: 'unverified' }), action('asset-manage', 0, 'p3'), action('asset-manage', 4, 'p4', { tenant: 't2' }), action('write-authorized', 8, 'p5'), action('asset-manage', -1, 'p6')] }
  const w = workWithAssets({ tenant: 't1', runs: [run(), run({ source: 'asset-manage', objects: [{}, {}, {}] })] }, RANGE, audit)
  assert.equal(w.jobs, 4)
  assert.equal(w.objects, 1)
  assert.equal(w.assets, 6)
  assert.deepEqual(w.byAssetAction, [['Devices managed', 1, 3], ['Devices unmanaged', 1, 2], ['Device changes undone', 1, 1]])
})

test('asset audit failures and truncated history do not appear complete', () => {
  for (const audit of [null, { read_error: 'unreadable', entries: [] }, { skipped_lines: 1, entries: [] }, { truncated: true, entries: [] }]) {
    const w = workWithAssets({ tenant: 't1', runs: [] }, RANGE, audit)
    assert.ok(w.assetNote)
  }
})

test('asset history follows older pages and refuses a changed chain', async () => {
  const older = { entries: [{ hash: 'a' }], first_index: 0, next_before: null, truncated: true }
  const newest = { entries: [{ hash: 'b', prev_hash: 'a' }], first_index: 1, next_before: 1, truncated: true }
  const cursors = []
  const all = await readAssetHistory(newest, async (before) => { cursors.push(before); return older })
  assert.deepEqual(cursors, [1])
  assert.equal(all.entries.length, 2)
  assert.equal(all.truncated, false)
  const changed = await readAssetHistory(newest, async () => ({ ...older, entries: [{ hash: 'changed' }] }))
  assert.ok(changed.read_error)
  assert.equal(changed.truncated, true)
})

test('asset audit ignores missing accounts, invalid entries, rejected actions and dates outside the report', () => {
  const event = { event: 'asset-manage', ts: Date.parse('2026-11-10T12:00:00Z') / 1000, detail: { count: 2 } }
  const w = workWithAssets({ runs: [] }, RANGE, { entries: [event] })
  assert.equal(w.assets, 0)
  const ignored = workWithAssets({ tenant: 't1', runs: [] }, RANGE, { entries: [null, { ...event, detail: { tenant: 't1', count: 2, outcome: 'rejected' } }, { ...event, ts: Date.parse('2026-11-20T00:00:00Z') / 1000, detail: { tenant: 't1', count: 2 } }] })
  assert.equal(ignored.jobs, 0)
})
