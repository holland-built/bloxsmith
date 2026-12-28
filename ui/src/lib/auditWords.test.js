// Run with: npm test  (node --test, no test framework dependency)
import assert from 'node:assert/strict'
import test from 'node:test'
import { actionWord, plainRequest, resourceWord } from './auditWords.js'

test('Portal actions read as past-tense words', () => {
  assert.equal(actionWord('UPDATE'), 'Changed')
  assert.equal(actionWord('DELETE'), 'Deleted')
  assert.equal(actionWord('create'), 'Created')
  // A verb this map has not met is still shown, in sentence case, not hidden.
  assert.equal(actionWord('LOGIN'), 'Login')
  assert.equal(actionWord(''), '')
})

test('Portal object names read as everyday names', () => {
  assert.equal(resourceWord('dnsrecord'), 'DNS record')
  assert.equal(resourceWord('auth_zone'), 'DNS zone')
  assert.equal(resourceWord('roamingdevice'), 'Roaming device')
  assert.equal(resourceWord('addressservice'), 'IP address')
  assert.equal(resourceWord('subnetservice'), 'Network')
  // Unknown names lose their underscores and are still shown.
  assert.equal(resourceWord('forward_zone'), 'Forward zone')
  // Anything that is not an API name is shown exactly as it came.
  assert.equal(resourceWord('zone/corp.example.com'), 'zone/corp.example.com')
  assert.equal(resourceWord(''), '')
})

test('a refused request reads as a sentence about what was tried and why it stopped', () => {
  assert.equal(
    plainRequest({ method: 'PATCH', path: '/api/edit/dnsrecord', reason: 'tenant-read-only', tenant: 'baseline/-' }),
    'Tried to change a DNS record; changes are turned off',
  )
  assert.equal(
    plainRequest({ method: 'DELETE', path: '/api/edit/subnet/abc', reason: 'tenant-unknown' }),
    "Tried to delete a network; couldn't tell which account it would change",
  )
})

test('an allowed request reads as what it did', () => {
  assert.equal(plainRequest({ method: 'POST', path: '/api/provision/subnet' }), 'Create a network')
})

// Codex review (a): the verb comes from what each server route does
// (go/internal/server/edit.go, writelock.go), not from the method alone.
test('POST to the editor creates, PATCH changes, DELETE deletes', () => {
  assert.equal(plainRequest({ method: 'POST', path: '/api/edit/subnet' }), 'Create a network')
  assert.equal(plainRequest({ method: 'POST', path: '/api/edit/dns_zone' }), 'Create a DNS zone')
  assert.equal(plainRequest({ method: 'PATCH', path: '/api/edit/subnet/s-1' }), 'Change a network')
  assert.equal(plainRequest({ method: 'DELETE', path: '/api/edit/host/h-1' }), 'Delete a host')
})

test('teardown removes', () => {
  assert.equal(plainRequest({ method: 'GET', path: '/api/teardown/site/stream' }), 'Remove a site')
  assert.equal(plainRequest({ method: 'POST', path: '/api/teardown/block' }), 'Remove an address block')
})

test('the other write routes read as what they do', () => {
  assert.equal(plainRequest({ method: 'POST', path: '/api/selfservice/allocate' }), 'Reserve an IP address')
  assert.equal(plainRequest({ method: 'DELETE', path: '/api/ipam/addresses/a-1' }), 'Give back an IP address')
  assert.equal(plainRequest({ method: 'POST', path: '/api/block-domain' }), 'Block a domain')
  assert.equal(plainRequest({ method: 'DELETE', path: '/api/dns/records/r-1' }), 'Delete a DNS record')
})

test('a route this map cannot place shows the request as it was', () => {
  assert.equal(
    plainRequest({ method: 'POST', path: '/api/desk/run', reason: 'tenant-read-only' }),
    'Tried POST /api/desk/run; changes are turned off',
  )
})

// Codex review (b): facts the sentence does not cover stay on screen.
test('an unknown object keeps its real name', () => {
  assert.equal(plainRequest({ method: 'POST', path: '/api/edit/widget_pool' }), 'Create something · Object: widget_pool')
})

test('a refusal for lack of a role says which role it needed', () => {
  assert.equal(plainRequest({ required: 'admin', path: '/api/update/apply' }), 'Update the app · Needs the Admin role')
  assert.equal(plainRequest({ required: 'operator', path: '/api/edit/subnet' }), 'Edit a network · Needs the Operator role')
})

test('a detail with no request is left to the caller', () => {
  assert.equal(plainRequest({ from: 'v1' }), null)
  assert.equal(plainRequest(null), null)
})

test('a refusal with no method recorded says edit, and the network stream names a subnet', () => {
  // A role refusal records no method, so the action is not known: "edit", not a guess.
  assert.equal(plainRequest({ path: '/api/dns/records' }).startsWith('Edit a DNS record'), true)
  // /api/provision/stream is the network job, not an object called "stream".
  const s = plainRequest({ method: 'GET', path: '/api/provision/stream' })
  assert.equal(s.startsWith('Create a network'), true, s)
  assert.equal(/stream/i.test(s), false, s)
})

