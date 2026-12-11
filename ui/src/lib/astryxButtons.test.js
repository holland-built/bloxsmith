import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

test('Astryx buttons enter the app only through the shared wrapper', () => {
  const src = new URL('../', import.meta.url)
  const imports = readdirSync(src, { recursive: true }).filter((file) => /\.(jsx|js)$/.test(file) && !file.endsWith('.test.js'))
    .filter((file) => {
      const code = readFileSync(new URL(file, src), 'utf8')
      return /['"]@astryxdesign\/core\/(?:Icon)?Button['"]/.test(code)
        || /(?:import|export)\s*\{[^}]*\b(?:Icon)?Button\b[^}]*\}\s*from\s*['"]@astryxdesign\/core['"]/.test(code)
    })
  assert.deepEqual(imports, ['components/ax/Button.jsx'])
})
