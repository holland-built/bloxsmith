import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// Every dropdown is drawn by ax/Select.jsx, so the Astryx edges and focus ring
// are set in one place (fields.css) and a new form cannot miss them.
test('native dropdowns enter only through ax/Select.jsx', () => {
  const src = new URL('../', import.meta.url)
  const files = readdirSync(src, { recursive: true }).filter(file => /\.jsx$/.test(file))
    .filter(file => /<select[\s>]/.test(readFileSync(new URL(file, src), 'utf8')))
  assert.deepEqual(files, ['components/ax/Select.jsx'])
})

test('FilterSelect rows carry their value and label for tests and tools', () => {
  const code = readFileSync(new URL('../components/FilterSelect.jsx', import.meta.url), 'utf8')
  assert.match(code, /data-value=\{o\.value\}/)
  assert.match(code, /data-label=\{o\.label\}/)
})