// GUI audit round 2, R2-C4: results and account kinds in plain words.
// Round 3, R3-C5: a refusal is a failure, said with the one word Changes and
// Audit both use. The record's own text stays in the cell's title.
test('resultWord says Worked or Failed', async () => {
  const { resultWord } = await import('./auditWords.js')
  assert.equal(resultWord('success'), 'Worked')
  assert.equal(resultWord('SUCCESS'), 'Worked')
  assert.equal(resultWord('failed: denied'), 'Failed')
  assert.equal(resultWord('failed: timeout'), 'Failed')
  assert.equal(resultWord(''), '')
  assert.equal(resultWord('pending'), 'Pending')
})

test('whoKindWord names the kind of account', async () => {
  const { whoKindWord } = await import('./auditWords.js')
  assert.equal(whoKindWord('service'), 'automated account')
  assert.equal(whoKindWord('person'), 'person')
  assert.equal(whoKindWord('device'), 'device')
  assert.equal(whoKindWord('user'), 'person')
  assert.equal(whoKindWord('other'), 'not known')
  assert.equal(whoKindWord(''), '')
})

test('automatic jobs are named by their role, and their account ids never show', async () => {
  const { whoName, changeWords, isBareId } = await import('./auditWords.js')
  const svc = { who_kind: 'service', user: 'provider_id.abc123', who_role: 'ib-x-cloud-discovery-admin' }
  assert.equal(whoName(svc), 'Cloud discovery (automatic)')
  assert.equal(whoName({ ...svc, who_role: 'something-new' }), 'Automatic job')
  // A program's name gives it away even when the server says person.
  assert.equal(whoName({ who_kind: 'person', user: 'provider_id.xyz' }), 'Automatic job')
  assert.equal(whoName({ who_kind: 'person', user: 'pat@example.com' }), 'pat@example.com')
  // A person whose sign-in only looks like a program's is still a person.
  for (const user of ['test.engineer@example.com', 'service.desk@example.com', 'federation.admin@example.com'])
    assert.equal(whoName({ who_kind: 'person', user }), user)
  assert.equal(isBareId('2f34e1ed-e8cb-4d1a-9c3e-0123456789ab'), true)
  assert.equal(isBareId('corp.example.'), false)
  assert.equal(changeWords({ action: 'BATCH', resource: 'subnetservice' }), 'Changed networks (batch)')
  assert.equal(changeWords({ action: 'BATCH', resource: 'addressservice' }), 'Changed IP addresses (batch)')
  assert.equal(changeWords({ action: 'UPDATE', resource: 'addressblockservice' }), 'Changed Address block')
  assert.equal(changeWords({ action: 'UPDATE', resource: 'option_code' }), 'Changed DHCP option')
  assert.equal(changeWords({ action: 'GETTAGSV2', resource: 'taggingservicev2' }), 'Read Tag')
  assert.equal(resourceWord('ipamhostservice'), 'Ipamhost')
})

// UX round 1, item 1: viewing a zone's records was logged as
// "Change allowed / Edit a DNS record". Rows already in the log say they were reads.
test('a read on a write path says nothing changed', async () => {
  const { isLoggedRead } = await import('./auditWords.js')
  assert.equal(plainRequest({ method: 'GET', path: '/api/dns/records' }), 'Looked at DNS records (nothing changed)')
  assert.equal(plainRequest({ method: 'GET', path: '/api/edit/subnet/find' }), 'Looked at networks (nothing changed)')
  assert.equal(isLoggedRead({ event: 'write-authorized', detail: { method: 'GET', path: '/api/dns/records' } }), true)
  assert.equal(isLoggedRead({ event: 'write-authorized', detail: { method: 'POST', path: '/api/dns/records' } }), false)
  // The old network job ran on GET and did change things.
  assert.equal(isLoggedRead({ event: 'write-authorized', detail: { method: 'GET', path: '/api/provision/stream' } }), false)
})

// Codex review: an old read row was only relabelled in the table. It is its
// own kind for the summary, the latest entry and the event filter too.
test('old read rows are their own kind everywhere the log is counted', async () => {
  const { asLoggedReads, LOGGED_READ } = await import('./auditWords.js')
  const { eventWord } = await import('./plainWords.js')
  const read = { event: 'write-authorized', detail: { method: 'GET', path: '/api/dns/records' } }
  const change = { event: 'write-authorized', detail: { method: 'POST', path: '/api/dns/records' } }
  const out = asLoggedReads([read, change])
  assert.deepEqual(out.map((e) => e.event), [LOGGED_READ, 'write-authorized'])
  assert.equal(out[1], change)
  assert.equal(eventWord(LOGGED_READ), 'Looked, no change')
  assert.equal(asLoggedReads(null), null)
})

