import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
test('Overview lets the audit count finish its server budget on a cold read', () => {
  // The feed moved to Overview; Briefing now receives it as a prop.
  const page = read('../tabs/Overview.jsx')
  const api = read('./api.js')
  const server = read('../../../go/internal/dashboard/audit_count.go')
  const serverMs = Number(server.match(/auditCountBudgetDefault\s*=\s*(\d+) \* time.Second/)[1]) * 1000
  const constants = Object.fromEntries([...api.matchAll(/export const (\w*TIMEOUT_MS) = (\d+)/g)].map((m) => [m[1], Number(m[2])]))
  const options = page.match(/useApi\('\/api\/csp-audit-count', (\{[^}]+\})\)/)[1]
  const { coldMs, poll } = new Function(...Object.keys(constants), `return (${options})`)(...Object.values(constants))
  const budget = coldMs ?? constants.COLD_TIMEOUT_MS
  assert.ok(budget > serverMs, `browser ${budget} ms must exceed server ${serverMs} ms`)
  assert.equal(poll, 60000)
  assert.match(page, /import \{[^}]*SLOW_COLD_TIMEOUT_MS[^}]*\} from '..\/lib\/api.js'/)
})

for (const [what, file, read24] of [
  ["review 3: yesterday's", '../tabs/History.jsx', /const people = useApi\(wanted \? yesterdayUrl\(range, 'people'\) : null(?:, (\{[^}]+\}))?\)/],
  ['recheck 2: the last 24 hours of', '../tabs/Changes.jsx', /const people = useApi\((?:yesterday \? null : )?`[^]*?kind=people[^`]*`(?:, (\{[^}]+\}))?\)/],
]) test(`${what} changes by people may use the server's whole budget on a cold read`, () => {
  const page = read(file)
  const csp = read('../../../go/internal/dashboard/csp.go')
  assert.match(csp, /func \(s \*Service\) auditPeople[^]*?WithTimeout\(context\.Background\(\), auditCountBudget\)/)
  const serverMs = Number(read('../../../go/internal/dashboard/audit_count.go').match(/auditCountBudgetDefault\s*=\s*(\d+) \* time.Second/)[1]) * 1000
  const constants = Object.fromEntries([...read('./api.js').matchAll(/export const (\w*TIMEOUT_MS) = (\d+)/g)].map((m) => [m[1], Number(m[2])]))
  const options = page.match(read24)[1] ?? '{}'
  const { coldMs } = new Function('POLL_MS', ...Object.keys(constants), `return (${options})`)(60000, ...Object.values(constants))
  assert.ok((coldMs ?? constants.COLD_TIMEOUT_MS) > serverMs, `browser ${coldMs ?? constants.COLD_TIMEOUT_MS} ms must exceed server ${serverMs} ms`)
  assert.match(page, /import \{[^}]*SLOW_COLD_TIMEOUT_MS[^}]*\} from '..\/lib\/api.js'/)
})
