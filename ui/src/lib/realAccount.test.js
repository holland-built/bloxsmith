import test from 'node:test'
import assert from 'node:assert/strict'
import { accountStop, accountWords, sure } from './realAccount.js'
import { cleanAnswers } from './wizardState.js'

const known = { read: 'known', id: 'lab/2001', name: 'Demo lab' }

test('a change waits until the account is known and is the previewed one', () => {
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

test('a tick the person made is kept in a draft, and a secret never is', () => {
  assert.deepEqual(cleanAnswers({ dnsOn: true, server: true, joinToken: 'x', account: 'y' }), { dnsOn: true })
})
