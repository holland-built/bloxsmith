// Source guards for the picked house look; rendered layout is checked in tests/.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONTROL_HELP } from './controlHelp.js'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8')
const ui = read('components/ui.jsx')
const css = read('index.css')
const dark = css.match(/@theme\s*\{([^}]+)\}/)?.[1] ?? ''
const light = css.match(/:root\[data-theme="light"\]\s*\{([^}]+)\}/)?.[1] ?? ''

test('light row hovers use the picked solid fill', () => {
  assert.match(light, /--color-fill-row-hover:\s*#F2F2F2;/i)
})

test('dark row hovers retain the quiet fill colour', () => {
  const quiet = dark.match(/--color-fill-quiet:\s*(#[\da-f]{6});/i)?.[1]
  const hover = dark.match(/--color-fill-row-hover:\s*(#[\da-f]{6});/i)?.[1]
  assert.ok(quiet, 'missing dark quiet fill in @theme')
  assert.equal(hover, quiet)
})

test('quiet and other hover fill roles use the picked colours', () => {
  for (const [block, quiet, hover] of [[dark, '#1A1A1A', '#1F1F1F'], [light, '#F2F2F2', '#EBEBEB']]) {
    assert.ok(block.includes(`--color-fill-quiet: ${quiet};`))
    assert.ok(block.includes(`--color-fill-hover: ${hover};`))
  }
})

test('KPI hover uses the solid row fill only on hover-capable pointers', () => {
  assert.match(css, /@media\s*\(hover:\s*hover\)\s*\{\s*\.kpi-tile:hover\s*\{\s*background:\s*var\(--color-fill-row-hover\);?\s*\}\s*\}/)
})

function classesAfter(marker) {
  const start = ui.indexOf(marker)
  assert.ok(start >= 0, `missing control: ${marker}`)
  const match = ui.slice(start).match(/className=(?:"([^"]+)"|\{`([\s\S]*?)`\})/)
  assert.ok(match, `missing classes: ${marker}`)
  return match[1] ?? match[2]
}

const secondary = [
  ['Arrange panels', () => classesAfter('data-layout-arrange=""')],
  ['Arrange row actions', () => read('components/ArrangeDialog.jsx').match(/const rowBtn =\s*'([^']+)'/)?.[1]],
  ['Show anyway', () => classesAfter('aria-label={`Show anyway:')],
]
for (const [name, getClasses] of secondary) {
  test(`${name} has a quiet card fill and the border token`, () => {
    const classes = getClasses()
    assert.ok(classes, `missing ${name}`)
    for (const token of ['bg-card', 'border', 'border-border']) {
      assert.ok(classes.split(/\s+/).includes(token), `${name} is missing ${token}`)
    }
    assert.doesNotMatch(classes, /\bbg-(?:field|accent)\b/)
  })
}

// The picked preview (B1) keeps Astryx's own secondary: a quiet fill, no border.
// The plain stand-in shown while Astryx loads uses the same fill.
test('Try again uses the shared button in the picked secondary look', () => {
  assert.match(ui, /<Button onClick=\{onRetry\} label="Try again" \/>/)
  const button = read('components/ax/Button.css')
  assert.doesNotMatch(button, /\.ax-button\[data-variant="secondary"\]/)
  const plain = button.match(/\.ax-button-plain\s*\{([^}]+)\}/)?.[1]
  assert.ok(plain, 'missing the plain stand-in styling')
  assert.match(plain, /background-color:\s*var\(--color-neutral\)/)
  assert.match(plain, /border:\s*1px solid transparent/)
})

for (const marker of ['data-panel-menu-toggle=""', 'data-panel-help-toggle=""']) {
  test(`${marker} is a ghost control with a visible hover state`, () => {
    const classes = classesAfter(marker)
    assert.match(classes, /\bborder-transparent\b/)
    assert.match(classes, /\bhover:bg-fill-row-hover\b/)
    assert.doesNotMatch(classes, /\bborder-(?:border|accent)(?:-hover)?\b/)
  })
}

for (const file of ['components/ui.jsx', 'components/DocsPanel.jsx', 'components/TenantManager.jsx', 'components/DataTable.jsx', 'tabs/Ai.jsx']) {
  test(`${file}: button and link labels have no arrow characters`, () => {
    const controls = [...read(file).matchAll(/<(?:button|a)\b[\s\S]*?<\/(?:button|a)>/g)]
    assert.ok(controls.length > 0, `${file}: no controls scanned`)
    for (const [control] of controls) {
      assert.doesNotMatch(control, /[\u2190-\u21ff\u2794\u279c\u27f0-\u27ff]/)
    }
  })
}

test('Settings names the computer-following choice Auto', () => {
  const settings = read('components/TenantManager.jsx')
  assert.match(settings, /Light · Auto · Dark/)
  assert.doesNotMatch(settings, /Light · System · Dark/)
})

test('theme help explains Auto with the same name as the control', () => {
  assert.match(CONTROL_HELP.theme.what, /Light, Auto, or Dark/)
  assert.match(CONTROL_HELP.theme.what, /Auto follows your computer/)
  assert.doesNotMatch(CONTROL_HELP.theme.what, /\bSystem\b/)
})

const files = fs.readdirSync(SRC, { recursive: true }).filter((file) => /\.(?:css|jsx|js)$/.test(file) && !file.endsWith('.test.js'))
test('row hovers never borrow the quiet fill or add opacity modifiers', () => {
  const hits = files.filter((file) => /hover:bg-fill-(?:quiet\b|row-hover\/)/.test(read(file)))
  assert.deepEqual(hits, [])
})

test('retired blue fills do not remain in UI source', () => {
  const hits = files.filter((file) => /#(?:3871dc|3d71d9|7b96ff|3e63dd|e8f1fc)\b/i.test(read(file)))
  assert.deepEqual(hits, [])
})

test('Visibility uses the neutral selected fill', () => {
  assert.match(read('tabs/visibility/Visibility.css'), /\.vis-tile\.on\s*\{\s*background: var\(--color-fill-quiet\)/)
})

test('tab styles no longer hard-code 8px or 9px corners', () => {
  const css = files.filter((file) => file.startsWith('tabs/') && file.endsWith('.css'))
  assert.ok(css.length > 5, 'no tab styles scanned')
  for (const file of css) assert.doesNotMatch(read(file), /border(?:-[a-z]+)*-radius\s*:[^;}]*\b[89](?:\.0)?px\b/, file)
})

for (const file of ['components/DossierPage.jsx', 'components/DossierPanel.jsx', 'components/Palette.jsx', 'tabs/Incidents.jsx', 'tabs/Drift.jsx']) {
  test(`${file}: small labels keep their written case`, () => {
    assert.doesNotMatch(read(file), /\buppercase\b|text-transform:\s*uppercase|textTransform:\s*['"]uppercase['"]/)
  })
}
