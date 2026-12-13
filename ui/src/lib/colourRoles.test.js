// Run with: npm test  (node --test, no test framework dependency)
//
// ---------------------------------------------------------------------------
// THREE COLOUR ROLES, KEPT APART.
//
// Until 2026-10-03 one token, --color-accent, was the button fill, the chart
// line and the mark for "healthy". That worked while the accent was a
// near-white. The picked look makes buttons and measured charts green, and a healthy
// state is a yellower green that always has its word or icon beside it:
//
//   --color-accent   the fill of what you click
//   --color-accent-mark  a focus ring or a picked edge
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
  dark: ['#101815', '#101815', '#f3faf6', '#b4c5bd', '#34473d', '#09663e', '#ffffff', '#123b2c', '#6f867b', '#81efaf', '#64af4c', '#ff9b92', '#ffcb82'],
  light: ['#ffffff', '#ffffff', '#14221e', '#52645d', '#d8e1dd', '#09663e', '#ffffff', '#e9f8f0', '#73867d', '#08643a', '#198100', '#af281f', '#854309'],
}
const HOUSE_NAMES = ['background-body', 'background-card', 'text-primary', 'text-secondary', 'border', 'accent', 'on-accent', 'accent-muted', 'field-border', 'link', 'ok', 'crit', 'warn']
const CHART_PALETTE = {
  dark: {
    series: ['#5fed83', '#f0883e', '#d9e8ff', '#1e8a96', '#ffb86b', '#5e6ad2', '#f472b6', '#2cc5c5'],
    sequential: ['#12301f', '#1b5233', '#2b7a4b', '#5fed83', '#c4f9d2'],
    diverging: ['#ffc79a', '#f0883e', '#8a4e22', '#3a3d44', '#1c5fa8', '#2997ff', '#a9d4ff'],
  },
  light: {
    series: ['#168550', '#c2570c', '#12305f', '#0a7e8c', '#7a5230', '#c2338b', '#8250df', '#5b6b7f'],
    sequential: ['#ddf2e7', '#a5d8be', '#4fa57a', '#168550', '#08462b'],
    diverging: ['#8a3c06', '#c2570c', '#ebb088', '#d2d2d7', '#a9cef5', '#0071e3', '#00458f'],
  },
}

