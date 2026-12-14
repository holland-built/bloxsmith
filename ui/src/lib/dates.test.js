import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

test('the hour repeated when the clocks go back shows as two different times', () => {
  const say = `import { formatSighting } from ${JSON.stringify(new URL('./dates.js', import.meta.url).href)}; console.log([5, 6].map((h) => formatSighting('2026-11-01T0' + h + ':30:00Z')).join('|'))`
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', say], { env: { ...process.env, TZ: 'America/New_York', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }, encoding: 'utf8' }).trim().split('|')
  assert.match(out[0], /1:30.*EDT$/)
  assert.match(out[1], /1:30.*EST$/)
})
