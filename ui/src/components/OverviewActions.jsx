import { JOB_TITLES } from '../lib/automateJobs.js'
import { pageOn, useGroups } from '../lib/groups.js'
import { PRESENT } from '../lib/presentLink.js'
import './OverviewActions.css'

// Drawn on the mockup's 24 by 24 grid.
const Icon = ({ d }) => <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>

const ACTIONS = [
  { href: '#automate?job=ip', label: JOB_TITLES.ip, icon: 'M9 3h6v5H9zM12 8v4M5 16v-4h14v4M2 16h6v5H2zM16 16h6v5h-6z' },
  { href: '#automate?job=branch', label: JOB_TITLES.branch, icon: 'M5 12h14M12 5v14' },
  { href: '#lists', label: 'Block a website', icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 6l12 12' },
]

/** The jobs people start from Overview, and the customer demo. The demo button
 *  goes with the Demo switch in Settings, like every other demo page. */
export default function OverviewActions() {
  const switches = useGroups()
  return (
    <nav className="ov-actions" aria-label="Start a job">
      {ACTIONS.map((a) => <a key={a.href} href={a.href}><Icon d={a.icon} />{a.label}</a>)}
      {pageOn(switches, 'demos') && <a className="ov-actions-demo" href={PRESENT.url}><Icon d="M6 4l13 8-13 8Z" />{PRESENT.label}</a>}
    </nav>
  )
}
