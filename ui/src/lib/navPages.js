// Membership belongs to each page. Filtering out a sibling must not take
// away the heading above the pages that remain.
export function navPages(group, tabs) {
  const pages = group.tabIds.map((id) => tabs.find((t) => t.id === id)).filter(Boolean)
  return pages.map((page, i) => ({ ...page,
    heading: group.subheadings?.[page.id] !== group.subheadings?.[pages[i - 1]?.id] ? group.subheadings?.[page.id] : '',
  }))
}

// The page a group's name opens, in both views: its own page, or its first page
// that is on.
export function groupPage(group, tabs) {
  if (group.href) return { id: group.id, href: group.href }
  const first = tabs.find((t) => t.id === group.tabIds[0])
  return { id: first.id, href: first.href || `#${first.id}`, label: first.label }
}

// The pages listed under a group's name: all but the one the name stands for.
const NAMED = { overview: 'overview', 'make-a-change': 'automate', history: 'changes' }
export const pagesUnder = (group, tabs) => navPages(group, tabs).filter((p) => p.id !== NAMED[group.id])

// The Novice menu: five of the six groups, each opening one page, with a few
// words on what it is for. Reports and the pages inside the groups are one
// click away under ALL_PAGES.
export const ALL_PAGES = 'All pages, reports and settings · Advanced'
const NOVICE = {
  overview: ['overview', 'Find urgent problems'],
  investigate: ['search', 'Check names and IPs'],
  'make-a-change': ['plus', 'Preview a job first'],
  history: ['history', 'Find or undo changes'],
  demos: ['demo', 'Practise or prepare a demo'],
}

// `groups` and `tabs` are already without what is switched off. With Overview
// itself off, the choice carries the name of the page it does open.
export function noviceMenu(groups, tabs) {
  return groups.filter((g) => NOVICE[g.id]).map((g) => {
    const page = groupPage(g, tabs)
    const [icon, hint] = NOVICE[g.id]
    return { id: g.id, icon, hint, pageId: page.id,
      // Whether a page is inside this choice. Ask AI has its own place in the header.
      here: (tab) => tab !== 'ai' && (tab === g.id || g.tabIds.includes(tab)),
      label: g.id === 'overview' ? page.label : g.label,
      href: page.href }
  })
}
