import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PAGE_NAMES } from './pageNames.js'
import { JOB_TITLES } from './automateJobs.js'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const GUIDES = ['TABS', 'GETTING_STARTED', 'GLOSSARY', 'TROUBLESHOOTING', 'DEMO_SERVER']
const guide = (name) => read(`../../../docs/${name}.md`)
const groups = [...read('../App.jsx').match(/const GROUPS = (\[[\s\S]*?\n\])/)[1].matchAll(/label: '([^']+)', [^\n]*?tabIds: \[([^\]]+)\]|label: '([^']+)'/g)]

// What a reader sees: the text between tags, and strings with a space in them.
// Comments, addresses and class names are not read.
const COMMENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$|\s\/\/ .*$/gm
export function wordsOnScreen(source) {
  const code = source.replace(COMMENTS, '')
  const strings = [...code.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)].map((m) => (m[1] ?? m[2] ?? m[3]).replace(/\$\{[^}]*\}/g, ' ')).filter((s) => / /.test(s.trim()))
  const text = [...code.matchAll(/[>}]([^<>{}=;]*[a-z][^<>{}=;]*)(?=[<{])/gi)].map((m) => m[1].replace(/\s+/g, ' '))
  return [...strings, ...text]
}
const JARGON = /\btenants?\b|\bCSP\b|\bestate\b|\bworkbook\b|\bpayload\b|\bendpoint\b|\bprovisioning\b/i

test('look 25: Ask AI, Help, Settings and Check risky names use everyday words', () => {
  const files = ['../tabs/Ai.jsx', '../tabs/ProtectedNames.jsx', '../tabs/ProtectedNamesComparison.jsx', './protectedNamesComparison.js', './protectedNames.js',
    '../components/TenantManager.jsx', '../components/AiProviderForm.jsx', '../components/PurposeChoice.jsx', '../components/GroupSwitches.jsx', '../components/UpdateCheck.jsx',
    '../components/OvernightUpdates.jsx', '../components/ThemeSwitch.jsx', '../components/DensitySwitch.jsx', '../components/DocsPanel.jsx', '../components/HeaderHelp.jsx', './controlHelp.js']
  const found = files.flatMap((file) => wordsOnScreen(read(file)).filter((s) => JARGON.test(s)).map((s) => `${file}: ${s.trim()}`))
  assert.deepEqual(found, [])
  for (const name of GUIDES.filter((g) => g !== 'DEMO_SERVER')) assert.doesNotMatch(guide(name), JARGON, name)
})

test('look 25: the reader of words is not blind', () => {
  assert.ok(wordsOnScreen("<p>No tenants saved.</p>").some((s) => JARGON.test(s)))
  assert.ok(wordsOnScreen("label={'Allow changes to this tenant'}").some((s) => JARGON.test(s)))
  assert.ok(!wordsOnScreen("// the tenant\nvpost('/api/vault/tenant', x)").some((s) => JARGON.test(s)))
})

test('look 25: every menu and Settings path that Help names is there', () => {
  const pages = new Set([...Object.values(PAGE_NAMES), ...Object.values(JOB_TITLES)])
  const groupNames = new Set(groups.map((g) => g[1] ?? g[3]))
  assert.ok(groupNames.has('Make a change') && groupNames.size >= 6)
  const settings = read('../components/TenantManager.jsx')
  const sections = Object.fromEntries([...settings.match(/const SECTIONS = \[([\s\S]*?)\n\]/)[1].matchAll(/label: (?:'([^']+)'|"([^"]+)")/g)].map((m) => [m[1] ?? m[2], '']))
  for (const name of Object.keys(sections)) {
    const pane = settings.split(`aria-label="${name}">`)[1]
    assert.ok(pane, `Settings has no ${name} pane`)
    sections[name] = pane.split('</section>')[0]
  }
  // Controls that a pane draws from a file of its own.
  sections.Connections += settings.split('function McpTest')[1].split('\n}\n')[0]
  sections.Pages += read('./groups.js')
  let checked = 0
  for (const name of GUIDES) {
    for (const [path] of guide(name).matchAll(/(?:Settings|Overview|Investigate|Make a change|History|Demos|Reports)(?: > [A-Z][\w' ()]*)+/g)) {
      const [top, second, third] = path.split(' > ')
      const starts = (names) => [...names].find((n) => second.startsWith(n))
      if (top === 'Settings') {
        const section = starts(Object.keys(sections))
        assert.ok(section, `${name}: ${path}`)
        // The sentence runs on after the last name, so its first words are looked for.
        if (third) assert.ok(sections[section].includes(third.split(/ (?:checks|links|also|on|to)\b/)[0].trim()), `${name}: ${path}`)
      } else {
        assert.ok(groupNames.has(top) && starts(pages), `${name}: ${path}`)
      }
      checked++
    }
  }
  assert.ok(checked >= 15, `only ${checked} paths were read`)
})

test('look 25: the buttons Help names on these four screens are there', () => {
  const part = (name) => guide('TABS').split(`\n## ${name}\n`)[1].split('\n## ')[0]
  const says = (name, files, words) => {
    const code = files.map(read).join('\n')
    for (const word of words) {
      assert.ok(part(name).includes(word), `Help for ${name} no longer says ${word}`)
      assert.ok(code.includes(word), `${name} has no ${word}`)
    }
  }
  says('Ask AI', ['../tabs/Ai.jsx', '../components/WebsiteCheck.jsx', '../components/TenantManager.jsx', '../components/WebsiteReview.jsx', '../components/DossierPage.jsx', './websiteBlock.js'], ['How I got this', 'Stop', 'New chat', 'AI provider', 'Test MCP'])
  says('Check risky names', ['../tabs/ProtectedNamesComparison.jsx', './protectedNamesComparison.js'], ['Check again', 'Not found', 'Could not check', 'Only names found', 'Not checked by this screen'])
  says('Practise with a risky name', ['../tabs/ProtectedNames.jsx'], ['Create sample conflict', 'Run demo check', 'Reset demo data'])
  for (const word of ['Your first 10 minutes', 'Words used in Bloxsmith']) assert.ok(read('../components/HeaderHelp.jsx').includes(word), word)
})

// One thing, one name: the top bar says "Look only" and "Changes allowed", and
// Settings has the section Allow changes. Nothing may send people to a name
// that is gone, in the app, its Help or the server's messages.
test('look 25: everything that points to the switch in Settings calls it Allow changes', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`
      if (entry.isDirectory()) { if (!['web', 'node_modules'].includes(entry.name)) walk(path) }
      else if (/\.(jsx?|md|go)$/.test(entry.name) && !/(\.test\.js|_test\.go)$/.test(entry.name)) files.push(path)
    }
  }
  for (const dir of ['ui/src', 'docs', 'go']) walk(root + dir)
  assert.ok(files.length > 300, `only ${files.length} files were read`)
  const gone = /Settings\W+Write access|under \W*Write access|Open Write access|Make read-only|writable in Settings|writing on in Settings|read-write in Settings/i
  const found = files.flatMap((file) => readFileSync(file, 'utf8').split('\n')
    .flatMap((line, i) => (gone.test(line.replace(/^\s*(\/\/|\*).*/, '')) ? [`${file.slice(root.length)}:${i + 1}: ${line.trim().slice(0, 120)}`] : [])))
  assert.deepEqual(found, [])
})
