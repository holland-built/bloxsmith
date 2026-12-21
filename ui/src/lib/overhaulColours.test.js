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

test("an opened problem offers its own page and the AI as links, and never a link into a part that is off", () => {
  // Exercise the production markup, not a copy of it.
  const source = read('../tabs/overview/Evidence.jsx').match(/export function ProblemActions[\s\S]*?\n}\n/)[0].replace('export ', '')
  const { code, errors } = transformSync('evidence.jsx', source, { jsx: { runtime: 'classic', pragma: 'element' } })
  assert.deepEqual(errors, [])
  const draw = (on, r) => vm.runInNewContext(`${code}\nProblemActions`, {
    encodeURIComponent, useGroups: () => ({}), linkOn: () => on,
    element: (type, props, ...children) => ({ type, props: { ...props, children } }),
  })({ r }).props.children.filter(Boolean)
  const problem = { key: 'a', title: 'Problem', action: 'Review', href: '#item', ask: 'Why?' }
  assert.deepEqual(draw(true, problem).map(link => [link.type, link.props.href]), [['a', '#item'], ['a', '#ai?q=Why%3F']])
  assert.deepEqual(draw(false, problem).map(link => link.type), ['span', 'a'])
  // No dark button on the page: they are links, in the one link colour.
  const css = postcss.parse(read('../tabs/overview/Briefing.css'))
  const colours = []
  css.walkRules(rule => { if (rule.selector.startsWith('.ov-more :is(a, button)')) rule.walkDecls('color', decl => colours.push(decl.value)) })
  assert.deepEqual(colours, ['var(--color-link)'])
})
