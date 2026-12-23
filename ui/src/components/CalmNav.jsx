import { useEffect, useRef, useState } from 'react'
import { JOB_TITLES } from '../lib/automateJobs.js'
import { PAGE_NAMES } from '../lib/pageNames.js'
import { PRESENT, READINESS } from '../lib/presentLink.js'
import { useProblemCount } from '../lib/problemCount.js'
import './CalmNav.css'

const icons = {
  More: <path d="m5 8 5 5 5-5"/>,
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

const mainIds = new Set(Object.values(routes))
const saved = 'bloxsmith.more'
const pageLink = (id) => ({ id, href: '#' + id, label: PAGE_NAMES[id] })
const jobs = Object.entries(JOB_TITLES).map(([job, label]) => ({
  id: 'job-' + job, label, href: '#automate?job=' + job + (job === 'network' ? '&more=1' : ''),
}))

function moreLinks({ id, links }) {
  const extra = links.filter(link => !mainIds.has(link.id))
  switch (id) {
    case 'dashboard': return [...extra, ...['ai', 'daily', 'incidents'].map(pageLink)]
    case 'automation': return [
      pageLink('automate'), { ...pageLink('lists'), label: 'Block websites' }, ...extra,
      { id: 'audit', label: 'Audit log', href: '#history?view=audit' },
      ...jobs.filter(job => job.id !== 'job-demo'),
      { id: 'other', label: 'Delete any item', href: '#made?other=1' },
    ]
    case 'demos': return [
      ...extra, jobs.find(job => job.id === 'job-demo'),
      ...['demo-data', 'demo', 'lab', 'protected-demo'].map(pageLink),
      ...[PRESENT, READINESS].map(link => ({ ...link, href: link.url })),
    ]
    default: return extra
  }
}

function currentPage(tab, params) {
  if (tab === 'history' && params.view === 'audit') return 'audit'
  if (tab === 'made') return params.show === 'deleted' ? 'deleted' : params.other === '1' ? 'other' : tab
  if (tab === 'automate' && Object.hasOwn(JOB_TITLES, params.job)) return 'job-' + params.job
  return tab
}

function More({ links, current }) {
  const [remember, setRemember] = useState(() => {
    try { return localStorage.getItem(saved) === '1' } catch { return false }
  })
  const [phone, setPhone] = useState(() => matchMedia('(max-width: 639px)').matches)
  const [flyout, setFlyout] = useState(false)
  const [closed, setClosed] = useState(null)
  const button = useRef(null)
  useEffect(() => {
    const media = matchMedia('(max-width: 639px)')
    const resize = () => { setPhone(media.matches); setFlyout(false) }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const active = links.some(link => link.id === current)
  // On phones the list covers the page, so only show it on request.
  const open = phone ? flyout : remember || (active && closed !== current)
  useEffect(() => {
    setClosed(null)
    setFlyout(false)
  }, [current])
  useEffect(() => {
    // scrollIntoView on the current link changes where Chromium starts Tab.
    // Move only the list's scrollbar, leaving the page and keyboard alone.
    const menu = button.current?.closest('.menu')
    const link = menu?.querySelector('[aria-current]')
    if (!link) return
    const list = (phone && link.closest('.calm-more')) || menu
    const bounds = list.getBoundingClientRect()
    const row = link.getBoundingClientRect()
    if (row.top < bounds.top) list.scrollTop += row.top - bounds.top
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom
  }, [current, open, phone])
  useEffect(() => {
    if (!flyout) return
    function dismiss(e) {
      if (e.key === 'Escape') {
        setFlyout(false)
        button.current?.focus()
      } else if (e.type === 'click' && !button.current?.contains(e.target)) setFlyout(false)
    }
    document.addEventListener('keydown', dismiss)
    document.addEventListener('click', dismiss)
    return () => {
      document.removeEventListener('keydown', dismiss)
      document.removeEventListener('click', dismiss)
    }
  }, [flyout])
  function toggle() {
    if (phone) return setFlyout(!flyout)
    setRemember(!open)
    setClosed(open ? current : null)
    try { localStorage.setItem(saved, open ? '0' : '1') } catch { /* Session only */ }
  }
  return <>
    <button type="button" ref={button} className="more-toggle" aria-expanded={open} onClick={toggle}>
      <Icon name="More"/><span className="side-label">More</span>
    </button>
    {open && <div className="calm-more">
      {links.map(({ id, href, label }) => <a key={id} href={href} className={id === current ? 'here' : ''}
        aria-current={id === current ? 'page' : undefined}>{label}</a>)}
    </div>}
  </>
}

export default function CalmNav({ tab, params, parts, allowed, settings, settingsRef, logo, brand, children }) {
  // Hidden while Overview is still checking, and when nothing needs a look.
  const problems = useProblemCount()
  const current = currentPage(tab, params)
  const links = parts.flatMap(moreLinks)
  return <nav aria-label="Parts" className="calm-side">
    <button className="brand" onClick={brand} title="Edit brand" aria-label="Edit brand">
      {logo || <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 6.5 10 3l6 3.5v7L10 17l-6-3.5zM4 6.5 10 10l6-3.5M10 10v7"/></svg>}<span className="side-label">Bloxsmith</span>
    </button>
    <div className="menu">{Object.entries(routes).filter(([, id]) => allowed(id)).map(([name,id]) =>
      <a key={id} title={name} href={'#' + id} className={current === id ? 'here' : ''} aria-current={current === id ? 'page' : undefined}><Icon name={name}/><span className="side-label">{name}</span>
        {id === 'overview' && problems > 0 && <span className="count" aria-hidden="true" data-menu-count="">{problems}</span>}</a>)}
      {links.length > 0 && <More links={links} current={current} />}
    </div>
    <div className="foot">{children}
      <button ref={settingsRef} title="Settings" className="calm-settings" onClick={settings}><Icon name="Settings"/><span className="side-label">Settings</span></button>
    </div>
  </nav>
}
