import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hostBuckets, subnetBands } from './inventoryCharts.js'

test('host buckets preserve every status and count in the mockup order', () => {
  const hosts = ['offline', 'down', 'warning', 'active', 'ok', 'unknown', 'pending', 'moved'].map(status => ({status}))
  assert.deepEqual(hostBuckets(hosts), [
    {name:'Not online',value:2,state:'crit'}, {name:'Review',value:1,state:'warn'},
    {name:'Active',value:2,state:'ok'}, {name:'Waiting to be set up',value:1,state:'other'}, {name:'Unknown',value:1,state:'unknown'}, {name:'Other',value:1,state:'other'},
  ])
})
test('subnet bands keep exact thresholds and never count missing readings as healthy', () => {
  const got = subnetBands([0,69,70,89,90,100,null,undefined,'', '80'].map(util => ({util})))
  assert.deepEqual(got, { counts:[
    {name:'Under 70% full',value:2,state:'ok'}, {name:'70 to 89% full',value:3,state:'warn'},
    {name:'90% full or more',value:2,state:'crit'},
  ], measured:7, unmeasured:3 })
})
test('Overview and the home pages use the same counting functions', () => {
  const read = name => readFileSync(new URL(`../tabs/${name}.jsx`, import.meta.url), 'utf8')
  assert.match(read('Overview'), /hostBuckets\(hosts\)/)
  assert.match(read('Infra'), /hostBuckets\(hosts\)/)
  assert.match(read('Overview'), /subnetBands\(subnets\)/)
  assert.match(read('Network'), /subnetBands\(subnets\)/)
})
