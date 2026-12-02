// "Download ready to run" on Automate, beside each Copy button (CopyRecipe).
// runScriptFor wraps the Terraform file or Ansible playbook in one shell
// script that makes a new folder, writes the code into it, asks for the API
// key without showing it, and runs the tool, stopping for a yes before any
// real change.
//
// The script never holds the API key: this function is never given one. The
// key comes from INFOBLOX_PORTAL_KEY in the person's shell or a hidden prompt,
// and lives only in the environment of the tools the script starts.
//
// Terraform's bloxone provider reads BLOXONE_API_KEY and BLOXONE_CSP_URL (the
// same two the demo server build sets, go/internal/demo/build.go); the Ansible
// collection reads INFOBLOX_PORTAL_KEY and INFOBLOX_PORTAL_URL.

const FALLBACK_PORTAL = 'https://csp.infoblox.com'

// Only a bare https host goes into the script, so the single-quoted shell
// string it sits in can never be closed early.
const portalOrDefault = (p) => (typeof p === 'string' && /^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(p) ? p : FALLBACK_PORTAL)

// A heredoc ends at the first line equal to its delimiter, so pick one that is
// not a line of the code. Quoting it ('NAME') stops the shell expanding $(...),
// backticks and variables inside.
function delimiterFor(code) {
  const lines = new Set(code.split('\n'))
  let d = 'BLOXSMITH_CODE'
  for (let n = 1; lines.has(d); n++) d = `BLOXSMITH_CODE_${n}`
  return d
}

const TOOLS = {
  terraform: {
    filename: 'run-terraform.sh',
    file: 'main.tf',
    what: 'Terraform',
    find: [
      'if command -v terraform >/dev/null 2>&1; then TF=terraform',
      'elif command -v tofu >/dev/null 2>&1; then TF=tofu',
      'else',
      '  echo "Terraform is not installed. Get it from https://developer.hashicorp.com/terraform/install (on a Mac: brew install hashicorp/tap/terraform)."',
      '  exit 1',
      'fi',
    ],
    run: [
      'export BLOXONE_API_KEY="$INFOBLOX_PORTAL_KEY"',
      'export BLOXONE_CSP_URL="$INFOBLOX_PORTAL_URL"',
      '"$TF" init',
      '"$TF" plan',
      '# Terraform shows the plan again and asks you to type yes before it changes anything.',
      '"$TF" apply',
    ],
    steps: [
      '#   4. Runs terraform init and terraform plan, which only shows what would change.',
      '#   5. Runs terraform apply, which asks you to type yes before changing anything.',
    ],
  },
  ansible: {
    filename: 'run-ansible.sh',
    file: 'playbook.yml',
    what: 'the playbook',
    find: [
      'if ! command -v ansible-playbook >/dev/null 2>&1; then',
      '  echo "Ansible is not installed. Install it with: python3 -m pip install --user ansible (on a Mac: brew install ansible)."',
      '  exit 1',
      'fi',
      'if ! ansible-galaxy collection list infoblox.universal_ddi 2>/dev/null | grep -q "infoblox.universal_ddi"; then',
      '  echo "Installing Infoblox\'s Ansible collection (infoblox.universal_ddi)..."',
      '  ansible-galaxy collection install infoblox.universal_ddi',
      'fi',
    ],
    run: [
      'echo "Checking first. Nothing is changed in this run."',
      'ansible-playbook --check playbook.yml',
      'printf "Make these changes for real? (type yes) "',
      'read -r answer',
      'if [ "$answer" != "yes" ]; then',
      '  echo "Stopped. Nothing was changed."',
      '  exit 0',
      'fi',
      'ansible-playbook playbook.yml',
    ],
    steps: [
      '#   4. Runs the playbook in check mode, which only shows what would change.',
      '#   5. Asks you to type yes, then runs it for real.',
    ],
  },
}

// runScriptFor returns { filename, text } for tool 'terraform' or 'ansible'.
// code is the exact text the Copy button copies; job names the folder.
export function runScriptFor(tool, job, code, portal) {
  const t = TOOLS[tool]
  const url = portalOrDefault(portal)
  const name = String(job || 'job').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'job'
  const body = code.endsWith('\n') ? code : code + '\n'
  const delim = delimiterFor(body)
  const text = [
    '#!/bin/sh',
    `# Made by Bloxsmith. Runs ${t.what} for you.`,
    '#',
    '# How to run it: open Terminal, go to the folder this file is in, and type',
    `#   sh ${t.filename}`,
    '#',
    '# What it does:',
    `#   1. Makes a new folder bloxsmith-${name}-<date and time> here and puts ${t.file} in it.`,
    `#   2. Uses the Infoblox Portal ${url}, unless INFOBLOX_PORTAL_URL or`,
    '#      BLOXONE_CSP_URL is already set.',
    '#   3. Uses your API key from INFOBLOX_PORTAL_KEY or BLOXONE_API_KEY, or asks',
    '#      for it. The key is never shown or saved to a file.',
    ...t.steps,
    'set -e',
    '',
    ...t.find,
    '',
    '# Someone who followed main.tf\'s own note set the BLOXONE_ names instead.',
    'if [ -z "${INFOBLOX_PORTAL_URL:-}" ]; then INFOBLOX_PORTAL_URL="${BLOXONE_CSP_URL:-}"; fi',
    `if [ -z "\${INFOBLOX_PORTAL_URL:-}" ]; then INFOBLOX_PORTAL_URL='${url}'; fi`,
    'if [ -z "${INFOBLOX_PORTAL_KEY:-}" ]; then INFOBLOX_PORTAL_KEY="${BLOXONE_API_KEY:-}"; fi',
    'export INFOBLOX_PORTAL_URL',
    'if [ -z "${INFOBLOX_PORTAL_KEY:-}" ]; then',
    '  printf "Infoblox API key (it will not show as you type): "',
    '  if [ -t 0 ]; then',
    '    trap \'stty echo\' EXIT INT TERM',
    '    stty -echo',
    '  fi',
    '  read -r INFOBLOX_PORTAL_KEY',
    '  if [ -t 0 ]; then stty echo; fi',
    '  echo',
    'fi',
    'if [ -z "$INFOBLOX_PORTAL_KEY" ]; then',
    '  echo "No API key given. Stopped."',
    '  exit 1',
    'fi',
    'export INFOBLOX_PORTAL_KEY',
    '',
    `base="bloxsmith-${name}-$(date +%Y%m%d-%H%M)"`,
    'dir="$base"',
    'n=1',
    'while [ -e "$dir" ]; do n=$((n + 1)); dir="$base-$n"; done',
    'mkdir "$dir"',
    'cd "$dir"',
    `cat > ${t.file} <<'${delim}'`,
    body + delim,
    `echo "Wrote $dir/${t.file}"`,
    '',
    ...t.run,
    '',
  ].join('\n')
  return { filename: t.filename, text }
}
