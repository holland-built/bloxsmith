import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

test('Astryx badges and status dots enter only through lazy ax wrappers', () => {
  const src = new URL('../', import.meta.url)
  const imports = readdirSync(src, { recursive: true }).filter(file => /\.(jsx|js)$/.test(file) && !file.endsWith('.test.js'))
    .filter(file => /['"]@astryxdesign\/core\/(Badge|StatusDot)['"]/.test(readFileSync(new URL(file, src), 'utf8')))
  assert.deepEqual(imports.sort(), ['components/ax/BadgeControl.jsx', 'components/ax/StatusDotControl.jsx'])
  for (const name of ['Badge', 'StatusDot']) {
    const code = readFileSync(new URL(`components/ax/${name}.jsx`, src), 'utf8')
    assert.match(code, /lazy\(\(\) => import\(/)
    assert.match(code, /<ControlBoundary fallback=/)
  }
})
