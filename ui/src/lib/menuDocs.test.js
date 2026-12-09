import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { movedAddress } from './automateJobs.js'
import * as help from './panelHelp.js'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const app = read('../App.jsx')
// Read the literal list without mounting the app or making API requests.
const groups = Function(`return ${app.match(/(?:export )?const GROUPS = (\[[\s\S]*?\n\])/)[1]}`)()
const tabs = [...app.match(/(?:export )?const TABS = \[([\s\S]*?)\n\]/)[1].matchAll(/\{ id: '([^']+)', label: '([^']+)'/g)].map(([, id, label]) => ({ id, label }))
const docs = read('../../../docs/TABS.md')
const sections = [...docs.matchAll(/^## (.+)\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)]

test('the menu has Dashboard, Automate and Demo, with every page grouped exactly once', () => {
  assert.deepEqual(groups.map((g) => g.label), ['Dashboard', 'Automate', 'Demo'])
  const ids = groups.flatMap((g) => g.tabIds)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(ids.toSorted(), tabs.map((t) => t.id).toSorted())
})

test('existing page addresses still reach a page and old job links keep their answers', () => {
  for (const id of ['overview', 'daily', 'best-practices', 'value', 'visibility', 'network', 'dns', 'security', 'infra', 'assets', 'incidents', 'audit', 'changes', 'automate', 'drift', 'lists', 'protected-names', 'protected-demo', 'made', 'demo', 'lab', 'ai', 'chart']) {
    assert.ok(tabs.some((t) => t.id === id), id)
  }
  assert.equal(movedAddress('#selfservice?space=one'), '#automate?job=ip&space=one')
  assert.equal(movedAddress('#provision?space=one'), '#automate?job=network&space=one&more=1')
  assert.equal(movedAddress('#editor?type=subnet&id=one'), '#automate?job=edit&type=subnet&id=one')
  assert.ok(tabs.some((t) => t.id === 'demo-data'))
})

test('every page has a Help heading with exactly the menu name', () => {
  assert.deepEqual(sections.map((s) => s[1]).toSorted(), tabs.map((t) => t.label).toSorted())
})

test('every page section starts with the three about lines and includes steps', () => {
  for (const [, name, body] of sections) {
    assert.match(body.trim(), /^What it is for: .+\nWhen to use it: .+\nWhat it can change: (Read only|Changes your Infoblox)\./, name)
    assert.match(body, /### How do I[^\n]*\n\n1\. /, name)
  }
})

test('Security and Incidents warn that their buttons can change Infoblox', () => {
  for (const name of ['Security', 'Incidents']) {
    assert.match(sections.find((s) => s[1] === name)?.[2] || '', /What it can change: Changes your Infoblox\./)
  }
})

test('the about block reads the same three lines as Help, with no text from the next page', () => {
  assert.equal(typeof help.pageAbout, 'function')
  for (const { label } of tabs) {
    const about = help.pageAbout(docs, label)
    assert.ok(about, label)
    assert.equal(about.length, 3, label)
    assert.ok(about.every((line) => line.text.length > 0), label)
    assert.equal(about[2].label, 'What it can change')
  }
  assert.equal(help.pageAbout(docs, 'A missing page'), null)
})


test('disabled demo routes use the same switch for access and the explanation', () => {
  assert.match(app, /offNames\(PAGE_GROUPS\[TABS\.find\(\(t\) => t\.id === tab\)\?\.gate \|\| tab\]\)/)
})

test('the about marker stays on one line and includes an icon as well as words', () => {
  const about = read('../components/AboutPage.jsx')
  assert.match(about, /whitespace-nowrap/)
  assert.match(about, /<svg aria-hidden="true"/)
  assert.match(about, /Changes your Infoblox/)
  assert.match(about, /Read only/)
})


test('the requested messages give a plain result or a next step', () => {
  assert.ok(read('../tabs/Incidents.jsx').includes('Nothing needs attention right now.'))
  assert.ok(!read('../tabs/Incidents.jsx').includes("error: 'operator required'"))
  assert.ok(read('../tabs/Security.jsx').includes('Settings &gt; Integrations &gt; Axur (brand protection)'))
  assert.ok(read('../tabs/Network.jsx').includes('Infoblox has not reported how full these networks are.'))
})
