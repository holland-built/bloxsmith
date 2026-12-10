import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pageAbout, pageIntros } from './pageAbout.js'

const docs = readFileSync(new URL('../../../docs/TABS.md', import.meta.url), 'utf8')

test('the small introduction bundle preserves every page introduction exactly', () => {
  const intros = pageIntros(docs)
  for (const [, name] of docs.matchAll(/^## (.+)$/gm)) {
    assert.deepEqual(pageAbout(intros, name), pageAbout(docs, name), name)
  }
  assert.equal(pageAbout(intros, 'Missing page'), null)
  assert.doesNotMatch(intros, /How do I|It gets a new ID\./)
  assert.ok(Buffer.byteLength(intros) < Buffer.byteLength(docs) / 2)
})

test('a changed guide updates the introduction without pulling in its instructions', () => {
  const changed = docs.replace('Use it to clean up a job or check what it changed.', 'Check a changed job.')
  assert.equal(pageAbout(pageIntros(changed), 'Undo and history')[1].text, 'Check a changed job.')
})
