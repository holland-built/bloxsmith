import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { JOB_TITLES, movedAddress } from './automateJobs.js'
import { JOB_WORDS, PAGE_NAMES, PAGE_WORDS } from './pageNames.js'
import { PARTS } from './parts.js'
import * as help from './panelHelp.js'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const app = read('../App.jsx')
// Read the literal list without mounting the app or making API requests.
const tabs = [...app.match(/(?:export )?const TABS = \[([\s\S]*?)\n\]/)[1].matchAll(/\{ id: '([^']+)', label: PAGE_NAMES(?:\.(\w+)|\['([^']+)'\])/g)].map(([, id, dot, quoted]) => ({ id, label: PAGE_NAMES[dot || quoted] }))
const docs = read('../../../docs/TABS.md')
const sections = [...docs.matchAll(/^## (.+)\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)]

test('the four parts hold every page of the app exactly once', () => {
  assert.equal(tabs.length, 29)
  const ids = PARTS.flatMap((p) => [...p.pages.map(([id]) => id), ...Object.keys(p.under)]).filter((id) => id !== 'deleted' && id !== 'demos')
  assert.deepEqual(ids.toSorted(), tabs.map((t) => t.id).toSorted())
  assert.doesNotMatch(app, /hidden: true/)
  assert.match(app, /HIDDEN_PAGES = \[\{ id: 'dossier', label: 'Search result'/)
  assert.ok(app.includes('lib/parts.js must hold every page'))
})

test('Help says which pages stand in each part, by the names on screen, and what each is called in full', () => {
  const top = docs.slice(0, docs.indexOf('### Preview and changes'))
  for (const part of PARTS) assert.ok(top.includes(`| ${part.label} | ${part.pages.map(([, label]) => label).join(', ')} |`), part.label)
  for (const part of PARTS) for (const [id, label] of part.pages) {
    const name = PAGE_NAMES[id === 'deleted' ? 'made' : id]
    if (name && name !== label) assert.ok(top.includes(name), `${label}: ${name}`)
  }
  for (const words of ['Parts and settings', 'Show every panel', 'New, on Automation', 'The line at the bottom', 'computer screen, not a phone']) assert.ok(top.includes(words), words)
  assert.doesNotMatch(docs + read('../../../README.md') + read('../../../docs/GETTING_STARTED.md'), /Novice|\*\*Advanced\*\*|In Advanced|All pages/)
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

test('every page and every job has a Help heading with exactly its own name, and nothing else does', () => {
  const names = new Set([...tabs.map((t) => t.label), 'Demos', ...Object.values(JOB_TITLES)])
  assert.deepEqual(sections.map((s) => s[1]).toSorted(), [...names].toSorted())
})

test('every page section starts with the three about lines and includes steps', () => {
  for (const [, name, body] of sections) {
    assert.match(body.trim(), /^What it is for: .+\nWhen to use it: .+\nWhat it can change: (Look only|Changes your Infoblox)\./, name)
    assert.match(body, /### How do I[^\n]*\n\n1\. /, name)
  }
})

test('Security and Incidents warn that their buttons can change Infoblox', () => {
  for (const name of ['Security events', 'Incidents']) {
    assert.match(sections.find((s) => s[1] === name)?.[2] || '', /What it can change: Changes your Infoblox\./)
  }
})

test('disabled demo routes use the same switch for access and the explanation', () => {
  assert.match(app, /offNames\(partsFor\(TABS\.find\(\(t\) => t\.id === tab\)\?\.gate \|\| tab\)\)/)
})

test('the requested messages give a plain result or a next step', () => {
  assert.ok(read('../tabs/Incidents.jsx').includes('Nothing needs attention right now.'))
  assert.ok(!read('../tabs/Incidents.jsx').includes("error: 'operator required'"))
  assert.ok(read('../tabs/Security.jsx').includes('Settings &gt; Integrations &gt; Axur (brand protection)'))
  assert.ok(read('../tabs/Network.jsx').includes('Infoblox has not reported how full these networks are.'))
})

test('Demos lists every demo page once and keeps real work apart from samples', () => {
  const source = read('../tabs/Demos.jsx')
  const [samples, real] = source.slice(source.indexOf('Changes nothing')).split('Real account<')
  const under = Object.keys(PARTS.find((p) => p.id === 'demos').under)
  const opens = (text) => [...text.matchAll(/(?:href="|, ')#([\w-]+)["']/g)].map((m) => m[1]).filter((id) => id !== 'demos')
  assert.deepEqual(opens(samples), ['protected-demo'])
  assert.deepEqual([...opens(samples), ...opens(real)].toSorted(), under.toSorted())
  // The customer demo sits with the samples and opens its own page.
  assert.match(samples, /PRESENT\.url/)
  assert.match(samples, /READINESS\.url/)
  assert.match(real, /Adds items to \{account\}/)
  assert.match(real, /calm-warn">Use a separate demo account/)
  // The two views with no page of their own.
  for (const show of ['examples', 'runs']) assert.ok(real.includes(`"#demos?show=${show}"`), show)
})

test('every page and job is still found by its old name', () => {
  for (const [id, old] of Object.entries({ daily: 'daily report', network: 'network', assets: 'devices', infra: 'servers', security: 'security', changes: 'what changed', audit: 'activity log', 'best-practices': 'health check', 'health-report': 'health check report', value: 'results', drift: 'compare to template', chart: 'charts', automate: 'quick jobs', selfservice: 'get an address', provision: 'build a network or site', editor: 'edit one item', lists: 'block or allow sites', made: 'undo and history', demo: 'demo server', 'demo-data': 'demo data', 'demo-ready': 'get a demo ready', visibility: 'visibility', 'protected-names': 'protected names', 'protected-demo': 'demo sandbox' })) {
    const { label } = tabs.find((t) => t.id === id)
    assert.ok(label.toLowerCase().includes(old) || PAGE_WORDS[id]?.includes(old), `${id}: ${old}`)
  }
  assert.deepEqual(Object.keys(PAGE_WORDS).toSorted(), tabs.map((t) => t.id).toSorted())
  for (const [id, old] of Object.entries({ ip: 'get an ip address', dns: 'add a dns name', network: 'make a new network', branch: 'set up a branch office', demo: 'get a demo ready', giveback: 'give back an address', records: 'change a dns record', edit: 'edit anything else' })) {
    assert.ok(JOB_WORDS[id].includes(old), `${id}: ${old}`)
  }
  for (const id of ['network', 'branch']) assert.ok(JOB_WORDS[id].includes('provision'), id)
})

test('every job has a Help section named like its title', () => {
  const said = (title) => sections.find((s) => s[1] === title)?.[2]
  for (const title of Object.values(JOB_TITLES)) assert.ok(said(title), title)
  assert.notEqual(said(JOB_TITLES.network), said(JOB_TITLES.branch))
})

test('Demo network reuses the seed form and the demo shortcut uses the existing job parameter', () => {
  assert.match(app, /const DemoData = [\s\S]*?<PageTitle>Demo network<\/PageTitle>\s*<div className="job-page"><Provision mode="seed" \/>/)
  assert.match(app, /id: 'demo-data', label: PAGE_NAMES\['demo-data'\], el: DemoData, gate: 'demos'/)
  assert.match(app, /id: 'demo-ready', label: PAGE_NAMES\['demo-ready'\], el: Automate, href: '#automate\?job=demo', gate: 'demos'/)
  const provision = read('../tabs/Provision.jsx')
  assert.match(provision, /mode === 'subnet'[\s\S]*mode === 'site'[\s\S]*<SeedMode/)
})

test('a page has its title and no intro: what it is for is in Help', () => {
  const pages = {
    Overview: 'overview/Briefing', Daily: 'Daily', Network: 'Network', Dns: 'Dns', Assets: 'Assets', Infra: 'Infra', Security: 'Security', Incidents: 'Incidents',
    BestPractices: 'BestPractices', Value: 'Value', Drift: 'Drift', ChartBuilder: 'ChartBuilder', Ai: 'Ai', Visibility: 'Visibility', HealthReport: 'HealthReport', ProtectedNames: 'ProtectedNames',
  }
  for (const [page, file] of Object.entries(pages)) {
    const source = read(`../tabs/${file}.jsx`)
    assert.match(source, /<PageTitle/, page)
    assert.doesNotMatch(source, /<AboutPage/, page)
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
  assert.doesNotMatch(prose, /Charts\b|Infra tab|Network tab|DNS tab|\btenant\b|operator rights|Ticking Ack/)
  assert.match(help.PANEL_HELP['incidents-triage'].look, /Seen/)
  assert.match(help.PANEL_HELP['incidents-triage'].look, /14 days/)
  assert.match(help.builtLine({ source: 'records', builder: 'exact' }), /Build a chart can redraw this\./)
})

test('every page name in the app comes from the one list', () => {
  const ids = [...app.match(/const TABS = \[([\s\S]*?)\n\]/)[1].matchAll(/\{ id: '([^']+)'/g)].map((m) => m[1])
  assert.deepEqual(tabs.map((t) => t.id), ids)
  assert.deepEqual(Object.keys(PAGE_NAMES).toSorted(), ids.toSorted())
})

// Bold page names the menu no longer has. The demo guide also has a code tab
// called Network, so these are looked for in the README only.
const OLD_BOLD = /\*\*(Assets|Audit|Changes|Infra|Network|Security|Server|Demo)\*\*/
const OLD_NAMES = /Daily report|Quick jobs|Automate\b|Site lists|Made with Bloxsmith|Undo and history|Edit anything else|Edit one item|Get an IP address|Add a DNS name|Demos? (?:>|&gt;|→) Server|Infra page/

test('the README and the Help directions name pages as the menu does', () => {
  const names = new Set([...tabs.map((t) => t.label), ...Object.values(JOB_TITLES)])
  const readme = read('../../../README.md')
  const rows = readme.split('| You want to | Open | Then |')[1].split('\n\n')[0].split('\n').slice(2)
  assert.ok(rows.length >= 8)
  for (const row of rows) {
    for (const [, name] of row.split('|')[2].matchAll(/\*\*([^*]+)\*\*/g)) assert.ok(names.has(name), `README: ${name}`)
    assert.doesNotMatch(row, OLD_NAMES)
    assert.doesNotMatch(row, OLD_BOLD)
  }
  assert.match(readme, /host settings on \*\*Servers and services\*\*/)
  for (const file of ['DEMO_SERVER', 'TABS', 'GETTING_STARTED', 'TROUBLESHOOTING']) assert.doesNotMatch(read(`../../../docs/${file}.md`), OLD_NAMES, file)
  assert.match(read('../../../docs/DEMO_SERVER.md'), /open \*\*Demos\*\* and click \*\*Demo server\*\*/)
})

test('a finished job says where to undo it in the menu\'s own words', () => {
  for (const file of ['../tabs/Automate.jsx', '../tabs/BuildJob.jsx', '../tabs/BuildReview.jsx', './quickJobs.js', './writeLines.js', '../components/RunRow.jsx']) {
    const said = read(file).split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
    assert.doesNotMatch(said, /Made with Bloxsmith|Edit anything else|Demos (?:>|&gt;) Server/, file)
  }
  // The step-by-step result has a box for it, the one-page form a sentence.
  assert.match(read('../tabs/BuildReview.jsx'), /How to undo this job[\s\S]*?href="#made">Open history/)
  assert.match(read('../tabs/Automate.jsx'), /is made\$\{[^\n]*\. Remove it any time from Undo a job\./)
})
