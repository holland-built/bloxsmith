import { useEffect, useState } from 'react'
import { ALL_PAGES, navPages, noviceMenu } from '../lib/navPages.js'

const ICONS = {
  overview: 'M2.5 2.5h4.5v5h-4.5zM9 2.5h4.5v3H9zM9 7.5h4.5v6H9zM2.5 9.5h4.5v4h-4.5z',
  automate: 'M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z',
  daily: 'M3 2.5h10v11H3zM5.5 6h5M5.5 8.5h5M5.5 11h3',
  chart: 'M2.5 13.5h11M4.5 11V7.5M8 11V3.5M11.5 11V6',
  dashboard: 'M1.5 8.5h3l2-5 3 9 2-4h3',
  inventory: 'M2.5 3h11v3.5h-11zM2.5 9.5h11V13h-11zM5 4.75h.01M5 11.25h.01',
  risk: 'M8 1.7 13 3.5v4c0 3.2-2.1 5.5-5 6.8-2.9-1.3-5-3.6-5-6.8v-4z',
  demo: 'M2.5 5.5h9L9 3M13.5 10.5h-9L7 13',
  ask: 'M2.5 3h11v8H7l-3 2.5V11H2.5z',
  menu: 'M2.5 4h11M2.5 8h11M2.5 12h11',
  search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM14 14l-3.4-3.4',
  plus: 'M8 3v10M3 8h10',
  history: 'M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2v3h3M8 5v3l2 1.5',
  close: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
  caret: 'M4 6l4 4 4-4',
}

export const NavIcon = ({ name, size = 16 }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
)

// Novice: five choices and the way to everything else. The choice you are
// inside of is marked even when the page is one further in.
function NoviceRail({ tab, groups, tabs, groupOf, onAllPages }) {
  return <>
    {noviceMenu(groups, tabs).map((e) => (
      <a key={e.id} href={e.href} className="novice-link" aria-label={e.label} aria-describedby={`novice-${e.id}`}
        aria-current={e.pageId === tab ? 'page' : groupOf(tab) === e.id && tab !== 'ai' ? 'true' : undefined}>
        <NavIcon name={e.icon} size={18} />
        <span><strong>{e.label}</strong><small id={`novice-${e.id}`}>{e.hint}</small></span>
      </a>
    ))}
    <button type="button" className="novice-all" data-all-pages="" onClick={onAllPages}><NavIcon name="menu" size={18} /><span>{ALL_PAGES}</span></button>
  </>
}

// The menu had three groups until 2026-12-13. A group someone left open then
// opens the groups its pages moved to; a name nobody knows is ignored. A group
// that is switched off in Settings keeps its saved choice until it is back.
// With nothing readable saved, as on a first visit, every group is open.
const OPEN_KEY = 'bloxsmith.nav.open'
const GROUP_IDS = ['overview', 'investigate', 'make-a-change', 'history', 'demos', 'reports']
const MOVED_GROUPS = {
  dashboard: ['overview', 'investigate', 'history', 'reports'],
  automate: ['make-a-change', 'history'],
  demo: ['demos'],
}
// eslint-disable-next-line react/only-export-components
export function readOpen() {
  try {
    const saved = JSON.parse(localStorage.getItem(OPEN_KEY))
    if (!Array.isArray(saved)) return new Set(GROUP_IDS)
    const now = saved.flatMap((id) => (Object.hasOwn(MOVED_GROUPS, id) ? MOVED_GROUPS[id] : [id]))
    return new Set(now.filter((id) => GROUP_IDS.includes(id)))
  } catch {
    return new Set(GROUP_IDS)
  }
}

// One menu in both views, so the groups someone left open are still open when
// they come back to Advanced.
export function JobRail({ tab, groups, tabs, logo, view, onAllPages }) {
  const groupOf = (id) => groups.find((g) => g.id === id || g.tabIds.includes(id))?.id
  const [open, setOpen] = useState(() => {
    const saved = readOpen()
    if (groupOf(tab)) saved.add(groupOf(tab))
    return saved
  })
  // The group is part of "where": Grid health report joins the menu only once
  // its account's switch has been read, and its group must open then.
  const where = `${tab}:${groupOf(tab) || ''}`
  const [seen, setSeen] = useState(where)
  if (where !== seen) {
    setSeen(where)
    const id = groupOf(tab)
    if (id && !open.has(id)) setOpen(new Set(open).add(id))
  }
  useEffect(() => {
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...open])) } catch { /* The menu still works without storage. */ }
  }, [open])
  const toggle = (id) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpen(next)
  }
  return (
    <div data-job-column="" className="frame-rail" data-full="" style={{ width: 256 }}>
      <div className="frame-rail-inner">
        <div className="frame-rail-head">
          {logo}
          <strong className="frame-rail-name">Bloxsmith</strong>
        </div>
        <nav aria-label="Pages" data-job-rail="" className="frame-nav" style={{ padding: 12 }}>
          {view === 'novice' ? <NoviceRail tab={tab} groups={groups} tabs={tabs} groupOf={groupOf} onAllPages={onAllPages} /> : groups.map((g) => (
            <div key={g.id} data-nav-group={g.id} className="menu-group">
              {/* A group with a page of its own: the name opens that page, and the
                  caret beside it still folds the group. */}
              <div className="menu-group-row">
              {g.href && <a href={g.href} aria-current={g.id === tab ? 'page' : undefined} className="menu-page menu-group-link">{g.label}</a>}
              <button type="button" className="menu-group-heading" aria-label={`${g.label} pages`}
                aria-expanded={open.has(g.id)} aria-controls={`nav-${g.id}`} onClick={() => toggle(g.id)}>
                {!g.href && <span>{g.label}</span>}<span className="menu-group-caret" aria-hidden="true"><NavIcon name="caret" /></span>
              </button>
              </div>
              {open.has(g.id) && (
                <div id={`nav-${g.id}`} role="group" aria-label={g.label}>
                  {g.note && <p className="menu-group-note">{g.note}</p>}
                  {navPages(g, tabs).map((page) => <div key={page.id}>
                    {page.heading && <p className="menu-subheading">{page.heading}</p>}
                    <a href={page.href || `#${page.id}`} aria-current={page.id === tab ? 'page' : undefined} className="menu-page">{page.label}</a>
                  </div>)}
                </div>
              )}
            </div>
          ))}
        </nav>
      </div>
    </div>
  )
}
