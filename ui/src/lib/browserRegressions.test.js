import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rowColour } from '../charts/chartList.js'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const css = read('../index.css').replace(/\/\*[\s\S]*?\*\//g, '')
const lightAt = css.indexOf(':root[data-theme="light"] {')
const props = (s) => Object.fromEntries([...s.matchAll(/(--[\w-]+):\s*([^;{}]+);/g)].map(([, k, v]) => [k, v.trim()]))
const dark = props(css.slice(0, lightAt))
const light = { ...dark, ...props(css.slice(lightAt, css.indexOf('\n}', lightAt))) }
const rgb = (value, tokens) => value.startsWith('var(') ? rgb(tokens[value.slice(4, -1)], tokens) : value.match(/[\da-f]{2}/gi).map(v => parseInt(v, 16))
const mix = (fg, bg, alpha) => fg.map((v, i) => v * alpha + bg[i] * (1 - alpha))
const ratio = (fg, bg) => {
  const lum = (c) => c.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [.2126, .7152, .0722][i], 0)
  const [a, b] = [lum(fg), lum(bg)].sort((a, b) => b - a)
  return (a + .05) / (b + .05)
}
for (const [theme, tokens] of [['light', light], ['dark', dark]]) {
  test(`${theme}: selected search rows keep both their label and note at 4.5:1`, () => {
    const selected = read('../components/FilterSelect.jsx').match(/const PICKED_CLS = '([^']+)'/)[1]
    const background = selected === 'bg-pick-bg' ? rgb(tokens['--color-pick-bg'], tokens)
      : mix(rgb(tokens['--color-accent'], tokens), rgb(tokens['--color-line'], tokens), theme === 'light' ? .18 : .32)
    for (const name of ['--color-field-txt', '--color-muted']) {
      const measured = ratio(rgb(tokens[name], tokens), background)
      assert.ok(measured >= 4.5, `${name} on selected row: ${measured.toFixed(3)}:1`)
    }
  })
  for (const file of ['Network.jsx', 'Infra.jsx']) {
    test(`${theme}: ${file} healthy chart fill reaches 3:1 on the card`, () => {
      const source = read(`../tabs/${file}`)
      if (file === 'Infra.jsx') {
        assert.match(source, /Active: 'ok'/)
        assert.match(source, /state: stateMap\[key\]/)
        assert.match(source, /type="stateRing"/)
        assert.equal(rowColour({ state: 'ok' }, 'stateRing'), 'var(--color-status-success-quiet)')
      } else {
        assert.match(source, /<Chart type="stateBars"/)
        assert.match(source, /state: b\.key/)
        assert.match(read('../charts/chartList.js'), /ok: 'var\(--color-status-success-quiet\)'/)
      }
      const quiet = tokens['--color-status-success-quiet'].match(/^color-mix\(in srgb, var\(--color-ok\) (\d+)%, transparent\)$/)
      assert.ok(quiet, 'quiet healthy marks must derive from the healthy green token')
      const alpha = Number(quiet[1]) / 100
      assert.ok(alpha > 0 && alpha < 1, 'healthy marks must be paler than full green')
      const card = rgb(tokens['--color-card'], tokens)
      const measured = ratio(mix(rgb(tokens['--color-ok'], tokens), card, alpha), card)
      assert.ok(measured >= 3, `healthy fill: ${measured.toFixed(3)}:1`)
    })
  }
}
test('page introductions do not eagerly load the optional panel help chunk', () => {
  assert.doesNotMatch(read('../components/AboutPage.jsx'), /import .* from ['"].*panelHelp\.js['"]/, 'a failed optional help download must not prevent the page from opening')
})

test('full address and DNS forms keep Apply off for a read-only account', async () => {
  const { runInNewContext } = await import('node:vm')
  const source = read('../tabs/SelfService.jsx')
  for (const name of ['AllocatePanel', 'DnsPanel']) {
    const section = source.slice(source.indexOf(`export function ${name}`))
    const object = section.match(/const applyProps = (\{[\s\S]*?\n  \})/)[1]
    let writes = 0
    const scope = {
      ro: true, flow: { runApply: () => { writes++ } }, target: 'subnet', space: 'space', dnsIncomplete: false,
      device: false, macOk: true, subnetsApi: {}, subnets: [], block: '', want: 1, name: 'printer', zone: 'zone', mac: '',
      zoneId: 'zone', value: '10.0.0.1', owner: 'printer', ptr: false, plan: { lines: [] }, body: () => ({}),
      changesLabel: () => 'Apply', tickedCount: () => 1,
    }
    const props = runInNewContext(`(${object})`, scope)
    assert.equal(props.applyDisabled, true, `${name} must show Apply as disabled`)
    props.onApply()
    assert.equal(writes, 0, `${name} must reject a direct Apply call too`)
  }
})

test('chat height follows the actual title position and leaves room below the card', async () => {
  const chat = await import('./aiChat.js')
  assert.equal(chat.fitChatHeight(900, 318, 18), 548)
  assert.equal(chat.fitChatHeight(900, 212, 18), 654)
  assert.equal(chat.fitChatHeight(844, 400, 24), 404)
})


test('chat keeps 240px for answers when the examples consume the remaining window', async () => {
  const { fitChatHeight } = await import('./aiChat.js')
  assert.equal(fitChatHeight(720, 300, 18, 400), 640)
  assert.equal(fitChatHeight(900, 300, 18, 400), 640)
  assert.equal(fitChatHeight(1200, 300, 18, 400), 866)
})

test('a late wizard mount cannot take focus out of Help', async () => {
  const { focusPageHeading } = await import('./focusTrap.js')
  let focused = 'Help'
  let modal = true
  const heading = { ownerDocument: { querySelector: () => modal ? {} : null }, focus: () => { focused = 'Where' } }
  focusPageHeading(heading)
  assert.equal(focused, 'Help')
  modal = false
  focusPageHeading(heading)
  assert.equal(focused, 'Where')
  assert.equal(heading.tabIndex, -1)
})
