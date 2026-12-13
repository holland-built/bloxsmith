import { PAGE_INDEXES, PAGE_LINES, PAGE_NAMES } from '../lib/pageNames.js'
import { PageTitle } from './kit.jsx'
import { NavIcon } from './JobNav.jsx'
import './PageIndex.css'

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
                    {SIGNS[p.id] && <span className="page-index-sign"><NavIcon name={SIGNS[p.id]} size={18} /></span>}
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
