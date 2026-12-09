// Run with: npm test  (node --test, no test framework dependency)
//
// ---------------------------------------------------------------------------
// THREE COLOUR ROLES, KEPT APART.
//
// Until 2026-10-03 one token, --color-accent, was the button fill, the chart
// line and the mark for "healthy". That worked while the accent was a
// near-white. It is a blue now (the owner chose Grafana's scheme), and a blue
// chart line or a blue "healthy" dot is the wrong answer for both:
//
//   --color-accent   what you click or focus
//   --color-series   a measured series: a chart line, a bar that is not a state
//   --color-ok       a state: healthy, valid, allowed
//
// tests/contrast.spec.ts measures the palette. It cannot see which token a call
// site reaches for, so a chart could go back to the accent tomorrow and stay
// green there. This file is that other half.
//
// It also pins the one thing the audit of 2026-10-03 found the palette itself
// doing wrong: the ok pill was grey in dark theme and blue in light, so the
// same word changed colour with the theme.
// ---------------------------------------------------------------------------

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const css = fs.readFileSync(path.join(SRC, 'index.css'), 'utf8')

// The dark values live in @theme and the first :root block; the light ones in
// the [data-theme="light"] block.
const lightStart = css.indexOf(':root[data-theme="light"] {')
const lightEnd = css.indexOf('\n}', lightStart)
const light = css.slice(lightStart, lightEnd)
const dark = css.slice(0, lightStart)

function properties(block) {
  return Object.fromEntries([...block.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+):\s*([^;{}]+);/g)]
    .map(([, name, raw]) => [name, raw.trim()]))
}

function resolve(raw, tokens, seen = new Set()) {
  assert.ok(raw, 'missing colour value')
  const alias = raw.match(/^var\((--[\w-]+)\)$/)
  if (!alias) return raw.toLowerCase()
  assert.ok(!seen.has(alias[1]), `circular colour alias ${alias[1]}`)
  return resolve(tokens[alias[1]], tokens, new Set([...seen, alias[1]]))
}

const value = (block, token) => {
  const tokens = { ...properties(dark), ...properties(block) }
  return tokens[token] ? resolve(tokens[token], tokens) : null
}

function contrast(fg, bg) {
  const luminance = (hex) => {
    assert.match(hex, /^#[\da-f]{6}$/i, `expected a resolved hex colour, got ${hex}`)
    const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return channels.reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
  }
  const [lo, hi] = [luminance(fg), luminance(bg)].sort((a, b) => a - b)
  return (hi + 0.05) / (lo + 0.05)
}

const HOUSE = {
  dark: ['#000000', '#181818', '#ffffff', '#b9b9b9', '#303030', '#f3f3f3', '#0d0d0d', '#262626', '#7a7a7a', '#6d9cfe', '#64af4c', '#ff705d', '#ffce2f'],
  light: ['#ffffff', '#f9f9f9', '#0d0d0d', '#5d5d5d', '#ededed', '#181818', '#ffffff', '#ebebeb', '#8f8f8f', '#0071dd', '#198100', '#c7303a', '#8a5a00'],
}
const HOUSE_NAMES = ['background-body', 'background-card', 'text-primary', 'text-secondary', 'border', 'accent', 'on-accent', 'accent-muted', 'field-border', 'info', 'ok', 'crit', 'warn']

for (const [name, block] of [['dark', dark], ['light', light]]) {
  test(`${name}: the source tokens match the picked house palette`, () => {
    HOUSE_NAMES.forEach((token, i) => assert.equal(value(block, `--color-${token}`), HOUSE[name][i], token))
    for (const [old, source] of [['bg', 'background-body'], ['card', 'background-card'], ['txt', 'text-primary'], ['muted', 'text-secondary'], ['pick-bg', 'accent-muted']]) {
      assert.equal(properties(dark)[`--color-${old}`], `var(--color-${source})`, `${old} must follow ${source}`)
      assert.equal(value(block, `--color-${old}`), value(block, `--color-${source}`))
    }
  })

  test(`${name}: house text, status, button and chip pairs reach 4.5:1`, () => {
    const surfaces = ['bg', 'card', 'field', 'line', 'line-2']
    const pairs = ['txt', 'muted', 'dim', 'tick', 'other', 'link', 'ok', 'crit', 'warn'].flatMap((fg) =>
      surfaces.map((bg) => [`--color-${fg}`, `--color-${bg}`]))
    pairs.push(...['txt', 'muted', 'link'].map((fg) => [`--color-${fg}`, '--color-accent-muted']))
    pairs.push(...['accent', 'ok', 'crit', 'warn'].map((bg) => [`--color-on-${bg}`, `--color-${bg}`]))
    pairs.push(...['ok', 'crit', 'warn', 'neutral'].map((kind) => [`--pill-${kind}-fg`, `--pill-${kind}-bg`]))
    // These small labels also appear on cards and neutral chips.
    pairs.push(['--color-info', '--color-bg'])
    pairs.push(['--color-info', '--color-card'], ['--color-purple', '--color-card'], ['--color-crit', '--pill-neutral-bg'])
    const failures = pairs.flatMap(([fg, bg]) => {
      if (!value(block, fg) || !value(block, bg)) return [`missing ${fg} or ${bg}`]
      const ratio = contrast(value(block, fg), value(block, bg))
      return ratio < 4.5 ? [`${fg} on ${bg}: ${ratio.toFixed(3)}:1`] : []
    })
    assert.deepEqual(failures, [])
  })

  test(`${name}: tracks, selected rows and hover rows are distinct from cards`, () => {
    const wizard = fs.readFileSync(path.join(SRC, 'components/wizard.css'), 'utf8')
    const frame = fs.readFileSync(path.join(SRC, 'components/frame.css'), 'utf8')
    const track = wizard.match(/\.wizard-bar button::after\s*\{[^}]*background:\s*var\((--[\w-]+)\)/)?.[1]
    const selected = frame.match(/\.menu-page\[aria-current='page'\]\s*\{[^}]*background:\s*var\((--[\w-]+)\)/)?.[1]
    const hover = frame.match(/\.menu-page:not\(\[aria-current='page'\]\):hover\s*\{[^}]*background:\s*var\((--[\w-]+)\)/)?.[1]
    assert.equal(value(block, track), value(block, '--color-border'))
    assert.equal(value(block, selected), value(block, '--color-accent-muted'))
    assert.equal(value(block, hover), value(block, '--color-border'))
    for (const token of [track, selected, hover]) assert.notEqual(value(block, token), value(block, '--color-card'))
    assert.notEqual(value(block, selected), value(block, hover))
  })

  test(`${name}: fields and focus rings remain visible`, () => {
    for (const bg of ['bg', 'card', 'field']) {
      for (const fg of ['field-border', 'accent']) {
        assert.ok(contrast(value(block, `--color-${fg}`), value(block, `--color-${bg}`)) >= 3, `${fg} on ${bg}`)
      }
    }
  })
}

test('the house corners and selected side row match the mockup', () => {
  const tokens = properties(dark)
  assert.equal(tokens['--radius-mark'], '6px')
  assert.equal(tokens['--radius-control'], '10px')
  assert.equal(tokens['--radius-surface'], '12px')
  const frame = fs.readFileSync(path.join(SRC, 'components/frame.css'), 'utf8')
  assert.match(frame, /\.frame-link:is\([^}]+background: var\(--color-accent-muted\);[^}]+font-weight: 600/)
  assert.doesNotMatch(frame, /border-radius: (?:6|8|999)px/)
})

