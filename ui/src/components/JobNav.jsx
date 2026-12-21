// The app's line icons, drawn on a 16 by 16 grid. (The side menu they were made
// for is gone; the file keeps its name because many files import it.)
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

export const NavIcon = ({ name, size = 16 }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
)
