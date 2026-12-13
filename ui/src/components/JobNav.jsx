import { lazy, useEffect, useState } from 'react'
import ControlBoundary from './ax/ControlBoundary.jsx'
import { ALL_PAGES, groupPage, noviceMenu, pagesUnder } from '../lib/navPages.js'

const ICONS = {
  overview: 'M2.5 2.5h4.5v5h-4.5zM9 2.5h4.5v3H9zM9 7.5h4.5v6H9zM2.5 9.5h4.5v4h-4.5z',
  chart: 'M2.5 13.5h11M4.5 11V7.5M8 11V3.5M11.5 11V6',
  inventory: 'M2.5 3h11v3.5h-11zM2.5 9.5h11V13h-11zM5 4.75h.01M5 11.25h.01',
  risk: 'M8 1.7 13 3.5v4c0 3.2-2.1 5.5-5 6.8-2.9-1.3-5-3.6-5-6.8v-4z',
  demo: 'M2 2.5h12v9H2zM8 11.5V14M5 14h6M6.7 5l3.3 2-3.3 2z',
  network: 'M6 2h4v3.3H6zM8 5.3V8M3.3 10.7V8h9.4v2.7M1.3 10.7h4V14h-4zM10.7 10.7h4V14h-4z',
  lock: 'M3.3 7h9.4v7H3.3zM5.3 7V4.7a2.7 2.7 0 1 1 5.4 0V7',
  check: 'M2.5 8.5 6 12l7.5-8',
  help: 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M6.2 6.2a1.9 1.9 0 1 1 2.6 1.75c-.5.2-.8.6-.8 1.1v.4M8 11.6h.01',
  settings: 'M2 5h7M13 5h1M2 11h1M7 11h7M12.6 5a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 1 1 3.2 0M6.6 11a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 1 1 3.2 0',
  ask: 'M2.5 3h11v8H7l-3 2.5V11H2.5z',
  menu: 'M2.5 4h11M2.5 8h11M2.5 12h11',
  search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM14 14l-3.4-3.4',
  plus: 'M8 3v10M3 8h10',
  history: 'M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2v3h3M8 5v3l2 1.5',
  refresh: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2v3h-3',
  caret: 'M4 6l4 4 4-4',
}

// eslint-disable-next-line react/only-export-components
export const GROUP_ICONS = { overview: 'overview', investigate: 'search', 'make-a-change': 'plus', history: 'history', demos: 'demo', reports: 'chart' }

export const NavIcon = ({ name, size = 16 }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
)

// Novice: five choices and the way to everything else. Its drawing loads only in
// Novice; until then, or if it cannot load, the same choices show as plain links.
const NoviceRail = lazy(() => import('./NoviceRail.jsx'))
function NoviceChoices({ tab, groups, tabs, onAllPages }) {
  const choices = noviceMenu(groups, tabs)
  return (
    <ControlBoundary fallback={<>
      {choices.map((e) => <a key={e.id} href={e.href} data-value={e.id} className="menu-page">{e.label}</a>)}
      <button type="button" data-value="all" className="menu-group-heading" onClick={onAllPages}>{ALL_PAGES}</button>
    </>}>
      <NoviceRail tab={tab} choices={choices} onAllPages={onAllPages} />
    </ControlBoundary>
  )
}

// The menu had three groups until 2026-12-13. A group someone left open then
// opens the groups its pages moved to; a name nobody knows is ignored. A group
// that is switched off in Settings keeps its saved choice until it is back.
// With nothing readable saved this is null: only the group you are in is open,
// and nothing is saved until someone opens or folds a group.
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
    if (!Array.isArray(saved)) return null
    const now = saved.flatMap((id) => (Object.hasOwn(MOVED_GROUPS, id) ? MOVED_GROUPS[id] : [id]))
    return new Set(now.filter((id) => GROUP_IDS.includes(id)))
  } catch {
    return null
  }
}

// One menu in both views, so the groups someone left open are still open when
// they come back to Advanced.
export function JobRail({ tab, groups, tabs, logo, foot, view, onAllPages }) {
  const groupOf = (id) => groups.find((g) => g.id === id || g.tabIds.includes(id))?.id
  const here = groupOf(tab)
  const [saved, setOpen] = useState(() => {
    const was = readOpen()
    if (here) was?.add(here)
    return was
  })
  const open = saved ?? new Set(here ? [here] : [])
  // The group is part of "where": Grid health report joins the menu only once
  // its account's switch has been read, and its group must open then.
  const where = `${tab}:${here || ''}`
  const [seen, setSeen] = useState(where)
  if (where !== seen) {
    setSeen(where)
    if (saved && here && !open.has(here)) setOpen(new Set(open).add(here))
  }
  useEffect(() => {
    if (saved) try { localStorage.setItem(OPEN_KEY, JSON.stringify([...saved])) } catch { /* The menu still works without storage. */ }
  }, [saved])
  const toggle = (id) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpen(next)
  }
  return (
    <div data-job-column="" className="frame-rail">
      <div className="frame-rail-inner">
        <div className="frame-rail-head">
          {logo}
          <strong className="frame-rail-name">Bloxsmith</strong>
        </div>
        <nav aria-label="Pages" data-job-rail="" className="frame-nav">
          {view === 'novice' ? <NoviceChoices tab={tab} groups={groups} tabs={tabs} onAllPages={onAllPages} /> : groups.map((g) => {
            // The name opens the group's page, and the caret beside it folds the rest.
            const own = groupPage(g, tabs)
            const pages = pagesUnder(g, tabs)
            const listed = pages.some((page) => page.id === own.id)
            return <div key={g.id} data-nav-group={g.id} className="menu-group">
              <div className="menu-group-row">
              <a href={own.href} aria-current={own.id === tab && !listed ? 'page' : undefined} className="menu-page menu-group-link"><NavIcon name={GROUP_ICONS[g.id]} size={18} />{g.label}</a>
              {pages.length > 0 && <button type="button" className="menu-group-heading" aria-label={`${g.label} pages`}
                aria-expanded={open.has(g.id)} aria-controls={`nav-${g.id}`} onClick={() => toggle(g.id)}>
                <span className="menu-group-caret" aria-hidden="true"><NavIcon name="caret" /></span>
              </button>}
              </div>
              {pages.length > 0 && open.has(g.id) && (
                <div id={`nav-${g.id}`} role="group" aria-label={g.label}>
                  {g.note && <p className="menu-group-note">{g.note}</p>}
                  {pages.map((page) => <div key={page.id}>
                    {page.heading && <p className="menu-subheading">{page.heading}</p>}
                    <a href={page.href || `#${page.id}`} aria-current={page.id === tab ? 'page' : undefined} className="menu-page">{page.label}</a>
                  </div>)}
                </div>
              )}
            </div>
          })}
        </nav>
        <div className="frame-foot">{foot}</div>
      </div>
    </div>
  )
}
