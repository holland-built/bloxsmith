import { useProblemCount } from '../lib/problemCount.js'
import './CalmNav.css'

const icons = {
  Overview: <><path d="M3 10.5 10 4l7 6.5V17H12v-4H8v4H3z"/></>,
  DNS: <><circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2 2.2 3 4.5 3 7s-1 4.8-3 7c-2-2.2-3-4.5-3-7s1-4.8 3-7z"/></>,
  Addresses: <><rect x="3" y="4" width="14" height="12" rx="2"/><path d="M3 8h14M7 12h2M11 12h2"/></>,
  Servers: <><rect x="3" y="3.5" width="14" height="5.5" rx="1.5"/><rect x="3" y="11" width="14" height="5.5" rx="1.5"/><path d="M6 6.25h.01M6 13.75h.01"/></>,
  Security: <><path d="M10 3 4 5.5v4.5c0 3.5 2.6 6.2 6 7 3.4-.8 6-3.5 6-7V5.5z"/></>,
  History: <><circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.5 2"/></>,
  Settings: <><circle cx="10" cy="10" r="2.5"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"/></>,
}
const routes = { Overview: 'overview', DNS: 'dns', Addresses: 'network', Servers: 'infra', Security: 'security', History: 'history' }

function Icon({ name }) {
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>
}

export default function CalmNav({ tab, allowed, settings, settingsRef, logo, brand, children }) {
  // Hidden while Overview is still checking, and when nothing needs a look.
  const problems = useProblemCount()
  return <nav aria-label="Parts" className="calm-side">
    <button className="brand" onClick={brand} title="Edit brand" aria-label="Edit brand">
      {logo || <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 6.5 10 3l6 3.5v7L10 17l-6-3.5zM4 6.5 10 10l6-3.5M10 10v7"/></svg>}<span className="side-label">Bloxsmith</span>
    </button>
    <div className="menu">{Object.entries(routes).filter(([, id]) => allowed(id)).map(([name,id]) =>
      <a key={id} title={name} href={'#' + id} className={tab === id ? 'here' : ''} aria-current={tab === id ? 'page' : undefined}><Icon name={name}/><span className="side-label">{name}</span>
        {id === 'overview' && problems > 0 && <span className="count" aria-hidden="true" data-menu-count="">{problems}</span>}</a>)}</div>
    <div className="foot">{children}
      <button ref={settingsRef} title="Settings" className="calm-settings" onClick={settings}><Icon name="Settings"/><span className="side-label">Settings</span></button>
    </div>
  </nav>
}
