import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBlocks, parseInline, sectionFor, slugify } from './markdown.js'

// The real document is the test fixture. A parser that passes on invented
// snippets and fails on the one file it exists to read would be worthless, and
// this is cheap: the file is 303 lines and sits two directories up.
const TABS = readFileSync(new URL('../../../docs/TABS.md', import.meta.url), 'utf8')

// Every anchor a `Docs →` link can be written with today. If a tab is added,
// add it here — a missing section is silently rendered as the whole document,
// which is a fine fallback for a reader and a terrible one for a test.
// Provision, Get an address and the Editor are under Automate since 2026-12-01.
const ANCHORS = ['overview', 'quick-jobs', 'ask-ai', 'compare-to-template', 'devices']

test('slugify matches the anchors the docs links are already written against', () => {
  assert.equal(slugify('Overview'), 'overview')
  assert.equal(slugify('Self-Service'), 'self-service')
  assert.equal(slugify('DNS'), 'dns')
  assert.equal(slugify('The write flow'), 'the-write-flow')
  assert.equal(slugify('Security posture'), 'security-posture')
})

test('every tab that links to the docs has a section to land on', () => {
  const missing = ANCHORS.filter((a) => sectionFor(TABS, a) === null)
  assert.deepEqual(
    missing,
    [],
    `these anchors name no "## " heading in docs/TABS.md, so their Docs button would open ` +
      `the whole document instead of the tab's own section: ${missing.join(', ')}`,
  )
})

test('a section stops at the next tab, and keeps its own subsections', () => {
  const automate = sectionFor(TABS, 'make-a-change')
  assert.equal(automate[0].text, 'Make a change')
  // Each page keeps its numbered instructions under its own heading.
  assert.ok(
    automate.some((b) => b.type === 'heading' && b.level === 3),
    'the level-3 subsections under Make a change were cut off with it',
  )
  assert.ok(
    !automate.some((b) => b.type === 'heading' && b.level === 2 && b.slug !== 'make-a-change'),
    'the section ran on into the next tab',
  )
})

test('an unknown anchor returns null rather than throwing or guessing', () => {
  assert.equal(sectionFor(TABS, 'no-such-tab'), null)
  assert.equal(sectionFor(TABS, ''), null)
  assert.equal(sectionFor(TABS, undefined), null)
})

test('the whole document parses into blocks with nothing left as a stray', () => {
  const blocks = parseBlocks(TABS)
  assert.ok(blocks.length > 50, `expected a document's worth of blocks, got ${blocks.length}`)
  const kinds = new Set(blocks.map((b) => b.type))
  // The page guide uses instructions and a summary table. The glossary uses
  // bullets, and the reference keeps the technical notes and separators.
  for (const file of ['GLOSSARY.md', 'REFERENCE.md', 'DEMO_SERVER.md']) {
    for (const b of parseBlocks(readFileSync(new URL(`../../../docs/${file}`, import.meta.url), 'utf8'))) kinds.add(b.type)
  }
  for (const kind of ['heading', 'para', 'ul', 'ol', 'table', 'hr', 'quote']) {
    assert.ok(kinds.has(kind), `no ${kind} block was produced from docs/TABS.md`)
  }
})

test('headings, rules and table dividers are told apart, though all are dashes', () => {
  const b = parseBlocks('## Title\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n')
  assert.equal(b[0].type, 'heading')
  assert.equal(b[1].type, 'hr')
  assert.equal(b[2].type, 'table')
  assert.deepEqual(b[2].head, ['a', 'b'])
  assert.deepEqual(b[2].body, [['1', '2']])
})

test('a table renders its rows whether or not the pipes are bookended', () => {
  const b = parseBlocks('| a | b |\n|---|---|\n| 1 | 2 |\n')
  assert.deepEqual(b[0].body, [['1', '2']])
})

test('lists keep wrapped continuation lines on the item they belong to', () => {
  const b = parseBlocks('- first item\n  wrapped onto a second line\n- second item\n')
  assert.equal(b[0].type, 'ul')
  assert.deepEqual(b[0].items, ['first item wrapped onto a second line', 'second item'])
})

test('numbered and bulleted lists are different blocks', () => {
  const b = parseBlocks('1. one\n2. two\n\n- bullet\n')
  assert.equal(b[0].type, 'ol')
  assert.equal(b[1].type, 'ul')
})

test('inline spans are recognised, and code wins over everything inside it', () => {
  assert.deepEqual(parseInline('plain'), [{ type: 'text', text: 'plain' }])
  assert.deepEqual(parseInline('**bold**'), [{ type: 'strong', text: 'bold' }])
  assert.deepEqual(parseInline('*em*'), [{ type: 'em', text: 'em' }])
  assert.deepEqual(parseInline('`a`'), [{ type: 'code', text: 'a' }])
  assert.deepEqual(parseInline('[t](u)'), [{ type: 'link', text: 't', href: 'u' }])
  // The point of backticks: what is inside them is shown, not interpreted.
  assert.deepEqual(parseInline('`**not bold**`'), [{ type: 'code', text: '**not bold**' }])
})

