// The three parts of Bloxsmith and the pages in each. One tab per part in the
// header, one row of pages beside the page's title, and one tick box per part
// (lib/groups.js) that takes the whole part away.
//
// A page is in one part only. One that is not named in `pages` still opens at
// its own address, and `under` says which tab beside the title is lit for it.
export const PARTS = [
  {
    id: 'dashboard', label: 'Dashboard',
    pages: [['overview', 'Overview'], ['network', 'Networks'], ['dns', 'DNS'], ['assets', 'Devices'], ['infra', 'Servers'], ['security', 'Security']],
    under: { daily: 'overview', incidents: 'overview', ai: '' },
  },
  {
    id: 'automation', label: 'Automation',
    pages: [['made', 'Made in Bloxsmith'], ['history', 'History'], ['deleted', 'Deleted', '#made?show=deleted']],
    under: { automate: '', selfservice: '', provision: '', editor: '', lists: '' },
  },
  {
    id: 'reports', label: 'Reports',
    pages: [['best-practices', 'Setup check'], ['value', 'Results'], ['drift', 'Compare a site'], ['visibility', 'Coverage gaps'], ['protected-names', 'Risky names'], ['chart', 'Charts'], ['health-report', 'Grid health']],
    under: { reports: 'best-practices', 'protected-demo': 'protected-names' },
  },
]

const holds = (part, id) => part.pages.some(([page]) => page === id) || Object.hasOwn(part.under, id)

/** The part a page is in, or undefined for Search result, which is in none. */
export const partOf = (id) => PARTS.find((part) => holds(part, ['audit', 'changes'].includes(id) ? 'history' : id))

/** Which page beside the title is lit: its own, or the one it belongs under. */
export function litPage(id, params = {}) {
  if (id === 'made') return params.show === 'deleted' ? 'deleted' : params.other === '1' ? '' : 'made'
  const part = partOf(id)
  return part && Object.hasOwn(part.under, id) ? part.under[id] : id
}

/** A part's pages that are switched on, as links. `allowed` is the App's own test. */
export const pagesIn = (part, allowed) => part.pages
  .filter(([id]) => allowed(id === 'deleted' ? 'made' : id))
  .map(([id, label, href]) => ({ id, label, href: href ?? `#${id}` }))

// Addresses of the lists of pages that the tabs replaced.
const OLD_LISTS = { investigate: '#network', reports: '#best-practices' }
/** The address that took an old one's place, with what the old one carried, or ''. */
export const movedPart = (hash) => {
  const [id, ...rest] = String(hash ?? '').replace(/^#/, '').split('?')
  if (/^(demo|lab)/.test(id) || (id === 'automate' && ['branch', 'demo'].includes(new URLSearchParams(rest.join('?')).get('job')))) return '#overview'
  if (id === 'changes') return ['#history', ...rest].join('?')
  if (id === 'audit') {
    const params = new URLSearchParams(rest.join('?'))
    params.set('view', 'audit')
    return '#history?' + params
  }
  return Object.hasOwn(OLD_LISTS, id) ? [OLD_LISTS[id], ...rest].join('?') : ''
}

// "+ New" on Automation: everything that makes something, then the jobs that
// change or remove one thing.
export const NEW_JOBS = [
  ['ip', 'IP address'], ['dns', 'DNS record'], ['network', 'Network'],
  ['lists', 'Blocked website', '#lists'], ['describe', 'Describe it to AI'],
]
export const CHANGE_JOBS = [
  ['giveback', 'Return an IP'], ['records', 'Edit a DNS record'], ['edit', 'Create or edit any item'],
  ['other', 'Delete any item', '#made?other=1'],
]
export const jobHref = ([id, , href]) => href ?? `#automate?job=${id}`
