import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import pageIntros from './page-intros.js'

test('built introductions preserve every page’s three opening lines', async () => {
  const file = fileURLToPath(new URL('../../docs/TABS.md', import.meta.url))
  const markdown = readFileSync(file, 'utf8')
  const watched = []
  const source = pageIntros().load.call({ addWatchFile: f => watched.push(f) }, `${file}?intros`)
  const { default: pages } = await import(`data:text/javascript,${encodeURIComponent(source)}`)
  const sections = markdown.split('\n## ').slice(1)
  assert.deepEqual(Object.keys(pages), sections.map(section => section.split('\n')[0]))
  for (const section of sections) {
    const [title, ...body] = section.split('\n')
    assert.deepEqual(pages[title].map(({ label, text }) => `${label}: ${text}`),
      body.join('\n').trimStart().split('\n').slice(0, 3), title)
  }
  assert.deepEqual(watched, [file])
  assert.ok(!source.includes('### How do I'), 'detailed instructions stay out of the initial download')
})

test('the full Help document remains a normal raw import', () => {
  assert.equal(pageIntros().load('/docs/TABS.md?raw'), undefined)
})