test('a change names its item, or says the name was not recorded', async () => {
  const { itemName } = await import('./auditWords.js')
  assert.equal(itemName({ resource_name: 'app.example.', resource_id: 'dns/record/1' }), 'app.example.')
  // The Portal's description stands in when it gave no name.
  assert.equal(itemName({ resource_name: '', resource_desc: '10.0.0.5', resource_id: 'ipam/fixed_address/2f34e1ed-e8cb-4a1b-9c2d-0123456789ab' }), '10.0.0.5')
  // A bare id is no name, wherever it sits.
  assert.equal(itemName({ resource_name: '2f34e1ed-e8cb-4a1b-9c2d-0123456789ab', resource_id: 'ipam/fixed_address/2f34e1ed-e8cb-4a1b-9c2d-0123456789ab' }), '')
  assert.equal(itemName({}), '')
})

// UX round 3, item 1: the Portal's own clean-up job is recorded under the user
// name "Auto deleted". It is automatic, never a person.
test('"Auto deleted" is an automatic job, named as recorded', async () => {
  const { whoName, isAutomatic } = await import('./auditWords.js')
  const row = { user: 'Auto deleted', who_kind: 'user', action: 'DELETE' }
  assert.equal(isAutomatic(row), true)
  assert.equal(whoName(row), 'Auto delete (automatic)')
  assert.equal(isAutomatic({ user: 'pat@example.com', who_kind: 'person' }), false)
})

// Review round: only the clean-up itself, a delete by exactly "Auto deleted"
// (case and spacing aside), as dashboard/norm.go portalJob decides.
test('only a delete by exactly "Auto deleted" is the clean-up job', async () => {
  const { whoName, isAutomatic } = await import('./auditWords.js')
  assert.equal(isAutomatic({ user: '  auto   DELETED ', who_kind: 'user', action: 'DELETEROAMINGDEVICE' }), true)
  for (const row of [
    { user: 'auto-deleted2', who_kind: 'user', action: 'DELETE' },
    { user: 'autodeleted', who_kind: 'user', action: 'DELETE' },
    { user: 'Auto deleted', who_kind: 'user', action: 'UPDATE' },
  ]) {
    assert.equal(isAutomatic(row), false, JSON.stringify(row))
    assert.equal(whoName(row), row.user)
  }
})

// UX round 3, item 5: a change with no name still says which item it was.
test('an unnamed item falls back to its ID', async () => {
  const { itemId } = await import('./auditWords.js')
  assert.equal(itemId({ resource_id: 'ipam/fixed_address/2f34e1ed-e8cb-4a1b-9c2d-0123456789ab' }), '2f34e1ed-e8cb-4a1b-9c2d-0123456789ab')
  assert.equal(itemId({ resource_id: '2f34e1ed-e8cb-4a1b-9c2d-0123456789ab' }), '2f34e1ed-e8cb-4a1b-9c2d-0123456789ab')
  assert.equal(itemId({ resource_id: '' }), '')
  assert.equal(itemId({}), '')
})

// UX round 4, item 6: roaming-device changes came with no resource ID. The ID
// at the end of the address the change was sent to stands in for it.
test('an unnamed item without a resource ID takes the ID from the address it was sent to', async () => {
  const { itemId } = await import('./auditWords.js')
  const id = '2f34e1ed-e8cb-4a1b-9c2d-0123456789ab'
  assert.equal(itemId({ resource_id: '', resource_path: `/api/atcep/v1/roaming_devices/${id}` }), id)
  assert.equal(itemId({ resource_path: '/api/atcep/v1/roaming_devices' }), '')
  assert.equal(itemId({ resource_id: 'ipam/host/abc', resource_path: `/api/x/${id}` }), 'abc')
})

test('History lookup keys keep types separate and never use an audit entry ID', async () => {
  const { auditObjectId, nameBatches } = await import('./auditWords.js')
  const id = '00000000-0000-4000-8000-000000000001'
  assert.equal(auditObjectId({ resource: 'auth_zone', resource_id: id }), 'dns/auth_zone/' + id)
  assert.equal(auditObjectId({ resource: 'subnetservice', resource_id: id }), 'ipam/subnet/' + id)
  assert.equal(auditObjectId({ resource: 'roamingdevice', resource_id: id }), '')
  assert.equal(auditObjectId({ resource: 'auth_zone', id }), '')
  assert.equal(auditObjectId({ resource: 'auth_zone', resource_id: 'other' }), '')
  const keys = Array.from({ length: 51 }, (_, i) => 'auth_zone:' + id.slice(0, -2) + String(i).padStart(2, '0'))
  const batches = nameBatches([...keys, keys[0], 'range:' + id])
  assert.deepEqual(batches.map(b => [b.type, b.ids.length]), [['auth_zone', 50], ['auth_zone', 1], ['range', 1]])
  assert.deepEqual(batches[2].ids, [id])
})

test('switching into the account and reading the appliance list are not changes', async () => {
  const { isAccountCheck } = await import('./auditWords.js')
  assert.equal(isAccountCheck({ action: 'IMPERSONATE', resource: 'sessions' }), true)
  assert.equal(isAccountCheck({ action: 'READAPPLIANCEINVENTORY', resource: 'dnsfirewallapi' }), true)
  assert.equal(isAccountCheck({ action: 'IMPERSONATE', resource: 'user' }), false)
  assert.equal(isAccountCheck({ action: 'DELETE', resource: 'sessions' }), false)
})