test('every reported contrast failure uses its tested pair', () => {
  const cases = [
    ['tabs/Security.css', '.sec-block', '--color-link', null],
    ['tabs/BestPractices.css', '.bp-ring.warn', '--color-on-warn', '--ov-warn'],
    ['tabs/Overview.css', '.ov-chip.warn', '--pill-warn-fg', '--pill-warn-bg'],
    ['tabs/Incidents.css', '.inc-state.open', '--pill-warn-fg', '--pill-warn-bg'],
    ['tabs/overview/Briefing.css', '.br a.br-btn', '--color-on-accent', '--color-accent'],
    ['tabs/overview/Briefing.css', '.br-new', '--color-txt', '--color-accent-muted'],
  ]
  for (const [file, selector, fg, bg] of cases) {
    const source = fs.readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const rules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selectors]) => selectors.trim() === selector).map(([, , body]) => body).join(';')
    assert.ok(rules.includes(`color: var(${fg})`), `${file} ${selector} text must use ${fg}`)
    if (bg) assert.ok(rules.includes(`background: var(${bg})`), `${file} ${selector} background must use ${bg}`)
  }
})

test('table headers retain sentence case and their sizing probe matches', () => {
  const table = fs.readFileSync(path.join(SRC, 'components/DataTable.jsx'), 'utf8')
  assert.equal(/(?:className=|const base =)[^\n]*\buppercase\b/.test(table), false, 'header or measuring probe forces uppercase')
  assert.doesNotMatch(table, /View all \{rows.length\} →/)
})

test('Auto is the default before paint and in React, including unavailable storage', () => {
  const theme = fs.readFileSync(path.join(SRC, 'lib/theme.jsx'), 'utf8')
  const helpers = theme.slice(theme.indexOf('function readStoredMode'), theme.indexOf('export function ThemeProvider'))
  const html = fs.readFileSync(path.join(SRC, '../index.html'), 'utf8')
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  for (const stored of [null, 'system', 'light', 'dark', 'invalid', 'throws']) {
    for (const prefersDark of [false, true]) {
      let painted
      const matchMedia = () => ({ matches: prefersDark })
      const context = vm.createContext({
        localStorage: { getItem: () => { if (stored === 'throws') throw Error('storage unavailable'); return stored } },
        window: { matchMedia }, matchMedia,
        document: { documentElement: { setAttribute: (_key, val) => { painted = val } } },
      })
      vm.runInContext(helpers, context)
      const expectedMode = ['light', 'dark'].includes(stored) ? stored : 'system'
      const expectedTheme = expectedMode === 'system' ? (prefersDark ? 'dark' : 'light') : expectedMode
      assert.equal(vm.runInContext('readStoredMode()', context), expectedMode, `stored ${stored}`)
      assert.equal(vm.runInContext('resolveEffective(readStoredMode())', context), expectedTheme)
      vm.runInContext(script, context)
      assert.equal(painted, expectedTheme, `pre-paint: ${stored}, computer dark ${prefersDark}`)
    }
  }
})

