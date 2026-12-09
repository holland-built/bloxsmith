import { useEffect, useState } from 'react'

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
  close: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
  caret: 'M4 6l4 4 4-4',
}

export const NavIcon = ({ name, size = 16 }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
)

// Saved names from the previous five groups are discarded. The current
// page opens its group, so an old saved menu cannot hide where you are.
const OPEN_KEY = 'bloxsmith.nav.open'
export function readOpen(groups) {
  try {
    const saved = JSON.parse(localStorage.getItem(OPEN_KEY) || '[]')
    return new Set(Array.isArray(saved) ? saved.filter((id) => groups.some((g) => g.id === id)) : [])
  } catch {
    return new Set()
  }
}

export function JobRail({ tab, groups, tabs, logo }) {
  const groupOf = (id) => groups.find((g) => g.tabIds.includes(id))?.id
  const [open, setOpen] = useState(() => {
    const saved = readOpen(groups)
    if (groupOf(tab)) saved.add(groupOf(tab))
    return saved
  })
  const [seenTab, setSeenTab] = useState(tab)
  if (tab !== seenTab) {
    setSeenTab(tab)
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
          {groups.map((g) => (
            <div key={g.id} data-nav-group={g.id} className="menu-group">
              <button type="button" className="menu-group-heading" aria-label={`${g.label} pages`}
                aria-expanded={open.has(g.id)} aria-controls={`nav-${g.id}`} onClick={() => toggle(g.id)}>
                <span>{g.label}</span><span className="menu-group-caret" aria-hidden="true"><NavIcon name="caret" /></span>
              </button>
              {open.has(g.id) && (
                <div id={`nav-${g.id}`} role="group" aria-label={g.label}>
                  {g.note && <p className="menu-group-note">{g.note}</p>}
                  {g.tabIds.map((id) => {
                    const page = tabs.find((t) => t.id === id)
                    if (!page) return null
                    return <div key={id}>
                      {g.subheadings?.[id] && <p className="menu-subheading">{g.subheadings[id]}</p>}
                      <a href={page.href || `#${id}`} aria-current={id === tab ? 'page' : undefined} className="menu-page">{page.label}</a>
                    </div>
                  })}
                </div>
              )}
            </div>
          ))}
        </nav>
      </div>
    </div>
  )
}
