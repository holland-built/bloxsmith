import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')

function colour(theme, token) {
  const css = read('index.css')
  const start = css.indexOf(':root[data-theme="light"] {')
  const block = theme === 'light' ? css.slice(0, start) + css.slice(start, css.indexOf('\n}', start)) : css.slice(0, start)
  const tokens = Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;{}]+);/g)].map(([, k, v]) => [k, v.trim()]))
  let raw = tokens[token]
  while (raw?.startsWith('var(')) raw = tokens[raw.slice(4, -1)]
  assert.match(raw, /^#[\da-f]{6}$/i)
  return [1, 3, 5].map(i => parseInt(raw.slice(i, i + 2), 16))
}

function contrast(a, b) {
  const lum = rgb => rgb.map(c => c / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0)
  const [lo, hi] = [lum(a), lum(b)].sort((a, b) => a - b)
  return (hi + .05) / (lo + .05)
}

test('Assets keeps selected and hovered rows visible and uses role corners', () => {
  const css = read('tabs/Assets.css')
  const jsx = read('tabs/Assets.jsx')
  assert.doesNotMatch(css, /border-radius:\s*\d/)
  assert.match(css, /\.as-row:hover\s*\{ background: var\(--color-pick-bg\)/)
  const track = css.match(/\.as-bar \{[^}]+background: color-mix\(in srgb, var\(--color-chart-other\) (\d+)%, var\(--color-card\)\)/)
  assert.ok(track, 'the track must mix a chart mark with the card, not equal the card')
  assert.equal(Number(track[1]), 35)
  for (const theme of ['light', 'dark']) {
    const card = colour(theme, '--color-card')
    const mark = colour(theme, '--color-chart-other')
    const mix = card.map((c, i) => c + (mark[i] - c) * Number(track[1]) / 100)
    const ratio = contrast(mix, card)
    assert.ok(ratio >= 1.3, `${theme} track: ${ratio.toFixed(3)}:1`)
  }
  assert.match(jsx, /rowStyle=[^\n]+background: 'var\(--color-pick-bg\)'/)
})

test('Incidents uses neutral selection, role pills, and one drawer shadow', () => {
  const css = read('tabs/Incidents.css')
  const jsx = read('tabs/Incidents.jsx')
  assert.doesNotMatch(css, /border-radius:\s*\d/)
  assert.match(css, /\.inc-chip\[aria-pressed="true"\]\s*\{ background: var\(--color-pick-bg\); border-color: var\(--color-border\)/)
  assert.match(jsx, /className="inc-chip rounded-full"/)
  assert.match(jsx, /inc-state rounded-full/)
  // The action drawer's shell is the Astryx Drawer now; its one shadow lives
  // with the shell's appearance in ax/Dialog.css.
  assert.match(jsx, /<Drawer appearance="action"/)
  assert.match(read('components/ax/Dialog.css'), /\.ax-dialog--action\.ax-dialog \{ box-shadow: var\(--shadow-overlay\); \}/)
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
  assert.doesNotMatch(css, /--ov-shadow/)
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
  // Compare is the step's main button (Wizard.jsx), whose corners and accent
  // fill come from wizard.css, greyed when off; Compare again is ax/Button.
  assert.match(source, /next: 'Compare', needs: \[!template && 'pick a template'\]/)
  assert.match(source, /<Button disabled=\{checking\} onClick=\{check\} label="Compare again"/)
})

test('Unread Visibility rows retain a one-pixel edge in both themes', () => {
  const css = read('tabs/visibility/Visibility.css')
  assert.match(css, /\.vis-fr\.unk \{[^}]+outline: 1px solid var\(--color-warn-on-pick\); outline-offset: -1px/)
  for (const theme of ['light', 'dark']) {
    assert.ok(contrast(colour(theme, '--color-warn-on-pick'), colour(theme, '--color-card')) >= 3)
    assert.ok(contrast(colour(theme, '--color-warn-on-pick'), colour(theme, '--color-fill-quiet')) >= 3)
  }
})

test('Health and Value print on white with field edges and readable text', () => {
  for (const file of ['tabs/HealthReport.css', 'tabs/value/Value.css']) {
    const print = read(file).split('@media print {')[1]
    assert.match(print, /--color-card: #FFFFFF;/)
    for (const match of print.matchAll(/--color-(?:card-border|border|line-2|grid): (#[\da-f]{6});/gi)) {
      assert.equal(match[1], '#86868B')
    }
    for (const [, token, hex] of print.matchAll(/--color-(txt|muted|crit|warn|ok|link|chart-tick): (#[\da-f]{6});/gi)) {
      const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
      assert.ok(contrast(rgb, [255, 255, 255]) >= 4.5, `${file}: ${token}`)
    }
  }
})

test('Status rings and information controls stay circular', () => {
  for (const [file, selector] of [['tabs/BestPractices.css', '.bp-ring'], ['tabs/Changes.css', '.chg-cap-i'], ['components/HostTriage.css', '.ht-tip-button']]) {
    const rule = read(file).split(`${selector} {`)[1]?.split('}')[0]
    assert.ok(rule?.includes('@apply rounded-full;'), selector)
    assert.doesNotMatch(rule, /border-radius:/)
  }
})

test('The live Value sparkline uses mark corners', () => {
  assert.match(read('tabs/value/Value.css'), /\.vl-spark\.is-live \{[^}]+border-radius: var\(--radius-mark\)/)
})

test('DNS issue text follows severity with a plain-colour fallback', () => {
  const css = read('tabs/Dns.css')
  const jsx = read('tabs/Dns.jsx')
  assert.match(css, /\.dns-kind:hover \.dns-kind-n \{ color: var\(--c-pick, var\(--c\)\)/)
  assert.ok(jsx.includes('const ZONE_ISSUE_COLOR = `var(--color-${PROBLEM_SEV.zoneIssues}-on-pick, var(--color-${PROBLEM_SEV.zoneIssues}, var(--color-muted)))`'))
  assert.match(jsx, /'--c-pick': ZONE_ISSUE_COLOR/)
  assert.match(jsx, /style=\{\{ color: ZONE_ISSUE_COLOR \}\}/)
  for (const theme of ['light', 'dark']) for (const severity of ['crit', 'warn', 'ok', 'none', 'note']) {
    const token = ['none', 'note'].includes(severity) ? '--color-muted' : `--color-${severity}-on-pick`
    assert.ok(contrast(colour(theme, token), colour(theme, '--color-pick-bg')) >= 4.5, `${theme}: ${severity}`)
  }
})