function hue(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  if (d === 0) return null
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (h * 60 + 360) % 360
}
const isGreen = (hex) => {
  const h = hue(hex)
  return h !== null && h >= 90 && h <= 170
}

test('the series colour exists in both themes', () => {
  assert.ok(lightStart > 0, 'could not find the light theme block in index.css')
  assert.ok(value(dark, '--color-series'), 'dark theme has no --color-series')
  assert.ok(value(light, '--color-series'), 'light theme has no --color-series')
})

test('the ok pill is green in both themes', () => {
  for (const [name, block] of [['dark', dark], ['light', light]]) {
    for (const token of ['--pill-ok-bg', '--pill-ok-fg']) {
      const v = value(block, token)
      assert.ok(v, `${name} theme has no ${token}`)
      assert.ok(isGreen(v), `${name} ${token} is ${v}, which is not a green`)
    }
  }
})

function jsxFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) jsxFiles(p, out)
    else if (e.name.endsWith('.jsx')) out.push(p)
  }
  return out
}

test('no chart is drawn in the button colour', () => {
  const files = jsxFiles(SRC)
  assert.ok(files.length > 20, `expected to scan >20 .jsx files, scanned ${files.length}`)
  // The props a chart component takes its series colour through. Not
  // `allowedColor`: the cap on the threat-feed bars is the events that were
  // let through, which the help copy calls blue, the same blue as a Low
  // severity. That is information, and the accent is the blue there is.
  const chartProp = /\b(color|fill|stroke)=\{COLORS\.accent\}/
  const bad = []
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (chartProp.test(line)) bad.push(`${path.relative(SRC, f)}:${i + 1}`)
    })
  }
  assert.deepEqual(bad, [], `a chart series uses COLORS.accent; use COLORS.series:\n  ${bad.join('\n  ')}`)
})

test('"healthy" is drawn in the ok colour, not the button colour', () => {
  const kit = fs.readFileSync(path.join(SRC, 'components/kit.jsx'), 'utf8')
  const ui = fs.readFileSync(path.join(SRC, 'components/ui.jsx'), 'utf8')
  assert.match(kit, /ok:\s*\{[^}]*dot:\s*'var\(--color-ok\)'/, 'the headline tiles draw ok in something other than --color-ok')
  assert.match(ui, /label:\s*'Healthy',\s*color:\s*'var\(--color-ok\)'/, 'utilStatus draws Healthy in something other than --color-ok')
})

// THE BUTTON BLUE IS NOT A TEXT COLOUR.
//
// --color-accent is a fill: white sits on it at 4.60. As letters on the page it
// measured 4.1:1 in dark and 4.2:1 in light (Security's Block action and its
// "All" filter, 2026-11-24), under the 4.5 small text needs. --color-link is
// the same blue tuned for text in each theme. This catches the three ways a
// call site writes text in the fill colour: the Tailwind class, an inline
// `color:` style, and a CSS `color:` rule.
function filesEnding(dir, ext, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) filesEnding(p, ext, out)
    else if (e.name.endsWith(ext)) out.push(p)
  }
  return out
}

test('no text is written in the button colour', () => {
  const jsx = filesEnding(SRC, '.jsx')
  const cssFiles = filesEnding(SRC, '.css')
  assert.ok(jsx.length > 20 && cssFiles.length > 5, `scanned ${jsx.length} .jsx and ${cssFiles.length} .css files`)
  const jsxText = [/\btext-accent\b/, /(^|[^A-Za-z])color:[^,}]*COLORS\.accent/]
  const cssText = /(^|[;{\s])color:\s*var\(--color-accent\)/
  const bad = []
  for (const f of jsx) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (jsxText.some((re) => re.test(line))) bad.push(`${path.relative(SRC, f)}:${i + 1}`)
    })
  }
  for (const f of cssFiles) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (cssText.test(line)) bad.push(`${path.relative(SRC, f)}:${i + 1}`)
    })
  }
  assert.deepEqual(bad, [], `text drawn in the button colour; use text-link / COLORS.link / var(--color-link):\n  ${bad.join('\n  ')}`)
})

// A share bar is a measured amount, not something to click, so it takes the
// series colour (or grey), never the button blue. Assets' type list drew its
// bars in --as-accent until 2026-11-24.
test('the Assets share bars are not drawn in the button colour', () => {
  const assets = fs.readFileSync(path.join(SRC, 'tabs/Assets.css'), 'utf8')
  const barRules = assets.split('\n').filter((l) => /\.as-bar i\b/.test(l) && /background/.test(l))
  assert.ok(barRules.length > 0, 'found no .as-bar i background rule in Assets.css')
  const blue = barRules.filter((l) => /accent/.test(l))
  assert.deepEqual(blue, [], `a share bar uses the button blue:\n  ${blue.join('\n  ')}`)
})
