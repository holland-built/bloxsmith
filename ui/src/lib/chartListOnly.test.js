// Run with: npm test
//
// Every chart in Bloxsmith draws from one approved list (charts/chartList.js).
// A page says what it is showing; the list decides the colours, size, legend
// and numbers. This file fails when a page goes around the list.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// What a page may tell a chart. Nothing here is about looks.
const FACTS = ['key', 'type', 'label', 'data', 'unit', 'tickFormat', 'barHref', 'series', 'total', 'totalLabel', 'orientation']
// The colour a person picked for their own chart, and the direction told back to
// Build a chart's Show as buttons.
const SAVED_PICK = { 'components/ChartView.jsx': ['firstColour', 'onSideways'] }

/** The whole opening tag at `start`, stepping over {…} so an arrow's ">" does not end it. */
function tagAt(source, start) {
  let depth = 0
  let quote = ''
  for (let i = start; i < source.length; i++) {
    if (depth === 0 && quote) { if (source[i] === quote) quote = '' }
    else if (depth === 0 && (source[i] === '"' || source[i] === "'")) quote = source[i]
    else if (source[i] === '{') depth++
    else if (source[i] === '}') depth--
    else if (depth === 0 && source[i] === '>') return source.slice(start, i + 1)
  }
  return source.slice(start)
}

/** The tag's attribute names, with every {…} and "…" value taken out first. */
function attributes(tag) {
  let depth = 0
  let flat = ''
  for (const c of tag) {
    if (c === '{') { if (depth === 0) flat += '{'; depth++ } else if (c === '}') { depth--; if (depth === 0) flat += '}' } else if (depth === 0) flat += c
  }
  const bare = flat.replace(/"[^"]*"|'[^']*'/g, '""').replace(/^<[\w.]+/, '')
  return { names: [...bare.matchAll(/([\w-]+)(?==|\s|\/|>)/g)].map(m => m[1]), spread: /(?:^|\s)\{\}/.test(bare) }
}

