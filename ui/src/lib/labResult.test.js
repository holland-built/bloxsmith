import test from 'node:test'
import assert from 'node:assert/strict'
import { labDoing, labGoing, labRemoval } from './labResult.js'

const item = (type, name, state, more = {}) => ({ type, name, state, ...more })

test('a lab tear down lists deleted, kept, left and not reached apart', () => {
  const build = { aws: { state: 'removed' }, left: ['Grid network 10.20.0.0/24: it now holds things this build did not make: printer'], items: [
    item('networkcontainer', '10.20.0.0/16', 'made', { kept: true }), item('network', '10.20.0.0/24', 'made'), item('fixedaddress', '10.20.0.50', 'removed', { value: 'db01' }),
    item('zone_auth', 'acme-lab.test', 'made'), item('record:a', 'app01.acme-lab.test', '')] }
  assert.deepEqual(labRemoval(build, 'AWS'), {
    deleted: ['AWS network, subnet and DNS zone', 'Grid reservation 10.20.0.50 (db01)'],
    kept: ['Parent block 10.20.0.0/16'],
    left: build.left,
    untouched: ['Grid DNS zone acme-lab.test'],
  })
})

test('a cloud half that was not removed is never called deleted', () => {
  assert.deepEqual(labRemoval({ aws: { state: 'made' }, left: ['Azure: signed out'] }, 'Azure'), { deleted: [], kept: [], left: ['Azure: signed out'], untouched: [] })
  assert.deepEqual(labRemoval({ aws: { state: 'made' } }, 'AWS').untouched, ['AWS network, subnet and DNS zone'])
  assert.deepEqual(labRemoval(undefined, 'AWS'), { deleted: [], kept: [], left: [], untouched: [] })
})

test('the running lab is named with what is happening to it', () => {
  const b = { running: true, status: 'removing', input: { customer: 'Acme' } }
  assert.equal(labGoing([{ status: 'building' }, b]), b)
  assert.equal(labGoing(undefined), undefined)
  assert.equal(labDoing(b), 'Acme is being torn down')
  assert.equal(labDoing({ ...b, status: 'building' }), 'Acme is being built')
})
