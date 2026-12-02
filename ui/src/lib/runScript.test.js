// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, chmodSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runScriptFor } from './runScript.js'
import { terraformFor } from './terraform.js'
import { playbookFor } from './ansible.js'

const KEY = 'FAKE-KEY-5f3a9c-do-not-write'
const ipInput = { space: 'ipam/ip_space/a', subnet_id: 'ipam/subnet/s2', name: 'printer-02' }
const tf = terraformFor('ip', ipInput)
const yml = playbookFor('ip', ipInput)

// The text between "<<'DELIM'" and the line DELIM.
function heredoc(script) {
  const m = script.match(/<<'([A-Z_0-9]+)'\n([\s\S]*?)\n\1\n/)
  assert.ok(m, 'a quoted heredoc')
  return { delim: m[1], body: m[2] + '\n' }
}

test('the Terraform script holds main.tf exactly, in a quoted heredoc, with the portal filled in', () => {
  const { filename, text } = runScriptFor('terraform', 'ip', tf, 'https://csp.eu.infoblox.com')
  assert.equal(filename, 'run-terraform.sh')
  assert.ok(text.startsWith('#!/bin/sh\n# '))
  assert.equal(heredoc(text).body, tf)
  assert.match(text, /> main\.tf <<'/)
  assert.ok(text.includes("'https://csp.eu.infoblox.com'"))
  assert.doesNotMatch(text, /auto-approve/)
  assert.match(text, / init\b[\s\S]* plan\b[\s\S]* apply\b/)
})

test('the Ansible script holds the playbook exactly and runs --check before the real run', () => {
  const { filename, text } = runScriptFor('ansible', 'ip', yml, 'https://csp.infoblox.com')
  assert.equal(filename, 'run-ansible.sh')
  assert.equal(heredoc(text).body, yml)
  assert.match(text, /> playbook\.yml <<'/)
  const check = text.indexOf('ansible-playbook --check playbook.yml')
  const real = text.indexOf('ansible-playbook playbook.yml')
  assert.ok(check > 0 && real > check, '--check comes first')
  assert.match(text, /ansible-galaxy collection list/)
})

test('a portal that is not a plain https address falls back to csp.infoblox.com', () => {
  for (const bad of ['', undefined, "https://x.com'; rm -rf ~; '", 'http://csp.infoblox.com', 'https://a.com/path']) {
    const { text } = runScriptFor('terraform', 'ip', tf, bad)
    assert.ok(text.includes("'https://csp.infoblox.com'"), String(bad))
    assert.ok(!text.includes('rm -rf'), String(bad))
  }
})

test('the script never holds an API key: there is no key to give it', () => {
  // runScriptFor takes no key at all; the key only ever comes from the
  // person's shell or a hidden prompt when the script runs.
  assert.equal(runScriptFor.length, 4)
  const { text } = runScriptFor('terraform', 'ip', tf, 'https://csp.infoblox.com')
  assert.doesNotMatch(text, /INFOBLOX_PORTAL_KEY=['"]?[A-Za-z0-9]/)
})

test('answers holding $(...), backticks, quotes or the delimiter cannot leave the heredoc', () => {
  const evil = 'x$(touch /tmp/pwned)`id`\'"\nBLOXSMITH_CODE\nBLOXSMITH_CODE_1\n'
  for (const tool of ['terraform', 'ansible']) {
    const code = `# ${tool}\n${evil}`
    const { text } = runScriptFor(tool, 'ip', code, '')
    const { delim, body } = heredoc(text)
    assert.equal(body, code)
    assert.ok(!code.split('\n').includes(delim), 'delimiter is not a line of the code')
  }
})

// ---- end to end against fake tools ----

function fakeBin(dir, name, extra = '') {
  const p = join(dir, name)
  writeFileSync(p, `#!/bin/sh\necho "${name} $*" >> "$LOG"\n` +
    `env | grep -E '^(INFOBLOX_PORTAL|BLOXONE|TF_CLI_ARGS)' | sort >> "$LOG.env"\n${extra}exit 0\n`)
  chmodSync(p, 0o755)
}

function run(tool, code, stdin, extraEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bloxsmith-run-'))
  const bin = join(root, 'bin')
  const work = join(root, 'work')
  execFileSync('mkdir', [bin, work])
  const log = join(root, 'calls.log')
  if (tool === 'terraform') fakeBin(bin, 'terraform')
  else {
    fakeBin(bin, 'ansible-playbook')
    fakeBin(bin, 'ansible-galaxy')
  }
  const script = join(root, 'script.sh')
  const { text } = runScriptFor(tool, 'ip', code, 'https://csp.eu.infoblox.com')
  writeFileSync(script, text)
  const env = { PATH: `${bin}:/usr/bin:/bin`, LOG: log, HOME: root, ...extraEnv }
  const out = execFileSync('/bin/sh', [script], { cwd: work, env, input: stdin, encoding: 'utf8' })
  const folders = readdirSync(work)
  return { out, work, folders, calls: readFileSync(log, 'utf8'), envs: readFileSync(log + '.env', 'utf8') }
}

function filesUnder(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? filesUnder(p) : [p]
  })
}

test('run-terraform.sh makes the folder, writes main.tf, runs init, plan and apply, and never writes the key', () => {
  const r = run('terraform', tf, KEY + '\n')
  assert.equal(r.folders.length, 1)
  assert.match(r.folders[0], /^bloxsmith-ip-\d{8}-\d{4}$/)
  const dir = join(r.work, r.folders[0])
  assert.equal(readFileSync(join(dir, 'main.tf'), 'utf8'), tf)
  assert.deepEqual(r.calls.trim().split('\n'), ['terraform init', 'terraform plan', 'terraform apply'])
  assert.match(r.envs, new RegExp(`BLOXONE_API_KEY=${KEY}`))
  assert.match(r.envs, /BLOXONE_CSP_URL=https:\/\/csp\.eu\.infoblox\.com/)
  assert.ok(!r.out.includes(KEY), 'key not printed')
  for (const f of filesUnder(dir)) assert.ok(!readFileSync(f, 'utf8').includes(KEY), f)
})

test('run-ansible.sh installs the collection, checks first, then runs only after yes', () => {
  const r = run('ansible', yml, KEY + '\nyes\n')
  const dir = join(r.work, r.folders[0])
  assert.equal(readFileSync(join(dir, 'playbook.yml'), 'utf8'), yml)
  assert.deepEqual(r.calls.trim().split('\n'), [
    'ansible-galaxy collection list infoblox.universal_ddi',
    'ansible-galaxy collection install infoblox.universal_ddi',
    'ansible-playbook --check playbook.yml',
    'ansible-playbook playbook.yml',
  ])
  assert.match(r.envs, new RegExp(`INFOBLOX_PORTAL_KEY=${KEY}`))
  assert.ok(!r.out.includes(KEY))
  for (const f of filesUnder(dir)) assert.ok(!readFileSync(f, 'utf8').includes(KEY), f)
})

test('run-ansible.sh stops after the check when the answer is not yes', () => {
  const r = run('ansible', yml, KEY + '\nno\n')
  assert.ok(!r.calls.includes('ansible-playbook playbook.yml\n'))
  assert.match(r.calls, /ansible-playbook --check playbook\.yml/)
})

test('run for real, $(...) and backticks in an answer are written as text, never run', () => {
  const marker = join(mkdtempSync(join(tmpdir(), 'bloxsmith-mark-')), 'ran')
  const code = `# x$(touch ${marker})\`touch ${marker}\`'"\nBLOXSMITH_CODE\n`
  const r = run('terraform', code, KEY + '\n')
  assert.equal(readFileSync(join(r.work, r.folders[0], 'main.tf'), 'utf8'), code)
  assert.throws(() => statSync(marker), /ENOENT/)
})

test('an inherited TF_CLI_ARGS -auto-approve cannot skip the yes prompt', () => {
  const r = run('terraform', tf, KEY + '\n', { TF_CLI_ARGS: '-auto-approve', TF_CLI_ARGS_apply: '-auto-approve' })
  assert.deepEqual(r.calls.trim().split('\n'), ['terraform init', 'terraform plan', 'terraform apply'])
  assert.doesNotMatch(r.envs, /TF_CLI_ARGS|auto-approve/)
})

test('runScriptFor says when it fell back to csp.infoblox.com', () => {
  assert.equal(runScriptFor('terraform', 'ip', tf, 'https://csp.eu.infoblox.com').fallback, false)
  assert.equal(runScriptFor('terraform', 'ip', tf, undefined).fallback, true)
  assert.equal(runScriptFor('terraform', 'ip', tf, 'javascript:x').fallback, true)
})
