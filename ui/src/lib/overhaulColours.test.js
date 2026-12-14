import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { compile } from '@tailwindcss/node'
import postcss from 'postcss'
import { transformSync } from 'rolldown/experimental'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')

test('the selected search row and its hover fill are emitted by Tailwind', async () => {
  const source = read('../components/FilterSelect.jsx')
  const picked = source.match(/const PICKED_CLS = '([^']+)'/)[1]
  const hover = source.match(/: '(hover:bg-[^']+)'/)[1]
  const compiler = await compile(read('../index.css'), {
    base: fileURLToPath(new URL('..', import.meta.url)), onDependency() {},
  })
  const css = postcss.parse(compiler.build([picked, hover]))
  for (const name of [picked, hover]) {
    const selector = `.${name.replaceAll(':', '\\:')}${name.startsWith('hover:') ? ':hover' : ''}`
    const fills = []
    css.walkRules(selector, (rule) => rule.walkDecls('background-color', (decl) => fills.push(decl.value)))
    assert.deepEqual(fills, ['var(--color-pick-bg)'], `${name} must paint the selected-row token`)
  }
})

test('the picked problem renders one primary action and keeps the other actions readable', () => {
  // Exercise the production markup, not a copy of it.
  const source = read('../tabs/overview/Evidence.jsx').match(/export function ProblemActions[\s\S]*?\n}\n/)[0].replace('export ', '')
  const { code, errors } = transformSync('evidence.jsx', source, { jsx: { runtime: 'classic', pragma: 'element' } })
  assert.deepEqual(errors, [])
  const draw = vm.runInNewContext(`${code}\nProblemActions`, {
    encodeURIComponent,
    element: (type, props, ...children) => ({ type, props: { ...props, children } }),
  })
  const css = postcss.parse(read('../tabs/overview/Briefing.css'))
  const styleOf = (wanted) => {
    const style = {}
    css.walkRules(rule => {
      if (rule.parent.type !== 'root') return // Desktop rules; phone links are covered in Playwright.
      if (rule.selector.split(',').some(selector => selector.trim() === wanted)) rule.walkDecls(decl => { style[decl.prop] = decl.value })
    })
    return style
  }
  const problem = { key: 'a', title: 'Problem', action: 'Review', href: '#item', ask: 'Why?' }
  for (const r of [problem, { ...problem, ask: '', network: { id: 'n' } }]) {
    const links = draw({ r }).props.children.filter(Boolean)
    assert.ok(links.every(link => link.type === 'a'))
    assert.equal(links.length, 2, 'the problem keeps its own action and its second link')
    assert.deepEqual(links.map(link => link.props.className === 'br-btn'), [true, false], 'only the first is filled')
    assert.equal(links[0].props.href, r.href)
  }
  const filled = styleOf('.br a.br-btn')
  assert.equal(filled.color, 'var(--color-on-accent)')
  assert.equal(filled.background, 'var(--color-accent)')
  const quiet = styleOf('.br .item-actions a:not(.br-btn)')
  assert.equal(quiet.color, 'var(--color-link)')
  assert.equal(quiet['text-decoration'], 'underline')
  const morning = styleOf('.br a.br-morning')
  assert.equal(morning.color, 'var(--color-txt)')
  assert.equal(morning.background, 'var(--color-card)')
})
