import { ALL_PAGES } from '../lib/navPages.js'
import { NavIcon } from './JobNav.jsx'
import './novice.css'

// The choice you are inside of is marked even when the page is one further in.
export default function NoviceRail({ tab, choices, onAllPages }) {
  return <>
    {choices.map((e) => (
      <a key={e.id} href={e.href} data-value={e.id} className="novice-link" aria-label={e.label} aria-describedby={`novice-${e.id}`}
        aria-current={e.pageId === tab ? 'page' : e.here(tab) ? 'true' : undefined}>
        <NavIcon name={e.icon} size={18} />
        <span><strong>{e.label}</strong><small id={`novice-${e.id}`}>{e.hint}</small></span>
      </a>
    ))}
    <button type="button" className="novice-all" data-value="all" data-all-pages="" onClick={onAllPages}><NavIcon name="menu" size={18} /><span>{ALL_PAGES}</span></button>
  </>
}
