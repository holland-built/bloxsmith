// The jobs on Automate, and the old pages they came from. Self-Service
// (#selfservice), Provision and the Editor became jobs on Automate on
// 2026-12-01; their addresses still work, and open the matching job with the
// same things filled in.
export const JOB_GROUPS = [
  ['Make', [
    ['ip', 'Reserve an IP'],
    ['dns', 'Add a DNS record'],
    ['network', 'Create a network'],
  ]],
  ['Change or remove', [
    ['giveback', 'Return an IP'],
    ['records', 'Edit DNS record'],
    ['edit', 'Create or edit an item'],
  ]],
]
// The first row, above the groups: one sentence, and the AI suggests which
// jobs match (owner's pick, 2026-12-01: one list, no bar above it).
export const DESCRIBE = ['describe', 'Describe a job']
export const JOB_TITLES = Object.fromEntries([DESCRIBE, ...JOB_GROUPS.flatMap(([, jobs]) => jobs)])

// Where a picked job opens: step 1 is What do you want to do, which the jobs
// that start with a question of their own do not have.
const OWN_FIRST = new Set(['ip', 'network'])
export const firstStep = (job) => (OWN_FIRST.has(job) ? 1 : 2)

/** The page's title, about block and Help heading while this job is open. */
export const jobPageTitle = (job) => (Object.hasOwn(JOB_TITLES, job ?? '') ? JOB_TITLES[job] : 'Make a change')

const OLD_JOB = { selfservice: 'ip', provision: 'network', editor: 'edit' }
const OLD_TASK = { record: 'dns', records: 'records', addresses: 'giveback' }

/** '#automate?job=…' for an old page's address, or '' for any other address. */
export function movedAddress(hash) {
  const h = String(hash ?? '').replace(/^#/, '')
  const cut = h.indexOf('?')
  const page = cut < 0 ? h : h.slice(0, cut)
  const rest = new URLSearchParams(cut < 0 ? '' : h.slice(cut + 1))
  if (page === 'demo-ready') return '#overview'
  if (page === 'automate' && ['branch', 'demo'].includes(rest.get('job'))) return '#overview'
  if (page === 'provision' && ['seed', 'site'].includes(rest.get('mode'))) return '#overview'
  // Tags on address blocks was removed on 2026-12-24: its links open the Editor's first step.
  if (rest.get('type') === 'tags' && (page === 'editor' || (page === 'automate' && rest.get('job') === 'edit'))) return '#automate?job=edit'
  if (!Object.hasOwn(OLD_JOB, page)) return ''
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