test('a line the parser does not understand survives as text, it is not dropped', () => {
  // Fenced code does not appear in docs/TABS.md and is not supported. The rule
  // that matters is that unsupported syntax degrades to something readable
  // rather than vanishing.
  const b = parseBlocks('```\nsome code\n```\n')
  const shown = b.map((x) => x.text || (x.items || []).join(' ')).join(' ')
  assert.ok(shown.includes('some code'), 'unsupported syntax swallowed its own content')
})

test('markup in a doc arrives as data, never as HTML to be trusted', () => {
  // The whole safety argument: every parser output is a string in a field that
  // React will escape. Nothing here produces an html/raw key for a caller to
  // pass to dangerouslySetInnerHTML.
  const b = parseBlocks('A <script>alert(1)</script> line\n')
  assert.equal(b[0].type, 'para')
  assert.ok(b[0].text.includes('<script>'), 'the text was altered rather than left to React')
  const keys = new Set(Object.keys(b[0]))
  assert.ok(!keys.has('html') && !keys.has('raw'), 'the parser handed back raw markup')
})

test('the docs explain the six groups and use the page names shown in the menu', () => {
  const line = TABS.split('\n').find((l) => l.startsWith('The menu has six groups.'))
  for (const group of ['Overview holds', 'Investigate holds', 'Make a change holds', 'History shows', 'Demos holds', 'Reports holds']) assert.ok(line.includes(group), group)
  assert.ok(sectionFor(TABS, 'morning-review'))
  assert.ok(sectionFor(TABS, 'build-a-chart'))
})

test('an old Help link opens the renamed section, and its anchor is never shown', () => {
  const OLD = {
    'daily-report': 'Morning review', network: 'Networks and DHCP', devices: 'Devices and IP history',
    servers: 'Servers and services', security: 'Security events', 'what-changed': 'Changes by item',
    'activity-log': 'Activity', 'health-check': 'Check setup', 'health-check-report': 'Grid health report',
    results: 'Monthly results', 'compare-to-template': 'Compare a site', charts: 'Build a chart',
    'quick-jobs': 'Make a change', 'get-an-address': 'Reserve an IP', 'build-a-network-or-site': 'Create a network',
    'edit-one-item': 'Create or edit an item', 'block-or-allow-sites': 'Block or allow websites',
    'undo-and-history': 'Undo a job', 'demo-server': 'Demo server', 'demo-data': 'Regional sites',
    'get-a-demo-ready': 'Build a demo', visibility: 'Coverage gaps', 'protected-names': 'Check risky names',
    'demo-sandbox': 'Practise with a risky name',
  }
  for (const [old, name] of Object.entries(OLD)) {
    const section = sectionFor(TABS, old)
    assert.equal(section?.[0].text, name, old)
    assert.deepEqual(section, sectionFor(TABS, slugify(name)), old)
  }
  assert.ok(!JSON.stringify(parseBlocks(TABS)).includes('<a id'))
})

test('every How do I bookmark from before the rename still reaches its steps', () => {
  for (const old of ['find-what-needs-attention', 'do-a-morning-check', 'find-a-network', 'check-a-dns-problem', 'find-a-device', 'check-a-server',
    'review-a-threat', 'work-through-incidents', 'trace-a-recent-change', 'trace-an-action', 'review-the-findings', 'save-a-monthly-report',
    'compare-a-site', 'make-a-chart', 'ask-a-question', 'run-a-job', 'take-an-address', 'build-a-network-or-site', 'change-one-item',
    'add-sites-to-a-policy', 'remove-something-bloxsmith-made', 'build-a-demo-server', 'fill-a-demo-account', 'prepare-a-customer-demo',
    'review-the-assessment', 'check-risky-names', 'try-the-sample-check', 'build-the-lab', 'read-a-report']) {
    const slug = `how-do-i-${old}`
    assert.ok(parseBlocks(TABS).some((b) => b.slug === slug || b.anchors?.includes(slug)), slug)
  }
  for (const [old, name] of [['how-do-i-build-a-network-or-site', 'How do I create a network?'], ['how-do-i-add-sites-to-a-policy', 'How do I add websites to a policy?']]) {
    const section = sectionFor(TABS, old)
    assert.equal(section?.[0].text, name)
    assert.ok(section.some((b) => b.type === 'ol'), old)
    assert.ok(section.slice(1).every((b) => b.type !== 'heading' || b.level > 3), old)
  }
})
