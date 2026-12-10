import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')

test('Assets keeps selected and hovered rows visible and uses role corners', () => {
  const css = read('tabs/Assets.css')
  const jsx = read('tabs/Assets.jsx')
  assert.doesNotMatch(css, /border-radius:\s*\d/)
  assert.match(css, /\.as-row:hover\s*\{ background: var\(--color-pick-bg\)/)
  assert.match(css, /\.as-bar \{[^}]+background: var\(--color-card\)/)
  assert.match(jsx, /rowStyle=[^\n]+background: 'var\(--color-pick-bg\)'/)
})
