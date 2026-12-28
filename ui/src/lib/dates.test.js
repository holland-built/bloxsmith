import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

test('the hour repeated when the clocks go back shows as two different times', () => {
  const say = `import { formatSighting } from ${JSON.stringify(new URL('./dates.js', import.meta.url).href)}; console.log([5, 6].map((h) => formatSighting('2026-11-01T0' + h + ':30:00Z')).join('|'))`
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', say], { env: { ...process.env, TZ: 'America/New_York', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }, encoding: 'utf8' }).trim().split('|')
  assert.match(out[0], /1:30.*EDT$/)
  assert.match(out[1], /1:30.*EST$/)
})

test('the header says just now under a minute, then minutes, then hours', async () => {
  const { updatedWords } = await import('./dates.js')
  const now = 10_000_000
  assert.equal(updatedWords(now - 20_000, now), 'Updated just now')
  assert.equal(updatedWords(now + 5_000, now), 'Updated just now')
  assert.equal(updatedWords(now - 4 * 60_000, now), 'Updated 4 min ago')
  assert.equal(updatedWords(now - 125 * 60_000, now), 'Updated 2 h ago')
})

test('how long is said one way everywhere', async () => {
  const { howLong } = await import('./dates.js')
  assert.deepEqual([20, 60, 42 * 60, 3600, 6 * 3600 + 50, 86400, 3 * 86400 + 5, 96 * 86400].map(howLong),
    ['under 1 min', '1 min', '42 min', '1 hour', '6 hours', '1 day', '3 days', '96 days'])
  assert.equal(howLong(-30), 'under 1 min')
  assert.deepEqual([null, undefined, NaN].map(howLong), ['', '', ''])
})

test('a problem says where its time comes from, and nothing without one', async () => {
  const { problemTime, problemTimeLine, startWords, pastSeconds } = await import('./dates.js')
  const now = new Date(2026, 11, 28, 6, 4).getTime()
  const at = (...when) => new Date(...when).getTime() / 1000
  const say = (row) => problemTimeLine(row, now)
  assert.equal(say({ since: at(2026, 8, 23, 14, 14), longest: 'longest' }), '95 days, longest, since Sep 23')
  assert.equal(say({ seen: at(2026, 11, 18, 5, 0), longest: 'longest known' }), '10 days, longest known, first seen Dec 18')
  assert.equal(say({ since: at(2026, 11, 28, 0, 4) }), '6 hours, since 12:04 AM')
  // Counted events are not one long problem: a time, and no duration.
  assert.deepEqual(problemTime({ oldest: at(2026, 11, 28, 5, 7) }, now), { long: '', small: 'oldest 5:07 AM' })
  assert.equal(say({ oldest: at(2026, 11, 28, 5, 7), cut: true }), 'oldest 5:07 AM or earlier')
  assert.equal(say({ offline: true }), 'Not known, Infoblox gave no time')
  assert.equal(say({ since: at(2026, 11, 27, 16, 10) }), '13 hours, since Dec 27, 4:10 PM')
  assert.equal(say({ seen: at(2026, 11, 18, 5, 0) }), '10 days, first seen Dec 18')
  // Infoblox's own start wins over the day Bloxsmith noticed.
  assert.equal(say({ since: at(2025, 11, 1), seen: at(2026, 11, 18) }), '392 days, since Dec 1, 2025')
  assert.equal(say({ until: at(2027, 0, 2, 7, 0) }), '5 days, expires Jan 2, 2027')
  assert.equal(say({ until: at(2026, 11, 16) }), '12 days, expired Dec 16')
  for (const none of [{}, { since: null, seen: null }, { seen: NaN }]) assert.equal(problemTime(none, now), null)
  assert.equal(startWords(new Date(2026, 8, 23, 14, 14), now), 'Sep 23, 2:14 PM')
  assert.deepEqual(['nonsense', '', null, '0001-01-01T00:00:00Z', now + 3600000].map((v) => pastSeconds(v, now)), [null, null, null, null, null])
  assert.equal(pastSeconds(now + 60000, now), (now + 60000) / 1000)
})
