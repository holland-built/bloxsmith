import test from 'node:test'
import assert from 'node:assert/strict'
import { accountStop, accountWords, serverCost, serverSize, sure } from './realAccount.js'
import { siteLines } from './writeLines.js'
import { cleanAnswers } from './wizardState.js'
import { deletedBefore, teardownItems } from './teardownLog.js'
import { FRESH_RUN, holdStream, leaveStream, streamStore } from './streamStore.js'

const known = { read: 'known', id: 'lab/2001', name: 'Demo lab' }

test('a demo change waits until the account is known and is the previewed one', () => {
  assert.equal(accountStop(known), '')
  assert.equal(accountStop(known, 'lab/2001'), '')
  assert.match(accountStop(known, 'other/-'), /changed after this preview/)
  assert.match(accountStop(known, ''), /changed after this preview/)
  assert.match(accountStop({ read: 'known', name: 'This account' }), /cannot tell which account/)
  assert.match(accountStop({ read: 'failed' }), /cannot tell which account/)
  assert.match(accountStop({ read: 'checking' }), /Checking/)
  assert.match(accountStop(undefined), /Checking/)
  assert.equal(sure({ read: 'known' }).read, 'failed')
  assert.equal(sure(known), known)
})

test('connection and account are named apart', () => {
  assert.deepEqual(accountWords(known), { connection: 'Demo lab', account: '2001' })
  assert.deepEqual(accountWords({ ...known, id: 'lab/-' }), { connection: 'Demo lab', account: 'The one its key belongs to' })
})

test('the review names the demo server, its size, its time and that its cost is not known', () => {
  assert.equal(serverSize({ ram: 4096, cores: 3, disk: '64G' }), '4 GB memory, 3 cores, 64 GB disk')
  assert.equal(serverSize({ ram: 4096 }), '')
  assert.match(serverCost({}), /Size: not known\./)
  const line = siteLines({ server: true, res: { server: { ready: true, ram: 8192, cores: 4, disk: '128G' } } }).lines.find((l) => l.key === 'server')
  assert.match(line.sub, /8 GB memory, 4 cores, 128 GB disk/)
  assert.match(line.sub, /about 15 minutes/)
  assert.match(line.sub, /does not know what that costs/)
  // Without the tick there is no server line at all.
  assert.equal(siteLines({ server: false, res: { server: { ready: true } } }).lines.length, 0)
})

test('a tick the person made is kept in a draft, and a secret never is', () => {
  assert.deepEqual(cleanAnswers({ addServer: true, server: true, joinToken: 'x', account: 'y' }), { addServer: true })
})

test('a change on its way is found again after leaving the page; a preview or an ended run is not', () => {
  const key = '/api/example'
  const closed = []
  const store = streamStore(key)
  store.es = { close: () => closed.push(1) }
  holdStream(key, store)
  store.set({ ...FRESH_RUN, status: 'busy', live: true })
  leaveStream(key, store)
  assert.equal(streamStore(key), store)
  assert.deepEqual(closed, [])
  // It ends while the page is closed, and the next visit shows the result once.
  store.set({ status: 'applied', result: { done: true } })
  assert.equal(streamStore(key).get().status, 'applied')
  leaveStream(key, store)
  assert.equal(streamStore(key).get().status, 'idle')
  const preview = streamStore(key)
  holdStream(key, preview)
  preview.set({ status: 'busy', live: false })
  leaveStream(key, preview)
  assert.notEqual(streamStore(key), preview)
})

test('a removal names every item it would delete and what it keeps', () => {
  const log = [{ step: 'Decommissioning site: lab' }, { step: '[amer/lab.yaml] [DRY-RUN] Deleting network: 10.1.0.0/24  name=users  id=ipam/subnet/1' },
    { step: '[amer/lab.yaml] [DRY-RUN] Keeping reverse DNS zone: 1.10.in-addr.arpa  other networks use it' }, { step: '[DRY-RUN] Deleting DHCP range 10.1.0.9-10.1.0.20  id=r' },
    { step: 'Deleting block: 10.0.0.0/8  status=reserved  id=b' }, { done: true }]
  assert.deepEqual(teardownItems(log), [
    { template: 'amer/lab.yaml', kept: false, says: 'Network 10.1.0.0/24' },
    { template: 'amer/lab.yaml', kept: true, says: 'Reverse DNS zone 1.10.in-addr.arpa: other networks use it' },
    { template: '', kept: false, says: 'DHCP range 10.1.0.9-10.1.0.20' },
    { template: '', kept: false, says: 'Address block 10.0.0.0/8' },
  ])
  assert.deepEqual(deletedBefore({ deleted: { dns_zone_deleted: true, subnets_deleted: [{ address: '10.1.0.0/24' }], hosts_deleted: null } }), ['Its DNS zone', 'Network 10.1.0.0/24'])
  assert.deepEqual(deletedBefore({}), [])
})
