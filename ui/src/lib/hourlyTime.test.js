import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

for (const TZ of ['America/New_York', 'UTC']) {
  test(`${TZ}: hourly rows show local time and daily rows keep their day`, () => {
    const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
      import OPTIONS from '../../../tests/chart-options.json' with { type: 'json' }
      import { chartData } from './chartBuilder.js'
      import { dnsTrend } from '../tabs/overview/model.js'
      const hour = chartData(OPTIONS, {count:'dns', split:'none', window:'24h', over:'hour'}, [
        {'DnsActivityV1.timestamp.hour':'2026-12-12T12:00:00.000', 'DnsActivityV1.total_query_count':42}
      ], false)[0]
      const day = chartData(OPTIONS, {count:'dns', split:'none', window:'7d', over:'day'}, [
        {'DnsActivityV1.timestamp.day':'2026-12-05T00:00:00.000', 'DnsActivityV1.total_query_count':42}
      ], false)[0]
      const trend = dnsTrend({data:{rows:[
        {hour:'2026-11-01T00:00:00.000',avg_value:10},
        {hour:'2026-11-01T04:00:00.000',avg_value:20}
      ]}})
      console.log(JSON.stringify({hour:hour.name, value:hour.value, day:day.name, hours:trend.hours}))
    `], { cwd: new URL('.', import.meta.url), env: { ...process.env, TZ }, encoding: 'utf8' }))
    assert.deepEqual(result, { hour: TZ === 'UTC' ? '12:00' : '07:00', value: 42, day: 'Dec 5', hours: 4 })
  })
}

test('hour parsing preserves explicit zones and rejects absent readings', async () => {
  const { parseHour } = await import('./dates.js')
  assert.equal(parseHour('2026-12-12T12:00:00.000').toISOString(), '2026-12-12T12:00:00.000Z')
  assert.equal(parseHour('2026-12-12T07:00:00-05:00').toISOString(), '2026-12-12T12:00:00.000Z')
  assert.equal(parseHour('2026-12-12T12:00:00Z').toISOString(), '2026-12-12T12:00:00.000Z')
  for (const value of [null,undefined,'','bad']) assert.ok(Number.isNaN(parseHour(value).getTime()))
})
