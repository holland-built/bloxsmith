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

test('the briefing renders one primary action and keeps the other actions readable', () => {
  // Exercise the production list markup with several problems, not a copy of it.
  const fragment = read('../tabs/overview/Briefing.jsx').match(/<ol className="br-list">[\s\S]*?<\/ol>/)[0]
  const { code, errors } = transformSync('briefing.jsx', `const render = () => (${fragment})`, {
    jsx: { runtime: 'classic', pragma: 'element' },
  })
  assert.deepEqual(errors, [])
  const problems = [1, 2, 3].map(n => ({ key: String(n), title: `Problem ${n}`, action: 'Review', href: `#item-${n}`, sev: 'warn' }))
  const tree = vm.runInNewContext(`${code}\nrender()`, {
    problems, Mark: 'mark', Tip: 'tip', tipFor: () => '',
    element: (type, props, ...children) => ({ type, props: { ...props, children } }),
  })
  const links = tree.props.children[0].map(row => row.props.children.find(node => node.type === 'a'))
  assert.equal(links.filter(link => link.props.className === 'br-btn').length, 1, 'only the first problem gets a filled primary action')
  assert.equal(links.length, problems.length, 'every problem keeps its action')
  const css = postcss.parse(read('../tabs/overview/Briefing.css'))
  for (const [i, link] of links.entries()) {
    assert.equal(link.props.href, problems[i].href)
    const style = {}
    css.walkRules(rule => {
      if (rule.parent.type !== 'root') return // Desktop rules; phone links are covered in Playwright.
      if (rule.selector.split(',').some(selector => selector.trim() === `.br a.${link.props.className}`)) {
        rule.walkDecls(decl => { style[decl.prop] = decl.value })
      }
      if (i > 0 && rule.selector === `.br-list li + li a.${link.props.className}`) {
        rule.walkDecls(decl => { style[decl.prop] = decl.value })
      }
    })
    assert.equal(style.color, i === 0 ? 'var(--color-on-accent)' : 'var(--color-txt)')
    assert.equal(style.background, i === 0 ? 'var(--color-accent)' : 'var(--color-accent-muted)')
  }
})
