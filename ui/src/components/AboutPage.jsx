import { useState } from 'react'
import pages from '../../../docs/TABS.md?about'
import { pageAbout } from '../lib/pageAbout.js'
import { PageTitle } from './kit.jsx'
import './AboutPage.css'

// What the page is for and whether it can change anything, on one line under the
// title. When to use it and what exactly it can change are one press away, and
// fetched then, because every page would otherwise download all pages' words.
export default function AboutPage({ page, title = false }) {
  const [more, setMore] = useState(null)
  if (!pages[page]) return null
  const [what, changes] = pages[page]
  const open = (e) => {
    if (!e.currentTarget.open || (more?.page === page && !more.failed)) return
    import('../../../docs/TABS.md?about-more').then(
      (m) => setMore({ page, rows: pageAbout(m.default, page).slice(1) }),
      () => setMore({ page, failed: true, rows: [{ label: 'Could not load', text: 'Reload the page and try again.' }] }))
  }
  return (
    <>
      {title && <PageTitle>{page}</PageTitle>}
      <details key={page} data-about-page={page} className="about-page" onToggle={open}>
        <summary>
          <span className="about-what">{what}</span>
          <span className="about-mark" data-changes={changes ? '' : undefined}>
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              {changes ? <path d="M8 2 14 13H2zM8 6v3M8 11h.01" /> : <><rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5 7V5a3 3 0 0 1 6 0v2" /></>}
            </svg>
            {changes ? 'Changes your Infoblox' : 'Read only'}
          </span>
          <span className="about-more">About this page</span>
        </summary>
        {more?.page === page && <dl>
          {more.rows.map(({ label, text }) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
        </dl>}
      </details>
    </>
  )
}
