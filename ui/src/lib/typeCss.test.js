// Run with: npm test  (node --test)
//
// typeScale.test.js sees Tailwind class names only. This file covers the other
// two ways a size or a font gets written: CSS rules and inline style objects.
// The sizes are DESIGN.md's scale, declared as --text-* in ui/src/index.css.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SIZE_OK = /^(var\(--text-(page|title|num|figure|copy|label|hint|note)\)|inherit)$/
const FAMILY_OK = /^(var\(--font-(sans|mono)\)|inherit)$/
// The Value page's one-off display figures: a report's headline, not a text role.
const DISPLAY = new Set([
  'tabs/value/Value.css|clamp(40px, 6vw, 64px)',
  'tabs/value/Value.css|54px',
  // Picked Big columns mockup: headline, totals and the service date key.
  'tabs/Overview.css|clamp(34px, 5vw, 60px)',
  'tabs/Overview.css|30px',
  'tabs/Overview.css|12px',
  // Picked new look: the menu's name, in the side rail and the phone drawer.
  'components/frame.css|21px',
  'components/drawer.css|21px',
  // Picked new look, on the customer presentation's own page: the menu's name,
  // a section heading, a fold's title and marker, and a row's name.
  'present/present.css|21px',
  'present/present.css|20px',
  'present/present.css|18px',
  'present/present.css|16px',
  'present/present.css|15px',
  // Picked new look, the shared list and item pages: addresses left, a row's number and its name.
  'components/EvidenceList.css|42px',
  'components/EvidenceList.css|16px',
  'components/EvidenceList.css|15px',
  // The same look: the name each folded panel is behind on Networks and DHCP.
  'tabs/Network.css|16px',
  // The same look: the name each folded panel is behind on DNS in Novice.
  'tabs/Dns.css|16px',
  // The same look on the reports: the headline number, and a folded section's name.
  'tabs/value/Value.css|42px',
  'components/report.css|42px',
  'components/report.css|16px',
])

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])

// Drops comments, @font-face (it names the family) and @media print (paper is
// set in points).
function screenCss(css) {
  let out = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@font-face\s*\{[^}]*\}/g, '')
  for (let at = out.indexOf('@media print'); at !== -1; at = out.indexOf('@media print')) {
    let i = out.indexOf('{', at) + 1
    for (let depth = 1; depth && i < out.length; i++) depth += out[i] === '{' ? 1 : out[i] === '}' ? -1 : 0
    out = out.slice(0, at) + out.slice(i)
  }
  return out
}

test('CSS rules take their sizes and fonts from the shared tokens', () => {
  const bad = []
  for (const file of walk(SRC).filter((f) => f.endsWith('.css'))) {
    const rel = path.relative(SRC, file)
    for (const [, prop, raw] of screenCss(fs.readFileSync(file, 'utf8')).matchAll(/(?<![-\w])(font-size|font-family|font)\s*:\s*([^;}]+)/g)) {
      const value = raw.replace('!important', '').trim()
      const ok = prop === 'font-size' ? SIZE_OK.test(value) || DISPLAY.has(`${rel}|${value}`)
        : prop === 'font-family' ? FAMILY_OK.test(value)
          : value === 'inherit'
      if (!ok) bad.push(`${rel}: ${prop}: ${value}`)
    }
  }
  assert.deepEqual(bad, [], `stray font sizes or families:\n${bad.join('\n')}`)
})

test('inline styles take their sizes and fonts from the shared tokens', () => {
  const bad = []
  for (const file of walk(SRC).filter((f) => /\.jsx?$/.test(f) && !f.endsWith('.test.js'))) {
    for (const [hit] of fs.readFileSync(file, 'utf8').matchAll(/\bfont(Size|Family)\s*:\s*(\d[\w.]*|['"](?!var\(--(text|font)-|inherit)[^'"]*['"])/g)) {
      bad.push(`${path.relative(SRC, file)}: ${hit}`)
    }
  }
  assert.deepEqual(bad, [], `stray inline font sizes or families:\n${bad.join('\n')}`)
})
