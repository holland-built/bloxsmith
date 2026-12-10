import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { movedAddress } from './automateJobs.js'
import { navPages } from './navPages.js'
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
  for (const id of ['overview', 'daily', 'best-practices', 'health-report', 'value', 'visibility', 'network', 'dns', 'security', 'infra', 'assets', 'incidents', 'audit', 'changes', 'automate', 'drift', 'lists', 'protected-names', 'protected-demo', 'made', 'demo', 'lab', 'ai', 'chart']) {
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

test('the visible menu has the picked order and Dashboard subheadings', () => {
  const hidden = new Set([...app.matchAll(/\{ id: '([^']+)'[^\n]+hidden: true/g)].map((m) => m[1]))
  assert.deepEqual(groups.map((g) => g.tabIds.filter((id) => !hidden.has(id))), [
    ['overview', 'daily', 'network', 'dns', 'assets', 'infra', 'security', 'incidents', 'changes', 'audit', 'best-practices', 'health-report', 'value', 'drift', 'chart', 'ai'],
    ['automate', 'selfservice', 'provision', 'editor', 'lists', 'made'],
    ['demo', 'demo-data', 'demo-ready'],
  ])
  const headingStarts = Object.fromEntries(navPages(groups[0], tabs.filter((t) => !hidden.has(t.id))).filter((t) => t.heading).map((t) => [t.id, t.heading]))
  assert.deepEqual(headingStarts, { overview: 'Today', network: 'What we have', security: 'Are we safe', 'best-practices': 'Reports' })
  assert.ok(app.includes('GROUPS must cover every TABS id exactly once'))
})

test('Demo data reuses the seed form and the demo shortcut uses the existing job parameter', () => {
  assert.match(app, /const DemoData = [\s\S]*?<AboutPage page="Demo data" title\s*\/>\s*<Provision mode="seed"\s*\/>/)
  assert.match(app, /id: 'demo-data', label: 'Demo data', el: DemoData, gate: 'demo'/)
  assert.match(app, /id: 'demo-ready', label: 'Get a demo ready', el: Automate, href: '#automate\?job=demo', gate: 'demo'/)
  const provision = read('../tabs/Provision.jsx')
  assert.match(provision, /mode === 'subnet'[\s\S]*mode === 'site'[\s\S]*<SeedMode/)
})

test('saved menu state drops old groups, malformed values and unknown names', () => {
  const source = read('../components/JobNav.jsx')
  const functionSource = source.match(/export function readOpen\(groups\) \{([\s\S]*?)\n\}/)?.[1]
  assert.ok(functionSource, 'the saved-state reader must exist')
  const readOpen = Function('groups', 'localStorage', "const OPEN_KEY = 'bloxsmith.nav.open';" + functionSource)
  for (const saved of ['["status","inventory","risk","change","ask"]', 'null', '{}', 'broken']) {
    assert.deepEqual([...readOpen(groups, { getItem: () => saved })], [], saved)
  }
  assert.deepEqual([...readOpen(groups, { getItem: () => '["demo","unknown","dashboard","demo"]' })], ['demo', 'dashboard'])
  assert.deepEqual([...readOpen(groups, { getItem: () => { throw new Error('blocked') } })], [])
})

test('the menu has one group list, without a repeated shortcut row or hover popovers', () => {
  const rail = read('../components/JobNav.jsx')
  assert.match(rail, /groups\.map\(/)
  assert.match(rail, /aria-expanded=\{open\.has\(g\.id\)\}/)
  assert.doesNotMatch(rail, /JOBS\.map|onMouseEnter|frame-panel|Full menu/)
})

test('every page renders the shared about block with its own name', () => {
  const pages = {
    Overview: 'Overview', Daily: 'Daily report', Network: 'Network', Dns: 'DNS',
    Assets: 'Devices', Infra: 'Servers', Security: 'Security', Incidents: 'Incidents',
    Changes: 'What changed', Audit: 'Activity log', BestPractices: 'Health check',
    Value: 'Results', Drift: 'Compare to template', ChartBuilder: 'Charts', Ai: 'Ask AI',
    SiteLists: 'Block or allow sites', Made: 'Undo and history', DemoServer: 'Demo server',
    Visibility: 'Visibility', Lab: 'Build a lab',
  }
  for (const [file, name] of Object.entries(pages)) {
    assert.ok(read(`../tabs/${file}.jsx`).includes(`<AboutPage page="${name}"`), name)
  }
  const protectedNames = read('../tabs/ProtectedNames.jsx')
  for (const name of ['Protected names', 'Demo sandbox']) assert.ok(protectedNames.includes(`<AboutPage page="${name}"`), name)
  const jobs = read('../tabs/AutomatePage.jsx')
  assert.match(jobs, /<AboutPage page=\{/)
  for (const name of ['Get an address', 'Build a network or site', 'Edit one item', 'Get a demo ready', 'Quick jobs']) {
    assert.ok(jobs.includes(name), name)
  }
})

test('the beginner guides are available inside Help and all linked page docs are bundled', () => {
  const header = read('../components/HeaderHelp.jsx')
  for (const title of ['Your first 10 minutes', 'Words used in Bloxsmith']) assert.ok(header.includes(title), title)
  const panel = read('../components/DocsPanel.jsx')
  for (const file of ['GETTING_STARTED.md', 'GLOSSARY.md', 'TROUBLESHOOTING.md']) {
    assert.ok(read(`../../../docs/${file}`).length > 100, file)
    assert.ok(panel.includes(`docs/${file}?raw`), file)
  }
  for (const [, target] of docs.matchAll(/\]\(([^)]+\.md)(?:#[^)]*)?\)/g)) {
    assert.ok(panel.includes(`docs/${target}?raw`), target)
  }
})

test('page instructions use plain words and keep technical details in the reference', () => {
  assert.doesNotMatch(docs, /\btenant\b|\bsubnet\b|\btab\b|EventSource|Sec-Fetch-Site|[—–]/i)
  assert.ok(!docs.includes('## How each panel is built'))
  const reference = read('../../../docs/REFERENCE.md')
  for (const heading of ['How each panel is built', 'Security posture', 'Running a change from Ansible or Terraform']) {
    assert.ok(reference.includes(`## ${heading}`), heading)
  }
  assert.ok(reference.includes('EventSource'))
  assert.ok(reference.includes('Sec-Fetch-Site'))
})

test('panel help uses the renamed pages and current Seen behaviour', () => {
  const prose = Object.values(help.PANEL_HELP).flatMap((entry) => [entry.what, entry.look || '']).join('\n')
  assert.doesNotMatch(prose, /Build a chart|Infra tab|Network tab|DNS tab|\btenant\b|operator rights|Ticking Ack/)
  assert.match(help.PANEL_HELP['incidents-triage'].look, /Seen/)
  assert.match(help.PANEL_HELP['incidents-triage'].look, /14 days/)
  assert.match(help.builtLine({ source: 'records', builder: 'exact' }), /Charts can redraw this\./)
})