export function problems(file, text) {
  const found = []
  if (file.startsWith('charts/')) return found
  // Imports are read from the raw text: taking comments out first could take an
  // import with them when a string holds "/*".
  const from = /(?:\bfrom|\bimport)\s*\(?\s*['"`]([^'"`]+)['"`]/g
  const imports = [...text.matchAll(from)].map(m => m[1])
  if (imports.some(i => /^recharts(\/|$)/.test(i))) found.push('imports Recharts directly')
  if (file === 'components/Chart.jsx') return found
  for (const i of imports) {
    const part = /charts\/(\w+)(?:\.jsx?)?$/.exec(i)?.[1]
    if (part && !['chartList', 'unfinished'].includes(part)) found.push(`imports the drawing ${part} instead of Chart`)
  }
  const named = /import\s+(\w+)[^;\n]*from\s*['"][^'"]*\/Chart(?:\.jsx)?['"]/.exec(text)?.[1]
  if (named && named !== 'Chart') found.push(`calls Chart ${named}, which hides it from this check`)
  if (/createElement\(\s*Chart\b/.test(text)) found.push('draws Chart without a tag, which hides it from this check')
  const source = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  if (/<\w+\b[^<>]*(?:\b(?:height|maxHeight)\s*:|["'\s]h-[[\d]|\bmax-h-|fill-)[^<>]*>\s*(?:\{[^{}<>]*)?<Chart[\s/]/.test(source)) found.push('wraps a chart in its own height or fill')
  for (const m of source.matchAll(/<Chart(?=[\s/>])/g)) {
    const { names, spread } = attributes(tagAt(source, m.index))
    if (spread) found.push('spreads props onto Chart, which hides what it sets')
    const allowed = [...FACTS, ...(SAVED_PICK[file] ?? [])]
    for (const name of names) if (!allowed.includes(name)) found.push(`sets ${name} on a chart`)
  }
  // One top-level function at a time: a page's other panels may size their own boxes.
  for (const part of source.split(/^(?=(?:export )?(?:default )?function )/m)) {
    if (!/<Chart(?:View)?[\s/>]/.test(part)) continue
    if (/<Skeleton\b[^>]*(?:\bh=|["'\s]h-)/.test(part)) found.push('types a loading height beside a chart; use ChartLoading')
    if (/<WhenNear\b[^>]*\bh=(?!\{chartType\()/.test(part)) found.push('types a waiting height around a chart')
    if (/\{[^{}]*\bvalue\b[^{}]*\bcolou?r\s*:|\{[^{}]*\bcolou?r\s*:[^{}]*\bvalue\b/.test(part)) found.push('puts a colour in a chart row')
  }
  return found
}

test('no page sets a chart colour, height or legend, or goes around the chart list', () => {
  const files = fs.readdirSync(SRC, { recursive: true }).filter(f => /\.jsx?$/.test(f) && !f.endsWith('.test.js'))
  assert.ok(files.some(f => /<Chart[\s/>]/.test(fs.readFileSync(path.join(SRC, f), 'utf8'))), 'found no charts at all, so this check is looking in the wrong place')
  const bad = files.flatMap(f => problems(f.split(path.sep).join('/'), fs.readFileSync(path.join(SRC, f), 'utf8')).map(p => `${f}: ${p}`))
  assert.deepEqual(bad, [], `Use <Chart type="…"> and change looks only in charts/chartList.js:\n  ${bad.join('\n  ')}`)
})

// Each way around the list, planted, so a hole in the check shows up here.
for (const [why, code] of [
  ['a height', '<Chart type="bars" data={rows} height={180} />'],
  ['a colour', '<Chart type="bars" data={rows} fill="#0071E3" />'],
  ['a colour after an arrow function', '<Chart tickFormat={(v) => v > 1} type="bars" color={c} />'],
  ['a saved colour on an ordinary page', '<Chart type="bars" firstColour={2} />'],
  ['a spread', '<Chart type="bars" {...looks} />'],
  ['a legend', '<Chart type="ring" legend />'],
  ['Recharts', "import { Bar } from 'recharts'"],
  ['Recharts, loaded late', "const R = lazy(() => import('recharts'))"],
  ['a drawing', "const B = lazy(() => import('../charts/CategoryBars.jsx'))"],
  ['a drawing, with no file ending', "const B = lazy(() => import('../charts/CategoryBars'))"],
  ['Recharts in backticks', 'const R = lazy(() => import(`recharts`))'],
  ['Recharts under a string that looks like a comment', "const a = 'image/*'\nimport { Bar } from 'recharts'\nconst b = '*/'"],
  ['Chart under another name', "import BarsChart from '../components/Chart.jsx'\nconst P = () => <BarsChart firstColour={3} />"],
  ['Chart without a tag', 'createElement(Chart, { firstColour: 3 })'],
  ['a box of its own height', '<div style={{ height: 150 }}><Chart type="bars" /></div>'],
  ['a tallest height', '<div style={{ maxHeight: 150 }}>{ok && <Chart type="bars" />}</div>'],
  ['a loading height', 'function P() { return wait ? <Skeleton h={180} /> : <Chart type="bars" /> }'],
  ['a waiting height', 'function P() { return <WhenNear h={230}><Chart type="area" /></WhenNear> }'],
  ['a waiting height kept in a name', 'function P() { return <WhenNear h={H}><Chart type="area" /></WhenNear> }'],
  ['a loading height in a class', 'function P() { return wait ? <Skeleton className="h-40" /> : <Chart type="bars" /> }'],
  ['a colour in the rows', "function P() { const d = [{ name: 'a', value: 1, color: 'red' }]; return <Chart type=\"bars\" data={d} /> }"],
]) test(`the check catches ${why}`, () => assert.notDeepEqual(problems('tabs/Page.jsx', code), []))

test('the check accepts a page that only gives facts', () => {
  assert.deepEqual(problems('tabs/Page.jsx', [
    "import Chart, { ChartLoading } from '../components/Chart.jsx'",
    'function P() { return wait ? <ChartLoading type="bars" /> : <Chart type="bars" label="Networks > 90%" data={[{ name: \'a\', value: 1, state: \'ok\' }]} unit="subnets" tickFormat={(v) => v > 1} barHref={open} /> }',
    'function Roomy() { return <div className="min-h-0"><Chart type="bars" /></div> }',
    'function Other() { return <Skeleton h={120} /> }',
  ].join('\n')), [])
})