for (const [name, block] of [['dark', dark], ['light', light]]) {
  test(`${name}: the source tokens match the picked house palette`, () => {
    HOUSE_NAMES.forEach((token, i) => assert.equal(value(block, `--color-${token}`), HOUSE[name][i], token))
    for (const [old, source] of [['bg', 'background-body'], ['card', 'background-card'], ['txt', 'text-primary'], ['muted', 'text-secondary'], ['pick-bg', 'accent-muted']]) {
      assert.equal(properties(dark)[`--color-${old}`], `var(--color-${source})`, `${old} must follow ${source}`)
      assert.equal(value(block, `--color-${old}`), value(block, `--color-${source}`))
    }
  })

  test(`${name}: primary button states use the house colours and readable white text`, () => {
    for (const [state, hex] of [['hover', '#05492c'], ['pressed', '#043a23']]) {
      assert.equal(value(block, `--color-accent-${state}`), hex)
      assert.ok(contrast(value(block, '--color-on-accent'), value(block, `--color-accent-${state}`)) >= 4.5)
    }
    const print = fs.readFileSync(path.join(SRC, 'tabs/value/Value.css'), 'utf8')
    assert.match(print, /\.vl-print:not\(:disabled\):hover\s*\{ background: var\(--color-accent-hover\)/)
    assert.match(print, /\.vl-print:not\(:disabled\):active\s*\{[^}]*background: var\(--color-accent-pressed\)/)
    assert.match(css, /:where\(button, a\)[^{]*:hover \{ --color-accent: var\(--color-accent-hover\); --color-action-solid: var\(--color-accent-hover\) \}/)
    assert.match(css, /:where\(button, a\)[^{]*:active \{ --color-accent: var\(--color-accent-pressed\); --color-action-solid: var\(--color-accent-pressed\) \}/)
  })

  test(`${name}: every converted alias and chart role matches the picked look`, () => {
    const expected = Object.fromEntries(HOUSE_NAMES.map((token, i) => [token, HOUSE[name][i]]))
    for (const [tokens, source] of [
      [['card-border', 'line', 'line-2', 'grid', 'chart-grid', 'chart-axis'], 'border'],
      [['border-hover'], 'field-border'],
      [['field'], 'background-body'],
      [['txt', 'field-txt', 'chart-tooltip-text'], 'text-primary'],
      [['muted', 'dim', 'tick', 'chart-tick', 'chart-tooltip-muted', 'other-text'], 'text-secondary'],
      [['pick-bg'], 'accent-muted'],
      [['link'], 'link'], [['status-success'], 'ok'],
      [['sev-high'], 'crit'],
    ]) for (const token of tokens) assert.equal(value(block, `--color-${token}`), expected[source], token)
    // State and neutral chart colours, and the two charts add for the latest period and full networks.
    const chart = name === 'dark'
      ? { other: '#62666d', 'chart-time-quiet': '#2b7a4b', 'address-used': '#e67749', 'chart-other': '#62666d', 'chart-no-data': '#1c1d21', 'chart-no-data-edge': '#62666d', 'status-error': '#ff705d', 'status-warning': '#ffce2f', 'status-warning-edge': '#ffce2f' }
      : { other: '#86868b', 'chart-time-quiet': '#4fa57a', 'address-used': '#e27244', 'chart-other': '#86868b', 'chart-no-data': '#e8e8ed', 'chart-no-data-edge': '#86868b', 'status-error': '#c9303a', 'status-warning': '#8a6a00', 'status-warning-edge': '#8a6a00' }
    for (const [token, hex] of Object.entries(chart)) assert.equal(value(block, `--color-${token}`), hex, token)
    assert.equal(value(block, '--color-series'), CHART_PALETTE[name].series[0])
    assert.equal(value(block, '--color-purple'), CHART_PALETTE[name].series[3])
    assert.equal(value(block, '--color-purple-text'), name === 'dark' ? '#4fb3be' : '#097480')
    assert.equal(value(block, '--color-fill-quiet'), name === 'dark' ? '#18231e' : '#f5f8f7')
    for (const family of ['series', 'sequential', 'diverging']) {
      CHART_PALETTE[name][family].forEach((hex, i) => assert.equal(value(block, `--color-${family}-${i + 1}`), hex))
    }
    assert.equal(value(block, '--color-status-warning-fill'), '#ffce2f')
    assert.equal(value(block, '--color-chart-tooltip'), name === 'dark' ? '#1c1d21' : '#ffffff')
    assert.equal(value(block, '--color-chart-tooltip-border'), name === 'dark' ? '#62666d' : '#d2d2d7')
    for (const token of ['on-ok', 'on-crit']) assert.equal(value(block, `--color-${token}`), name === 'dark' ? '#101815' : '#ffffff')
    assert.equal(value(block, '--color-pick-ring'), 'transparent')
    assert.equal(value(block, '--shadow-surface'), 'none')
    assert.equal(value(block, '--shadow-chart-tooltip'), value(block, '--shadow-overlay'))
  })

  test(`${name}: series and status marks clear 3:1; tooltip text clears 4.5:1`, () => {
    const marks = [...Array.from({ length: 8 }, (_, i) => `series-${i + 1}`), 'status-success', 'status-error', 'status-warning', 'chart-other', 'chart-time-quiet', 'address-used']
    for (const fg of marks) for (const bg of ['bg', 'card']) {
      assert.ok(contrast(value(block, `--color-${fg}`), value(block, `--color-${bg}`)) >= 3, `${fg} on ${bg}`)
    }
    // No data is pale by design: its edge distinguishes it from page/card,
    // not from its own fill. This corrects the scope of the new step-1 check.
    for (const bg of ['bg', 'card']) {
      assert.ok(contrast(value(block, '--color-chart-no-data-edge'), value(block, `--color-${bg}`)) >= 3, `no-data edge on ${bg}`)
    }
    for (const fg of ['chart-tooltip-text', 'chart-tooltip-muted']) {
      assert.ok(contrast(value(block, `--color-${fg}`), value(block, '--color-chart-tooltip')) >= 4.5, fg)
    }
  })

  test(`${name}: house text, status, button and chip pairs reach 4.5:1`, () => {
    const surfaces = ['bg', 'card', 'field', 'fill-quiet']
    const pairs = ['txt', 'muted', 'dim', 'tick', 'other-text', 'link', 'ok', 'crit', 'warn'].flatMap((fg) =>
      surfaces.map((bg) => [`--color-${fg}`, `--color-${bg}`]))
    pairs.push(...['txt', 'muted', 'link', 'other-text', 'purple-text'].map((fg) => [`--color-${fg}`, '--color-accent-muted']))
    pairs.push(...['accent', 'ok', 'crit', 'warn'].map((bg) => [`--color-on-${bg}`, `--color-${bg}`]))
    pairs.push(...['ok', 'crit', 'warn', 'neutral'].map((kind) => [`--pill-${kind}-fg`, `--pill-${kind}-bg`]))
    // These small labels also appear on cards and neutral chips.
    pairs.push(['--color-link', '--color-bg'])
    pairs.push(...surfaces.map((bg) => ['--color-purple-text', `--color-${bg}`]))
    pairs.push(['--color-link', '--color-card'], ['--color-purple-text', '--color-card'], ['--color-crit', '--pill-neutral-bg'])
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
    assert.equal(track, '--color-chart-other')
    assert.equal(value(block, track), value(block, '--color-chart-other'))
    assert.ok(contrast(value(block, track), value(block, '--color-card')) >= 3)
    assert.equal(value(block, selected), value(block, '--color-accent-muted'))
    assert.equal(value(block, hover), value(block, '--color-fill-row-hover'))
    for (const token of [track, selected, hover]) assert.notEqual(value(block, token), value(block, '--color-card'))
    assert.notEqual(value(block, selected), value(block, hover))
  })

  test(`${name}: fields and focus rings remain visible`, () => {
    for (const bg of ['bg', 'card', 'field']) {
      for (const fg of ['field-border', 'accent-mark']) {
        assert.ok(contrast(value(block, `--color-${fg}`), value(block, `--color-${bg}`)) >= 3, `${fg} on ${bg}`)
      }
    }
  })
}

for (const [name, block] of [['dark', dark], ['light', light]]) {
  test(`${name}: the side menu is the same readable dark rail`, () => {
    const rail = { rail: '#0b1915', 'rail-text': '#d3e1db', 'rail-muted': '#afc4ba', 'rail-line': '#31443a', 'rail-active': '#1a3027', 'on-rail': '#ffffff', 'rail-mark': '#5fed83' }
    for (const [token, hex] of Object.entries(rail)) assert.equal(value(block, `--color-${token}`), hex, token)
    for (const bg of ['rail', 'rail-active']) {
      for (const fg of ['rail-text', 'rail-muted', 'on-rail']) assert.ok(contrast(rail[fg], rail[bg]) >= 4.5, `${fg} on ${bg}`)
      assert.ok(contrast(rail['rail-mark'], rail[bg]) >= 3, `mark on ${bg}`)
    }
    const frame = fs.readFileSync(path.join(SRC, 'components/frame.css'), 'utf8')
    assert.match(frame, /\.frame-rail \.menu-page\[aria-current='page'\] \{[^}]*background: var\(--color-rail-active\); color: var\(--color-on-rail\)/)
  })

  // Astryx draws from its own copy of the palette. One set of colours, two files.
  test(`${name}: the Astryx theme and index.css name the same colours`, async () => {
    const source = fs.readFileSync(path.join(SRC, 'theme/houseTheme.js'), 'utf8')
    const theme = Object.fromEntries([...source.matchAll(/'(--color-[\w-]+)': \['([^']+)', '([^']+)'\]/g)].map(([, t, l, d]) => [t, (name === 'dark' ? d : l).toLowerCase()]))
    const shared = Object.keys(theme).filter((token) => value(block, token))
    assert.ok(shared.length >= 40, `compared ${shared.length}`)
    for (const token of shared) assert.equal(value(block, token), theme[token], token)
  })
}

test('the house corners and selected side row match the mockup', () => {
  const tokens = properties(dark)
  assert.equal(tokens['--radius-mark'], '6px')
  assert.equal(tokens['--radius-control'], '10px')
  assert.equal(tokens['--radius-surface'], '12px')
  const frame = fs.readFileSync(path.join(SRC, 'components/frame.css'), 'utf8')
  assert.match(frame, /\.menu-page\[aria-current='page'\]\s*\{[^}]*background: var\(--color-accent-muted\);[^}]*font-weight: 600/)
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

// THE BUTTON GREEN IS NOT A TEXT COLOUR.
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
// series token (or grey), never the action token. Assets' type list drew its
// bars in --as-accent until 2026-11-24.
test('the Assets share bars are not drawn in the button colour', () => {
  const assets = fs.readFileSync(path.join(SRC, 'tabs/Assets.css'), 'utf8')
  const barRules = assets.split('\n').filter((l) => /\.as-bar i\b/.test(l) && /background/.test(l))
  assert.ok(barRules.length > 0, 'found no .as-bar i background rule in Assets.css')
  const blue = barRules.filter((l) => /accent/.test(l))
  assert.deepEqual(blue, [], `a share bar uses the button blue:\n  ${blue.join('\n  ')}`)
})


test('border greys are never used as fills and mark greys are never used as text', () => {
  const files = [...filesEnding(SRC, '.jsx'), ...filesEnding(SRC, '.css')]
  const bad = []
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    if (/\bbg-line(?:-2)?\b|background(?:Color|-color)?\s*:[^;}\n]*var\(--color-line(?:-2)?\)/.test(source)) bad.push(`${path.relative(SRC, file)}: border used as fill`)
    if (/\btext-(?:other|purple)(?![\w-])|(?:^|[;{\s])color:\s*['"]?var\(--color-(?:other|purple)\)/m.test(source)) bad.push(`${path.relative(SRC, file)}: mark used as text`)
  }
  assert.deepEqual(bad, [])
  const audit = fs.readFileSync(path.join(SRC, 'tabs/Audit.jsx'), 'utf8')
  assert.match(audit, /color: !v \? COLORS\.otherText :/)
  const theme = fs.readFileSync(path.join(SRC, 'lib/theme.jsx'), 'utf8')
  assert.match(theme, /otherText: cssVar\('--color-other-text'\)/)
})

test('Settings Appearance keeps the selected-row fill separate from hover fills', () => {
  const settings = fs.readFileSync(path.join(SRC, 'components/TenantManager.jsx'), 'utf8')
  assert.match(settings, /section === s\.id \? 'bg-pick-bg text-txt font-medium' : 'text-muted hover:bg-fill-row-hover hover:text-txt'/)
})

test('chart furniture and tooltips use their named chart roles', () => {
  for (const file of ['CategoryBars', 'GradientArea']) {
    const source = fs.readFileSync(path.join(SRC, 'charts', `${file}.jsx`), 'utf8')
    assert.match(source, /var\(--color-chart-axis\)/, file)
    assert.match(source, /var\(--color-chart-tick\)/, file)
    assert.doesNotMatch(source, /#[\da-f]{3,8}\b|COLORS\.(ok|warn|crit|purple)\b/i, file)
  }
  const ui = fs.readFileSync(path.join(SRC, 'components/ui.jsx'), 'utf8')
  const tip = ui.slice(ui.indexOf('export function ChartTip'), ui.indexOf('// ---------- shared bits'))
  for (const role of ['--color-chart-tooltip', '--color-chart-tooltip-border', '--color-chart-tooltip-text', '--color-chart-tooltip-muted', '--shadow-chart-tooltip']) assert.ok(tip.includes(role), role)
})

for (const [name, block] of [['dark', dark], ['light', light]]) {
  test(`${name}: selected status text and state pills retain their meaning and contrast`, () => {
    for (const kind of ['ok', 'warn', 'crit']) {
      assert.ok(contrast(value(block, `--color-${kind}-on-pick`), value(block, '--color-pick-bg')) >= 4.5, kind)
      assert.equal(value(block, `--pill-${kind}-fg`), value(block, `--color-${kind}`))
    }
  })
}
