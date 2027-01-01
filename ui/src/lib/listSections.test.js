import test from 'node:test'
import assert from 'node:assert/strict'
import { changeOrder } from './changes.js'
import { auditSection, deviceSection, deviceTotal, inventoryScope, inventoryTypes, sections, serverSection } from './listSections.js'

test('10,000 servers appear once, problems first, including long outages', () => {
  const rows = Array.from({length:10000}, (_, id) => ({id, raw:{status:'active', reasons:[]}}))
  rows[9999].raw.reasons.push('Memory 85%')
  rows[0].raw = {status:'offline', offline_since: '2020-01-01T00:00:00Z'}
  const groups = sections(rows, serverSection)
  assert.deepEqual(groups.map(g => g.rows.length), [1,1,9998])
  assert.deepEqual(groups.slice(0,2).map(g => [g.order, g.rows[0].id]), [[0,0],[0,9999]])
  assert.equal(new Set(groups.flatMap(g => g.rows)).size,10000)
})

test('unknown unmanaged devices count only once', () => {
  const groups = sections([{type:'Laptop',managed:true},{managed:false},{type:'Phone',managed:false}], deviceSection)
  assert.deepEqual(groups.map(g=>g.label), ['Type unknown','Unmanaged','Laptop'])
})

test('a failure after 10,000 successes is first, even in search', () => {
  const rows = Array.from({length:10000}, () => ({result:'success'}))
  rows.push({result:'failed'})
  const ordered = changeOrder(rows)
  assert.equal(ordered[0],rows.at(-1))
  assert.deepEqual(ordered.slice(1),rows.slice(0,-1))
})

test('denials and failures outrank dated log entries', () => {
  assert.deepEqual(sections([{event:'read'}, {event:'rbac_denied'}, {event:'update-error'}, {event:'update',_outcome:'failed'}], auditSection).map(g=>[g.label,g.rows.length]), [['Refused',1],['Failed',2],['Time unknown',1]])
})

test('10,000 rows with missing or inconsistent metadata never become an account total', () => {
  assert.equal(inventoryScope(10000, 15432), '10,000 loaded of 15,432')
  assert.equal(inventoryScope(10000, 10000), '')
  assert.equal(inventoryScope(10000, 5000), '10,000 loaded · Total unknown')
  assert.equal(inventoryScope(5000, null), '5,000 loaded · Total unknown')
  assert.equal(inventoryScope(0, null), 'Total unknown')
})

test('only complete type counts can replace a 10,000-device list', () => {
  const types = [{label:'Laptop',count:9999},{label:'Unclassified',count:1}]
  assert.equal(inventoryTypes(types,10000)[0].label,'Unclassified')
  assert.equal(inventoryTypes(types,10001),null)
  assert.equal(inventoryTypes([{label:'Laptop',count:null}],0),null)
  assert.equal(deviceSection({type:'Unclassified',managed:true})[0],0)
})

test('group by version leaves current outages in front', () => {
  const rows = [{raw:{status:'active', reasons:[],version:'2'}},{raw:{status:'offline',reasons:[],version:'1'}}]
  assert.deepEqual(sections(rows,r=>serverSection(r,'version')).map(g=>g.label),['Offline','2'])
})

test('a short or failed device read cannot assert a zero total', () => {
  assert.equal(deviceTotal({availability:'error',total:0}), null)
  assert.equal(deviceTotal({availability:'partial',total:0}), null)
  assert.equal(deviceTotal({truncated:true,total:5000}), null)
  assert.equal(deviceTotal({total:10000}), 10000)
})
