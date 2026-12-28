// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PROBLEM_SEV, SEV_WORD } from './severity.js'

test('every problem has a severity with a word', () => {
  for (const [k, sev] of Object.entries(PROBLEM_SEV)) assert.ok(SEV_WORD[sev], k)
})

// Each page used to grade its own copy of the same problem, and three of them
// disagreed. A page that writes the word or the grade itself can drift again.
test('no tile writes its own severity word or grade', () => {
  const read = (f) => readFileSync(new URL(`../tabs/${f}.jsx`, import.meta.url), 'utf8')
  const daily = read('overview/MorningReport')
  assert.doesNotMatch(daily, /sev: '(crit|warn)'/)
  assert.doesNotMatch(daily, /'Needs action'|'Review'/)
  const dns = read('Dns')
  assert.doesNotMatch(dns, /\['Needs action'|\['Review'/)
  const changes = read('Changes')
  assert.doesNotMatch(changes, /alarm \? 'Review'/)
  // Addresses counts nearly full by the shared bands, with no severity tiles.
  assert.match(readFileSync(new URL('./networkRows.js', import.meta.url), 'utf8'), /from '\.\/utilBands\.js'/)
  assert.match(read('NetworkList'), /use\.state === 'crit'/)
  assert.doesNotMatch(read('Network'), /alarmTone|HeadlineStrip/)
  for (const f of ['overview/MorningReport', 'Dns', 'Changes']) {
    assert.match(read(f), /from '(?:\.\.\/)+lib\/severity\.js'/, f)
  }
})
