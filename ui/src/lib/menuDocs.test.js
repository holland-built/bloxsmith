import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { JOB_TITLES, movedAddress } from './automateJobs.js'
import { PAGE_INDEXES, PAGE_LINES } from './pageIndexes.js'
import { INDEX_IDS, JOB_WORDS, PAGE_NAMES, PAGE_WORDS } from './pageNames.js'
import { navPages } from './navPages.js'
import * as help from './panelHelp.js'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const app = read('../App.jsx')
// Read the literal list without mounting the app or making API requests.
const groups = Function(`return ${app.match(/(?:export )?const GROUPS = (\[[\s\S]*?\n\])/)[1]}`)()
const tabs = [...app.match(/(?:export )?const TABS = \[([\s\S]*?)\n\]/)[1].matchAll(/\{ id: '([^']+)', label: PAGE_NAMES(?:\.(\w+)|\['([^']+)'\])/g)].map(([, id, dot, quoted]) => ({ id, label: PAGE_NAMES[dot || quoted] }))
const docs = read('../../../docs/TABS.md')
const sections = [...docs.matchAll(/^## (.+)\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)]

test('the menu has six groups, with every page grouped exactly once', () => {
  assert.deepEqual(groups.map((g) => g.label), ['Overview', 'Investigate', 'Make a change', 'History', 'Demos', 'Reports'])
  const ids = groups.flatMap((g) => g.tabIds)
  assert.equal(ids.length, 29)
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

test('every page and every job has a Help heading with exactly its own name, and nothing else does', () => {
  const names = new Set([...tabs.map((t) => t.label), ...groups.filter((g) => PAGE_INDEXES[g.id]).map((g) => g.label), ...Object.values(JOB_TITLES)])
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
  assert.match(read('../components/AboutPage.css'), /\.about-mark \{[^}]*white-space: nowrap/)
  // On the line that is always in view, not in the part that opens.
  assert.ok(about.indexOf('about-mark') < about.indexOf('</summary>'))
  assert.match(about, /<svg aria-hidden="true"/)
  assert.match(about, /Changes your Infoblox/)
  assert.match(about, /Look only/)
})


test('the requested messages give a plain result or a next step', () => {
  assert.ok(read('../tabs/Incidents.jsx').includes('Nothing needs attention right now.'))
  assert.ok(!read('../tabs/Incidents.jsx').includes("error: 'operator required'"))
  assert.ok(read('../tabs/Security.jsx').includes('Settings &gt; Integrations &gt; Axur (brand protection)'))
  assert.ok(read('../tabs/Network.jsx').includes('Infoblox has not reported how full these networks are.'))
})

test('each group holds exactly its own pages, in the picked order, and none is hidden', () => {
  const name = (id) => tabs.find((t) => t.id === id).label
  assert.deepEqual(groups.map((g) => [g.label, g.tabIds.map(name)]), [
    ['Overview', ['Overview', 'Morning review', 'Ask AI']],
    ['Investigate', ['Networks and DHCP', 'DNS', 'Devices and IP history', 'Servers and services', 'Security events', 'Incidents', 'Check risky names']],
    ['Make a change', ['Make a change', 'Reserve an IP', 'Create a network', 'Create or edit an item', 'Block or allow websites']],
    ['History', ['Changes by item', 'Activity', 'Undo a job']],
    ['Demos', ['Build a demo', 'Demo server', 'Regional sites', 'Build a lab', 'Practise with a risky name']],
    ['Reports', ['Check setup', 'Grid health report', 'Monthly results', 'Compare a site', 'Build a chart', 'Coverage gaps']],
  ])
  assert.doesNotMatch(app, /hidden: true/)
  assert.match(app, /HIDDEN_PAGES = \[\{ id: 'dossier', label: 'Search result'/)
  assert.equal(groups.find((g) => g.label === 'Make a change').note, 'Changes your Infoblox')
  const starts = navPages(groups.find((g) => g.label === 'Demos'), tabs).filter((t) => t.heading).map((t) => [t.id, t.heading])
  assert.deepEqual(starts, [['demo-ready', 'Prepare a demo account'], ['protected-demo', 'Samples only']])
  assert.ok(app.includes('GROUPS must cover every TABS id exactly once'))
})

test('Investigate, Demos and Reports each list exactly their group, with a line for every page', () => {
  assert.deepEqual(Object.keys(PAGE_INDEXES), ['investigate', 'demos', 'reports'])
  assert.deepEqual(INDEX_IDS, Object.keys(PAGE_INDEXES))
  for (const [id, columns] of Object.entries(PAGE_INDEXES)) {
    const group = groups.find((g) => g.id === id)
    assert.equal(columns.length, 2, id)
    assert.deepEqual(columns.flatMap((c) => c.pages).toSorted(), group.tabIds.toSorted(), id)
    for (const page of group.tabIds) assert.match(PAGE_LINES[page] || '', /[.?]$/, page)
  }
  assert.deepEqual(Object.keys(PAGE_LINES).toSorted(), Object.values(PAGE_INDEXES).flat().flatMap((c) => c.pages).toSorted())
  // The two rows with no page of their own sit with the real work, first and last.
  assert.deepEqual(Object.values(PAGE_INDEXES).flat().filter((c) => c.before || c.after).map((c) => [c.heading, c.before.map((r) => [r.label, r.url]), c.after.map((r) => [r.label, r.url])]),
    [['Prepare a demo account', [['Personal examples', '#demos?show=examples']], [['Runs and teardown', '#demos?show=runs']]]])
  // Real work and samples never share a column, here or in the menu.
  const demos = groups.find((g) => g.id === 'demos')
  for (const c of PAGE_INDEXES.demos) for (const page of c.pages) assert.equal(demos.subheadings[page], c.heading, page)
  assert.deepEqual(PAGE_INDEXES.demos.filter((c) => c.real).map((c) => c.heading), ['Prepare a demo account'])
  // The customer demo sits with the samples, never with the real work, and opens its own page.
  assert.deepEqual(Object.values(PAGE_INDEXES).flat().filter((c) => c.links).map((c) => [c.heading, c.links.map((l) => [l.label, l.url])]),
    [['Samples only', [['Present a demo', 'present.html'], ['Check readiness', 'present.html#readiness']]]])
})

test('the index page types no page name and asks the server for nothing', () => {
  const source = read('../components/PageIndex.jsx')
  for (const { label } of tabs) assert.ok(!source.includes(`'${label}'`) && !source.includes(`>${label}<`), label)
  assert.doesNotMatch(source, /useApi|fetch|useWriteTarget|EventSource|lib\/api/)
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
  for (const title of Object.values(JOB_TITLES)) assert.ok(help.pageAbout(docs, title), title)
  assert.notDeepEqual(help.pageAbout(docs, JOB_TITLES.network), help.pageAbout(docs, JOB_TITLES.branch))
})

test('Regional sites reuses the seed form and the demo shortcut uses the existing job parameter', () => {
  assert.match(app, /const DemoData = [\s\S]*?<AboutPage page="Regional sites" title\s*\/>\s*<Provision mode="seed"\s*\/>/)
  assert.match(app, /id: 'demo-data', label: PAGE_NAMES\['demo-data'\], el: DemoData, gate: 'demo'/)
  assert.match(app, /id: 'demo-ready', label: PAGE_NAMES\['demo-ready'\], el: Automate, href: '#automate\?job=demo', gate: 'demo'/)
  const provision = read('../tabs/Provision.jsx')
  assert.match(provision, /mode === 'subnet'[\s\S]*mode === 'site'[\s\S]*<SeedMode/)
})

test('saved menu state moves old groups to the new ones and ignores unknown names', () => {
  const source = read('../components/JobNav.jsx')
  const start = source.indexOf("const OPEN_KEY")
  const code = source.slice(start, source.indexOf('export function JobRail')).replace('export function', 'return function')
  const open = (getItem) => { const saved = Function('localStorage', code)({ getItem })(); return saved && [...saved] }
  const ALL = groups.map((g) => g.id)
  for (const saved of ['["status","inventory","risk","change","ask"]', '[]', '[null,7,"toString"]']) {
    assert.deepEqual(open(() => saved), [], saved)
  }
  // Nothing readable is saved, so it is a first visit: JobRail opens the group you are in.
  for (const saved of [null, 'null', '{}', 'broken']) assert.equal(open(() => saved), null, String(saved))
  assert.deepEqual(open(() => '["dashboard"]'), ['overview', 'investigate', 'history', 'reports'])
  assert.deepEqual(open(() => '["automate"]'), ['make-a-change', 'history'])
  assert.deepEqual(open(() => '["demo"]'), ['demos'])
  assert.deepEqual(open(() => '["demo","unknown","reports","demo"]'), ['demos', 'reports'])
  assert.deepEqual(open(() => JSON.stringify(ALL)), ALL)
  assert.equal(open(() => { throw new Error('blocked') }), null)
})

test('the menu has one group list, without a repeated shortcut row or hover popovers', () => {
  const rail = read('../components/JobNav.jsx')
  assert.match(rail, /groups\.map\(/)
  assert.match(rail, /aria-expanded=\{open\.has\(g\.id\)\}/)
  assert.doesNotMatch(rail, /JOBS\.map|onMouseEnter|frame-panel|Full menu/)
})

test('every page renders the shared about block with its own name', () => {
  const pages = {
    Overview: 'Overview', Daily: 'Morning review', Network: 'Networks and DHCP', Dns: 'DNS',
    Assets: 'Devices and IP history', Infra: 'Servers and services', Security: 'Security events', Incidents: 'Incidents',
    Changes: 'Changes by item', Audit: 'Activity', BestPractices: 'Check setup',
    Value: 'Monthly results', Drift: 'Compare a site', ChartBuilder: 'Build a chart', Ai: 'Ask AI',
    SiteLists: 'Block or allow websites', Made: 'Undo a job', DemoServer: 'Demo server',
    Visibility: 'Coverage gaps', Lab: 'Build a lab',
  }
  for (const [file, name] of Object.entries(pages)) {
    assert.ok(read(`../tabs/${file}.jsx`).includes(`<AboutPage page="${name}"`), name)
  }
  const protectedNames = read('../tabs/ProtectedNames.jsx')
  for (const name of ['Check risky names', 'Practise with a risky name']) assert.ok(protectedNames.includes(`<AboutPage page="${name}"`), name)
  const jobs = read('../tabs/AutomatePage.jsx')
  assert.match(jobs, /<AboutPage page=\{pageTitle\}/)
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
