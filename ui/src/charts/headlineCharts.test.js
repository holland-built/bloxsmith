import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import * as layout from './chartLayout.js'
import * as list from './chartList.js'

const render = (file, name, props) => {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { code, errors } = transformSync(file, source.replace(/^import .*\n/gm, '').replace(/export default /g, ''), { jsx: { runtime: 'classic', pragma: 'element' } })
  assert.deepEqual(errors, [])
  return vm.runInNewContext(`${code}\n${name}(props)`, { ...layout, ...list, props, Tip: 'tip', NoChartData: 'empty',
    React: { Fragment: 'fragment' }, element: (type, props, ...children) => ({ type, props: { ...props, children } }),
  })
}
const nodes = (tree, test) => Array.isArray(tree) ? tree.flatMap(item => nodes(item, test)) : !tree?.props ? [] : [...(test(tree) ? [tree] : []), ...nodes(tree.props.children, test)]
const cls = name => tree => tree.props.className === name

test('stateRows scale to the total, print shared percentages and keep quiet states gray', () => {
  const data = [['Not online', 337, 'crit'], ['Review', 19, 'warn'], ['Active', 141, 'ok'], ['Unknown', 12, 'unknown'], ['Other', 42, 'other']].map(([name, value, state]) => ({ name, value, state }))
  const draw = data => render('StateRows.jsx', 'StateRows', { type: 'stateRows', label: 'Hosts', data, unit: 'hosts' })
  const tree = draw(data)
  const marks = nodes(tree, cls('chart-sideways-mark'))
  assert.deepEqual(marks.map(mark => parseFloat(mark.props.style.width)), data.map(row => row.value / 551 * 100))
  assert.deepEqual(nodes(tree, cls('chart-state-percent')).map(node => node.props.children.join('')), layout.statePercentages(data).map(p => `${p}%`))
  assert.deepEqual(marks.map(mark => mark.props.style.background), data.map(row => list.rowColour(row, 'stateRows')))
  assert.equal(nodes(draw([]), tree => tree.type === 'empty').length, 1)
  const negative = draw([{ name: 'Bad', value: -1, state: 'crit' }])
  assert.equal(nodes(negative, tree => tree.type === 'empty')[0].props.text, 'Parts include negative values')
  assert.equal(nodes(negative, cls('chart-sideways-mark')).length, 0)
  assert.equal(nodes(draw([{ name: 'None', value: 0 }]), cls('chart-sideways-mark')).length, 0)
})

test('shareBar draws the actual share and leaves zero empty', () => {
  const draw = (value, total = 79) => render('ShareBar.jsx', 'ShareBar', { label: 'Services down', data: [{ name: 'Down', value, total, state: 'crit' }] })
  const tree = draw(14)
  assert.equal(parseFloat(nodes(tree, cls('chart-share-fill'))[0].props.style.width), 14 / 79 * 100)
  assert.match(tree.props['aria-description'], /14 of 79/)
  assert.equal(nodes(draw(0), cls('chart-share-fill')).length, 0)
  assert.equal(draw(null), null)
  assert.equal(draw(-1), null)
  assert.equal(draw(1, null), null)
})

test('trendLine breaks at null, centers flat data, draws one dot for one reading and nothing for empty data', () => {
  const draw = values => render('TrendLine.jsx', 'TrendLine', { label: 'DNS queries', data: values.map((value, i) => ({ name: `Hour ${i}`, value })) })
  const tree = draw([10, 12, null, 7, 8])
  const paths = nodes(tree, node => node.type === 'path')
  assert.equal(paths.length, 1)
  assert.equal((paths[0].props.d.match(/M/g) ?? []).length, 2)
  assert.equal(tree.props.role, 'img')
  assert.match(tree.props['aria-description'], /Hour 2 No data/)
  const flat = draw([5, 5, 5])
  assert.equal(nodes(flat, node => node.type === 'path')[0].props.d, 'M0 15 L50 15 L100 15')
  const one = draw([5])
  assert.equal(nodes(one, node => node.type === 'path').length, 0)
  assert.equal(nodes(one, cls('chart-trend-dot')).length, 1)
  assert.equal(nodes(one, node => node.type === 'circle').length, 0, 'the round HTML dot is outside the stretched SVG')
  assert.equal(draw([]), null)
  assert.equal(draw([null, null]), null)
})
