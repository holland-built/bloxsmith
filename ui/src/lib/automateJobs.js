// The jobs on Automate, and the old pages they came from. Get an address
// (#selfservice), Provision and the Editor became jobs on Automate on
// 2026-12-01; their addresses still work, and open the matching job with the
// same things filled in.
export const JOB_GROUPS = [
  ['Make', [
    ['ip', 'Get an IP address'],
    ['dns', 'Add a DNS name'],
    ['network', 'Make a new network'],
    ['branch', 'Set up a branch office'],
    ['demo', 'Get a demo ready'],
  ]],
  ['Change or remove', [
    ['giveback', 'Give back an address'],
    ['records', 'Change a DNS record'],
    ['edit', 'Edit anything else'],
  ]],
]
// The first row, above the groups: one sentence, and the AI suggests which
// jobs match (owner's pick, 2026-12-01: one list, no bar above it).
export const DESCRIBE = ['describe', 'Describe a job']
export const JOB_TITLES = Object.fromEntries([DESCRIBE, ...JOB_GROUPS.flatMap(([, jobs]) => jobs)])

const OLD_JOB = { selfservice: 'ip', provision: 'network', editor: 'edit', 'demo-ready': 'demo' }
const OLD_TASK = { record: 'dns', records: 'records', addresses: 'giveback' }

/** '#automate?job=…' for an old page's address, or '' for any other address. */
export function movedAddress(hash) {
  const h = String(hash ?? '').replace(/^#/, '')
  const cut = h.indexOf('?')
  const page = cut < 0 ? h : h.slice(0, cut)
  if (!Object.hasOwn(OLD_JOB, page)) return ''
  const rest = new URLSearchParams(cut < 0 ? '' : h.slice(cut + 1))
  let job = OLD_JOB[page]
  if (page === 'selfservice') {
    job = OLD_TASK[rest.get('task')] || job
    rest.delete('task')
  }
  // Everything Provision had is under its jobs' More options.
  if (page === 'provision') rest.set('more', '1')
  rest.delete('job')
  const qs = rest.toString()
  return `#automate?job=${job}${qs ? `&${qs}` : ''}`
}

/** Swaps an old address for its new one, before any page reads it. */
export function followMovedAddress() {
  const to = movedAddress(window.location.hash)
  if (to) window.history.replaceState(window.history.state, '', to)
}
