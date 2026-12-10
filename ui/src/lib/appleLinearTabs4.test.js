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

test('Incidents uses neutral selection, role pills, and one drawer shadow', () => {
  const css = read('tabs/Incidents.css')
  const jsx = read('tabs/Incidents.jsx')
  assert.doesNotMatch(css, /border-radius:\s*\d/)
  assert.match(css, /\.inc-chip\[aria-pressed="true"\]\s*\{ background: var\(--color-pick-bg\); border-color: var\(--color-border\)/)
  assert.match(jsx, /className="inc-chip rounded-full"/)
  assert.match(jsx, /inc-state rounded-full/)
  assert.match(jsx, /shadow-\[var\(--shadow-overlay\)\]/)
  assert.doesNotMatch(jsx, /bg-crit\/10/)
})

test('Audit tiles keep hairline edges and a readable neutral status surface', () => {
  const css = read('tabs/Audit.css')
  assert.doesNotMatch(css, /border-radius:\s*\d|box-shadow:|color-mix\(/)
  for (const tone of ['crit', 'warn']) {
    assert.ok(css.includes(`.au-tile.${tone} .au-in { background: var(--color-fill-quiet); outline: 1px solid var(--color-border); outline-offset: -1px }`))
  }
  assert.match(read('tabs/Audit.jsx'), /hover:bg-pick-bg/)
})

test('What changed inherits surface corners and keeps hover status text readable', () => {
  const css = read('tabs/Changes.css')
  assert.doesNotMatch(css, /--radius-surface:\s*\d|border-radius:\s*\d|box-shadow:\s*inset/)
  assert.match(css, /\.chg-tile:hover\s*\{ background: var\(--color-pick-bg\)/)
  assert.match(css, /\.chg-tile:hover \.ov-verdict\.crit[^}]+var\(--color-crit-on-pick\)/)
  assert.match(css, /outline: 1px solid var\(--color-chart-other\)/)
})

test('Undo and history uses a neutral selected chip and the restore overlay shadow', () => {
  const list = read('components/MadeList.jsx')
  assert.match(list, /on \? 'bg-pick-bg border-border font-medium text-txt'/)
  assert.doesNotMatch(list, /borderColor: COLORS\.link/)
  assert.match(read('components/RestoreCheck.jsx'), /shadow-\[var\(--shadow-overlay\)\]/)
})

test('Drift already uses themed status pills and control corners', () => {
  const source = read('tabs/Drift.jsx').replace(/\/\/[^\n]*/g, '')
  assert.doesNotMatch(source, /#[\da-f]{3,8}\b|rgba?\(|hsla?\(|borderRadius:/i)
  for (const role of ['crit', 'warn', 'ok']) {
    assert.ok(source.includes(`var(--pill-${role}-bg)`))
    assert.ok(source.includes(`var(--pill-${role}-fg)`))
  }
  assert.match(source, /rounded-control/)
  assert.match(source, /background: COLORS\.accent, color: COLORS\.onAccent/)
})
