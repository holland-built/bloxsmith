// The jobs on Automate, and the old pages they came from. Self-Service
// (#selfservice) and the Editor became jobs on Automate on 2026-12-01; their
// addresses still work, and open the matching job with the same things filled
// in. #provision has no job here any more, so its address is left as it is and
// the app says it moved (App.jsx).
export const JOB_GROUPS = [
  ['Make', [
    ['ip', 'Reserve an IP'],
    ['dns', 'Add a DNS record'],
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

// Where a picked job opens: step 1 is What do you want to do, which Reserve an
// IP does not have, as it starts with a question of its own.
export const firstStep = (job) => (job === 'ip' ? 1 : 2)

/** The page's title, about block and Help heading while this job is open. */
export const jobPageTitle = (job) => (Object.hasOwn(JOB_TITLES, job ?? '') ? JOB_TITLES[job] : 'Make a change')

/**
 * The records page's title (UX round 3): looking at a zone's records is not an
 * edit, so it says "Records in acme.corp" until a record's Edit is pressed.
 * With no zone picked it keeps the job's own name.
 */
export function recordsTitle({ zone = '', editing = false } = {}) {
  if (editing) return JOB_TITLES.records
  const name = String(zone ?? '').trim().replace(/\.$/, '')
  return name ? `Records in ${name}` : JOB_TITLES.records
}

/** Sent by the records page when its title changes: { detail: title }. */
export const RECORDS_TITLE_EVENT = 'bx:records-title'

const OLD_JOB = { selfservice: 'ip', editor: 'edit' }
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
  if (!Object.hasOwn(OLD_JOB, page)) return ''
  let job = OLD_JOB[page]
  if (page === 'selfservice') {
    job = OLD_TASK[rest.get('task')] || job
    rest.delete('task')
  }
  rest.delete('job')
  const qs = rest.toString()
  return `#automate?job=${job}${qs ? `&${qs}` : ''}`
}

/** Swaps an old address for its new one, before any page reads it. */
export function followMovedAddress() {
  const to = movedAddress(window.location.hash)
  if (to) window.history.replaceState(window.history.state, '', to)
}
