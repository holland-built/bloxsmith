import { PAGE_INDEXES, PAGE_LINES } from '../lib/pageIndexes.js'
import { PAGE_NAMES } from '../lib/pageNames.js'
import { PageTitle } from './kit.jsx'
import { NavIcon } from './JobNav.jsx'
import './PageIndex.css'

// Drawn on the menu icons' 16 by 16 grid. The other signs are menu icons.
const PATHS = {
  network: 'M6 2h4v3.5H6zM8 5.5V8M3.5 10.5V8h9v2.5M1.5 10.5h4V14h-4zM10.5 10.5h4V14h-4z',
  dns: 'M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0zM2 8h12M8 2c2.2 1.8 2.2 10.2 0 12M8 2c-2.2 1.8-2.2 10.2 0 12',
  incident: 'M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0zM8 4.5V8l2.5 1.5',
}
const Sign = ({ name }) => PATHS[name] ? (
  <svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
) : <NavIcon name={name} size={18} />

const SIGNS = { network: 'network', dns: 'dns', assets: 'search', infra: 'inventory', security: 'risk', incidents: 'incident', 'protected-names': 'dns' }

// Investigate, Demos and Reports: one link to each page in the group, with the
// question or job it answers. It reads nothing from the server. `pages` is the
// App's list of pages that are switched on, so a page that is off is not here.
export default function PageIndex({ page, pages, title }) {
  const columns = PAGE_INDEXES[page]
    .map((c) => ({ ...c, pages: c.pages.map((id) => pages.find((p) => p.id === id)).filter(Boolean) }))
    .filter((c) => c.pages.length)
  return (
    <div className="px-6 py-5">
      <PageTitle>{title}</PageTitle>
      <div className="page-index" data-page-index={page}>
        {columns.map((c) => (
          <section key={c.heading} aria-labelledby={`index-${c.pages[0].id}`}>
            <h2 id={`index-${c.pages[0].id}`}>{c.heading}</h2>
            {c.real && <p className="page-index-real"><strong>Real changes.</strong> These jobs create and delete real items in the connected account. Use a separate demo account, never a customer’s.</p>}
            <ul>
              {c.pages.map((p) => (
                <li key={p.id}>
                  <a href={p.href || `#${p.id}`}>
                    {SIGNS[p.id] && <span className="page-index-sign"><Sign name={SIGNS[p.id]} /></span>}
                    <span className="page-index-text"><strong>{PAGE_NAMES[p.id]}</strong><span>{PAGE_LINES[p.id]}</span></span>
                    <span className="page-index-next"><NavIcon name="caret" size={14} /></span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
