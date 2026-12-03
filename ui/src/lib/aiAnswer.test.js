// Run with: npm test  (node --test, no test framework dependency)
//
// The chat box used to print the answer as plain text, so the bold and the
// table the model now writes (rule 12, go/internal/ai/schema.go) showed up as
// ** and | characters. These pin how the answer is read into blocks.
import assert from 'node:assert/strict'
import test from 'node:test'
import { answerBlocks, tableExport } from './aiAnswer.js'

const ANSWER = [
  '**Found 1 network list and 5 hosts.**',
  '| Item | Answer |',
  '|---|---|',
  '| Network list | **example-home** |',
  '| Hosts | **fi, uddi** |',
  '- Subnets not checked',
  '- Policy not checked',
].join('\n')

test('a bold line, a table and bullets come out as three blocks', () => {
  const b = answerBlocks(ANSWER)
  assert.deepEqual(b.map((x) => x.type), ['para', 'table', 'ul'])
  assert.equal(b[0].text, '**Found 1 network list and 5 hosts.**')
  assert.deepEqual(b[1].head, ['Item', 'Answer'])
  assert.deepEqual(b[1].body, [['Network list', '**example-home**'], ['Hosts', '**fi, uddi**']])
  assert.deepEqual(b[2].items, ['Subnets not checked', 'Policy not checked'])
})

test('single line breaks stay separate lines, not one run-on paragraph', () => {
  const b = answerBlocks('First line.\nSecond line.')
  assert.deepEqual(b.map((x) => x.text), ['First line.', 'Second line.'])
})

test('old-style • bullets still show as a list', () => {
  const b = answerBlocks('Hosts:\n• fi\n• uddi')
  assert.deepEqual(b.map((x) => x.type), ['para', 'ul'])
  assert.deepEqual(b[1].items, ['fi', 'uddi'])
})

// An answer's table can be saved as CSV or JSON: the words the screen shows,
// not the markdown behind them.
test('a table exports as CSV and JSON with the words the screen shows', () => {
  const [, table] = answerBlocks([
    '**Found 2 sites.**',
    '| Site | **Hosts** | Note |',
    '|---|---|---|',
    '| `hq-1` | 1,607+ | Couldn\'t check |',
    '| **Total** | 82% | see [the docs](https://example.com), "quoted" |',
  ].join('\n'))
  assert.equal(table.type, 'table')
  const { csv, json } = tableExport(table)
  assert.equal(csv, 'Site,Hosts,Note\r\nhq-1,"1,607+",Couldn\'t check\r\nTotal,82%,"see the docs, ""quoted"""\r\n')
  assert.deepEqual(JSON.parse(json), [
    { Site: 'hq-1', Hosts: '1,607+', Note: "Couldn't check" },
    { Site: 'Total', Hosts: '82%', Note: 'see the docs, "quoted"' },
  ])
})

test('an exported table keeps every column when headers are blank or repeated, and short rows fill in', () => {
  const { json } = tableExport({ type: 'table', head: ['Name', '', 'Name'], body: [['a', 'b', 'c'], ['d']] })
  assert.deepEqual(JSON.parse(json), [
    { Name: 'a', 'Column 2': 'b', 'Name (2)': 'c' },
    { Name: 'd', 'Column 2': '', 'Name (2)': '' },
  ])
})

test('a cell a spreadsheet would run as a formula is saved as text', () => {
  const { csv } = tableExport({ type: 'table', head: ['Host'], body: [['=HYPERLINK("x")']] })
  assert.equal(csv, 'Host\r\n"\'=HYPERLINK(""x"")"\r\n')
})

test('column names never collide, whatever the headers say', () => {
  const { json } = tableExport({ type: 'table', head: ['Name', 'Name', 'Name (2)', '', 'Column 4', 'constructor', '__proto__'], body: [['a', 'b', 'c', 'd', 'e', 'f', 'g']] })
  const [row] = JSON.parse(json)
  assert.deepEqual(Object.values(row), ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  assert.equal(new Set(Object.keys(row)).size, 7)
})

test('a row wider than its header keeps every cell, and a header-only table is an empty list', () => {
  const wide = tableExport({ type: 'table', head: ['A'], body: [['1', '2']] })
  assert.equal(wide.csv, 'A,\r\n1,2\r\n')
  const empty = tableExport({ type: 'table', head: ['A', 'B'], body: [] })
  assert.equal(empty.csv, 'A,B\r\n')
  assert.deepEqual(JSON.parse(empty.json), [])
})

test('the CSV keeps the headings as shown; only JSON needs them unique', () => {
  const { csv } = tableExport({ type: 'table', head: ['Name', '', 'Name', '+sum'], body: [['a', 'b', 'c', 'd']] })
  assert.equal(csv, "Name,,Name,'+sum\r\na,b,c,d\r\n")
})

test('JSON keeps the columns in the order shown, even when they are years', () => {
  const { json } = tableExport({ type: 'table', head: ['Site', '2026', '2025'], body: [['hq', '5', '3']] })
  assert.deepEqual(json.match(/"[^"]+":/g), ['"Site":', '"2026":', '"2025":'])
  assert.deepEqual(JSON.parse(json), [{ Site: 'hq', 2026: '5', 2025: '3' }])
})
