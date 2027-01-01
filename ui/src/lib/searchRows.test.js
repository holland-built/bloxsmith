// Run with: npm test  (node --test)
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { JOB_TITLES } from './automateJobs.js'
import { PAGE_NAMES, PAGE_WORDS } from './pageNames.js'
import { searchHits, searchRows, searchTabs } from './searchRows.js'

// The app's own pages, as App.jsx hands them to the search.
const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8')
const tabs = [...app.match(/const TABS = \[([\s\S]*?)\n\]/)[1].matchAll(/\{ id: '([^']+)'[^\n]*/g)]
  .map(([line, id]) => ({ id, label: PAGE_NAMES[id], words: PAGE_WORDS[id], href: line.match(/href: '([^']+)'/)?.[1] }))
// The views of History that App.jsx adds beside the pages.
const more = [{ id: 'history?view=audit', label: 'Audit log' }, { id: 'made?show=deleted', label: 'Deleted' }]
// What each row opens.
const opens = (q) => searchRows(tabs, more, q).map((r) => r.href || `#${r.id}`)
const FORM = /^#?automate\?job=/

test('the app still has its address and editor links, and search lists none of them', () => {
  assert.deepEqual(tabs.filter((t) => FORM.test(t.href ?? '')).map((t) => t.id), ['selfservice', 'editor'])
  assert.deepEqual(searchTabs(tabs).filter((t) => t.href), [])
  assert.deepEqual(searchRows(tabs, more, '').map((r) => r.id), searchTabs(tabs).map((t) => t.id))
})

test('the jobs moved to Proxblox have no search results', () => {
  for (const q of ['Create a network', 'make a new network', 'build a network', 'provision', 'Compare a site',
    'compare to template', 'drift', 'Block websites', 'Block or allow websites', 'site lists', 'block domain']) {
    assert.deepEqual(opens(q), [], q)
  }
})

test('an address job, by any name it has had, finds Addresses', () => {
  for (const q of [
    'Reserve an IP', 'get an address', 'get an ip address', 'self-service', 'allocate',
    'Return an IP', 'give back an address', 'release an address']) {
    assert.deepEqual(opens(q), ['#network'], q)
  }
})

test('a DNS record job finds DNS', () => {
  for (const q of ['add a dns record', 'add a dns name', 'change a dns record', 'edit dns record']) assert.deepEqual(opens(q), ['#dns'], q)
})

test('the item form has no page of its own to find: an item is edited from its own page', () => {
  for (const q of ['editor', 'Editor', 'edit one item', 'edit anything else', 'Create or edit an item']) assert.deepEqual(opens(q), [], q)
})

test('no name of a job, and no word a job had, opens a form', () => {
  const said = [...Object.values(JOB_TITLES), ...Object.values(PAGE_WORDS).flatMap((w) => w.split('\n')), 'provision', 'editor', 'selfservice',
    'Give me an address in Dublin', 'I need 2 IPs', 'Reserve an IP for a printer']
  for (const q of said) {
    for (const hit of searchHits(tabs, more, q).hits) assert.doesNotMatch(hit.hash || hit.href || hit.id, FORM, q)
  }
})

test('a view of History is found by its name', () => {
  assert.deepEqual(opens('audit log'), ['#history?view=audit'])
  assert.deepEqual(opens('deleted'), ['#made?show=deleted'])
})

const first = (q, on) => { const h = searchHits(tabs, more, q, on).hits[0]; return h && (h.hash || h.href?.slice(1) || h.id) }

test('a page name comes before a question, old words included', () => {
  assert.equal(first('Self-service'), 'network')
  assert.equal(first('dns'), 'dns')
  assert.equal(first('Which hosts are offline?'), 'ai?q=Which%20hosts%20are%20offline%3F')
  assert.equal(first('10.80.0.5'), 'dossier?q=10.80.0.5')
})

test('asking for an address opens Addresses once, and its page name is not listed twice', () => {
  assert.deepEqual(searchHits(tabs, more, 'give me an address in Dublin').hits.map((h) => [h.hash, h.note]), [['network', 'Open Addresses']])
  // The page is listed by name, so the row after it is the question, not Addresses again.
  assert.deepEqual(searchHits(tabs, more, 'Reserve an IP').hits.map((h) => h.hash || h.id), ['network', 'ai?q=Reserve%20an%20IP'])
})

test('nothing leads to a page that is switched off', () => {
  for (const q of ['Which hosts are offline?', 'chart of DNS', 'give me an address', '10.80.0.5', 'printer-02']) {
    assert.deepEqual(searchHits([], [], q, () => false), { hits: [], says: 'No match' }, q)
  }
  // Only what is off goes: the AI can still take a chart question.
  assert.equal(first('chart of DNS', (hash) => !hash.startsWith('chart')), 'ai?q=chart%20of%20DNS')
  assert.deepEqual(searchHits([], [], '10.0.0.0/33'), { hits: [], says: 'Not a valid network' })
})

test('account items open their scoped pages and respect the search switch', () => {
  const data = {
    hosts: [{ name: 'lab-edge', ip: '192.0.2.1', id: 'infra/host/h' }],
    zones: [{ fqdn: 'lab.example.', view: 'Internal' }],
    subnets: [{ addr: '192.0.2.0', cidr: 24, name: 'office', id: 'ipam/subnet/s' }],
    leases: [{ addr: '192.0.2.12', host: 'laptop' }],
  }
  const top = (q) => searchHits([], [], q, undefined, data).hits[0].hash
  assert.equal(top('LAB-EDGE'), 'dossier?kind=server&q=lab-edge&id=infra%2Fhost%2Fh')
  assert.equal(top('lab.example'), 'dossier?kind=zone&q=lab.example.&view=Internal')
  assert.equal(top('office'), 'dossier?kind=network&q=192.0.2.0%2F24&id=ipam%2Fsubnet%2Fs')
  assert.equal(top('laptop'), 'dossier?kind=address&q=192.0.2.12')
  assert.equal(searchHits([], [], 'lab', () => false, data).hits.length, 0)
})

test('only open IQ actions match a title, name or affected IP, even without inventory', () => {
  const action = { id: 'a-1', title: 'Check resolver', name: 'edge.example', affected: '192.0.2.4', status: 'active' }
  const actions = [
    { ...action, id: 'closed', status_category: 'closed' },
    { ...action, id: 'unknown', status: '' },
    { ...action, id: null }, action,
  ]
  for (const q of ['CHECK resolv', 'EDGE.example', '192.0.2.4']) {
    const { hits } = searchHits(tabs, more, q, undefined, null, actions)
    assert.deepEqual(hits.filter(h => h.note?.startsWith('IQ action')).map(h => h.hash), ['incidents?action=a-1'])
    assert.equal(hits[0].label, action.title)
    assert.ok(hits.every(h => !FORM.test(h.hash || h.href || h.id)))
  }
  assert.equal(searchHits([], [], 'edge', () => false, null, actions).hits.length, 0)
  assert.equal(searchHits([], [], '', undefined, null, actions).hits.length, 0)
  const nested = { ...action, affected: [{ name: 'ns.example', ip: '192.0.2.5' }] }
  for (const q of ['ns.example', '192.0.2.5']) assert.equal(searchHits([], [], q, undefined, null, [nested]).hits[0].hash, 'incidents?action=a-1')
  const many = Array.from({ length: 15 }, (_, i) => ({ ...action, id: i, affected: '192.0.2.40' }))
  assert.equal(searchHits([], [], action.affected, undefined, null, [...many, action]).hits[0].hash, 'incidents?action=a-1')
})

test('a short DNS record name is found by its name, ahead of asking the AI', async () => {
  const { recordQuery } = await import('./searchRows.js')
  assert.equal(recordQuery('fileshare'), 'fileshare')
  assert.equal(recordQuery(' FileShare.corp '), 'FileShare.corp')
  for (const q of ['why is dns slow', '10.0.0.1', '10.0.0.0/24', 'a', '']) assert.equal(recordQuery(q), '', q)
  const records = [{ id: 'dns/record/r1', absolute_name_spec: 'fileshare.corp.example.', type: 'A' }]
  const { hits } = searchHits([], [], 'fileshare', undefined, {}, [], records)
  assert.equal(hits[0].label, 'fileshare.corp.example.')
  assert.equal(hits[0].note, 'DNS record · A')
  assert.equal(hits[0].hash, 'dossier?kind=record&q=fileshare.corp.example.&id=dns%2Frecord%2Fr1')
  assert.equal(hits.at(-1).note, 'Ask the AI')
  // Switched off with the search page, like every account item.
  assert.equal(searchHits([], [], 'fileshare', (h) => !h.startsWith('dossier'), {}, [], records).hits.some((h) => h.hash?.startsWith('dossier')), false)
})

test('former pages and their shortcuts find Overview once', () => {
  for (const q of ['Incidents', 'issues', 'Morning review', 'daily report', 'morning check']) {
    assert.deepEqual(opens(q), ['#overview'], q)
  }
})

test('search sections keep the top hit and keyboard order within kinds', async () => {
  const { searchSections } = await import('./searchRows.js')
  const rows = [{id:'item-1',note:'Server · a'},{id:'infra'},{id:'item-2',note:'Server · b'}]
  const groups = searchSections(rows)
  assert.deepEqual(groups.map(g=>[g.label,g.start,g.rows.length]), [['Servers',0,2],['Pages',2,1]])
  assert.deepEqual(groups.flatMap(g=>g.rows),[rows[0],rows[2],rows[1]])
})

test('10,000 server matches cannot crowd a DNS zone out of search', async () => {
  const { searchSections } = await import('./searchRows.js')
  const hosts = Array.from({length:10000}, (_,i) => ({name:'sample-' + i}))
  const {hits} = searchHits([], [], 'sample', null, {hosts, zones:[{fqdn:'sample.example'}]})
  const groups = searchSections(hits, {})
  assert.equal(groups[0].total,10000)
  assert.equal(groups[0].rows.length,13)
  assert.equal(groups[1].rows[0].label,'sample.example')
  assert.equal(searchSections(hits, {Servers:25})[0].rows.length,26)
})
