import { Component, Suspense, lazy, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
// Every tab is fetched on demand. Before this, all 15 were static imports and
// the app shipped as one ~903 KB file, so opening #provision — a tab with no
// charts on it at all — still downloaded recharts and the other 14 tabs.
//
// Overview is lazy too, deliberately. The landing tab comes from the URL hash
// (Overview when there is none), and someone who opens #security never
// renders Overview at all — an eager Overview is pure dead weight on every one
// of those loads, and it carries recharts with it.
//
// The TABS entries below keep exactly the shape they had (`{ id, label, el }`),
// so the DEV completeness check and the Palette are untouched by this.
const Overview = lazy(() => import('./tabs/Overview.jsx'))
const Daily = lazy(() => import('./tabs/Daily.jsx'))
const Network = lazy(() => import('./tabs/Network.jsx'))
const Dns = lazy(() => import('./tabs/Dns.jsx'))
const Security = lazy(() => import('./tabs/Security.jsx'))
const Infra = lazy(() => import('./tabs/Infra.jsx'))
const Assets = lazy(() => import('./tabs/Assets.jsx'))
const Incidents = lazy(() => import('./tabs/Incidents.jsx'))
const Audit = lazy(() => import('./tabs/Audit.jsx'))
const Changes = lazy(() => import('./tabs/Changes.jsx'))
const Drift = lazy(() => import('./tabs/Drift.jsx'))
const SiteLists = lazy(() => import('./tabs/SiteLists.jsx'))
const ProtectedNames = lazy(() => import('./tabs/ProtectedNames.jsx'))
const Made = lazy(() => import('./tabs/Made.jsx'))
const HealthReport = lazy(() => import('./tabs/HealthReport.jsx'))
const BestPractices = lazy(() => import('./tabs/BestPractices.jsx'))
const Value = lazy(() => import('./tabs/Value.jsx'))
const Visibility = lazy(() => import('./tabs/Visibility.jsx'))
const Ai = lazy(() => import('./tabs/Ai.jsx'))
const ChartBuilder = lazy(() => import('./tabs/ChartBuilder.jsx'))
const DemoServer = lazy(() => import('./tabs/DemoServer.jsx'))
const Lab = lazy(() => import('./tabs/Lab.jsx'))
const Automate = lazy(() => import('./tabs/AutomatePage.jsx'))
const PageIndex = lazy(() => import('./components/PageIndex.jsx'))
const DossierPage = lazy(() => import('./components/DossierPage.jsx'))
import { FOCUS_RING, PageHelp, Skeleton } from './components/ui.jsx'
import { MACHINE_TEXT } from './lib/machineText.js'
import { closeSearch, leaveSearch, openSearch, useSearch } from './lib/openSearch.js'
import UpdateButton from './components/UpdateButton.jsx'
import { updateReady, useUpdate } from './lib/updateState.js'
import ConnStatus, { LastRead, RefreshControl } from './components/ConnStatus.jsx'
import VaultGate from './components/VaultGate.jsx'
// The Settings sheet is fetched when it is first opened. It is 19 KB that no
// first paint needs, and with it in the entry file #provision went over the
// budget tests/bundle-budget.spec.ts holds it to.
const TenantManager = lazy(() => import('./components/TenantManager.jsx'))
const SetupChecklist = lazy(() => import('./components/SetupChecklist.jsx'))
// The phone's All pages menu. A computer never shows it, so only a phone fetches
// it at the start; anywhere else it comes when a narrowed window opens it.
const loadPhoneMenu = () => import('./components/PhoneMenu.jsx')
let phoneMenu = lazy(loadPhoneMenu)
if (window.matchMedia('(max-width: 767px)').matches) loadPhoneMenu().then((m) => { phoneMenu = m.default }, () => { /* Opening it says so. */ })
// Once fetched it is drawn in the same step as the press, so the next key lands
// in it. The state keeps one copy for as long as the menu is open.
function PhoneMenu(props) {
  const [Panel] = useState(() => phoneMenu)
  return <Panel {...props} />
}
// The Cmd+K search. Until its file arrives its box is already there to type in.
const Palette = lazy(() => import('./components/Palette.jsx'))
function Search(props) {
  const search = useSearch()
  return search && (
    <SettingsBoundary what="Search" onClose={leaveSearch}>
      <Suspense fallback={<>
        <button type="button" tabIndex={-1} aria-label="Close search" className="fixed inset-0 z-[200] cursor-default bg-[var(--color-scrim)]" onClick={leaveSearch} />
        <div role="dialog" aria-label="Command palette" className="search-wait">
          <input {...MACHINE_TEXT} autoFocus aria-label="Search tabs, IP or hostname" placeholder="Search… (tabs, IP, hostname)"
            onChange={(e) => { search.text = e.target.value; search.enter = false }} onKeyDown={(e) => { if (e.key === 'Enter') search.enter = true; else if (e.key === 'Tab') e.preventDefault() }} />
        </div>
      </>}><Palette {...props} search={search} onClose={closeSearch} /></Suspense>
    </SettingsBoundary>
  )
}
const ViewOffer = lazy(() => import('./components/ViewOffer.jsx'))
const BrandEdit = lazy(() => import('./components/BrandEdit.jsx'))
// Puts the saved spacing on <html> before the first paint. This module used to
// arrive through the Settings sheet's own imports; now that the sheet loads
// late, it has to be asked for here or a saved Compact would wait for Settings
// to be opened.
import './lib/density.js'
import { JOB_TITLES, jobPageTitle } from './lib/automateJobs.js'
import { PRESENT } from './lib/presentLink.js'
import { INDEX_IDS, JOB_WORDS, PAGE_NAMES, PAGE_WORDS } from './lib/pageNames.js'
const DocsPanel = lazy(() => import('./components/DocsPanel.jsx'))
const HeaderHelp = lazy(() => import('./components/HeaderHelp.jsx'))
import AboutPage from './components/AboutPage.jsx'
import { useHashParams } from './lib/hash.js'
import HeaderOrder from './components/HeaderOrder.jsx'
import { followHeader } from './lib/headerHeight.js'
import OneBox from './components/OneBox.jsx'
import { JobRail, NavIcon } from './components/JobNav.jsx'
import { navPages } from './lib/navPages.js'
import { setView, useOffer, useView } from './lib/view.js'
import ViewSwitch from './components/ViewSwitch.jsx'
import PurposeSwitch from './components/PurposeSwitch.jsx'
import ControlBoundary from './components/ax/ControlBoundary.jsx'
import './components/frame.css'
import { ThemeToggle } from './components/ThemeSwitch.jsx'
import { BrandLogoImg } from './components/BrandLogo.jsx'
import { useWriteTarget } from './lib/writeTarget.js'
import { offNames, PAGE_GROUPS, pageOn, jobOn, useGroups } from './lib/groups.js'

const Provision = lazy(() => import('./tabs/Provision.jsx'))
const DemoData = () => (
  <div className="px-6 py-5">
    <AboutPage page="Regional sites" title />
    <Provision mode="seed" />
  </div>
)

const TABS = [
  { id: 'overview', label: PAGE_NAMES.overview, el: Overview },
  { id: 'daily', label: PAGE_NAMES.daily, el: Daily },
  { id: 'best-practices', label: PAGE_NAMES['best-practices'], el: BestPractices },
  { id: 'health-report', label: PAGE_NAMES['health-report'], el: HealthReport },
  { id: 'value', label: PAGE_NAMES.value, el: Value },
  { id: 'visibility', label: PAGE_NAMES.visibility, el: Visibility },
  { id: 'network', label: PAGE_NAMES.network, el: Network },
  { id: 'dns', label: PAGE_NAMES.dns, el: Dns },
  { id: 'security', label: PAGE_NAMES.security, el: Security },
  { id: 'infra', label: PAGE_NAMES.infra, el: Infra },
  // Assets sits after Infra, not at the end: Infra's "Asset Discovery" tile is
  // where an operator first sees an asset count, and this is the tab that
  // answers the next question. A read-only tab appended after the write-capable
  // ones would also break the read-then-write ordering the nav already has.
  { id: 'assets', label: PAGE_NAMES.assets, el: Assets },
  { id: 'incidents', label: PAGE_NAMES.incidents, el: Incidents },
  { id: 'audit', label: PAGE_NAMES.audit, el: Audit },
  // Changes reads the same CSPAudit feed Audit does, windowed to the last 24
  // hours and grouped by what was touched — so it sits next to its source, not
  // with the write-capable tabs whose name it shares.
  { id: 'changes', label: PAGE_NAMES.changes, el: Changes },
  { id: 'automate', label: PAGE_NAMES.automate, el: Automate },
  { id: 'selfservice', label: PAGE_NAMES.selfservice, el: Automate, href: '#automate?job=ip', gate: 'network' },
  { id: 'provision', label: PAGE_NAMES.provision, el: Automate, href: '#automate?job=network&more=1', gate: 'network' },
  { id: 'editor', label: PAGE_NAMES.editor, el: Automate, href: '#automate?job=edit', gate: 'network' },
  { id: 'demo-data', label: PAGE_NAMES['demo-data'], el: DemoData, gate: 'demo' },
  { id: 'demo-ready', label: PAGE_NAMES['demo-ready'], el: Automate, href: '#automate?job=demo', gate: 'demo' },
  { id: 'drift', label: PAGE_NAMES.drift, el: Drift },
  { id: 'lists', label: PAGE_NAMES.lists, el: SiteLists },
  { id: 'protected-names', label: PAGE_NAMES['protected-names'], el: ProtectedNames },
  { id: 'protected-demo', label: PAGE_NAMES['protected-demo'], el: ProtectedNames },
  { id: 'made', label: PAGE_NAMES.made, el: Made },
  { id: 'demo', label: PAGE_NAMES.demo, el: DemoServer },
  { id: 'lab', label: PAGE_NAMES.lab, el: Lab },
  { id: 'ai', label: PAGE_NAMES.ai, el: Ai },
  { id: 'chart', label: PAGE_NAMES.chart, el: ChartBuilder },
]

// Pages that are routable but are NOT in the nav and NOT in the palette's
// tab-jump list. `#dossier?q=…` is reached from the palette's indicator row and
// from the Ask AI tab's lookup card; it is a view of one thing you searched for, so
// there is nothing for a nav entry to point at until you have searched.
//
// The split matters, and it is the reason this is a second array rather than a
// 16th TABS entry: `TABS` is what the nav groups and the Palette consume, and
// both would be wrong to list this. `PAGES` is what routing consumes.
// The label is here only so the header's "Tab —" readout has something to say
// on a hidden page; nothing iterates HIDDEN_PAGES to build a menu.
const HIDDEN_PAGES = [{ id: 'dossier', label: 'Search result', el: DossierPage }]

function hashTab() {
  // '#automate?job=ip' deep-links: tab id is the part before '?'
  const h = location.hash.replace('#', '').split('?')[0]
  // #home was the Inbox page (v3.108); old links and bookmarks land on Overview.
  return PAGES.some((t) => t.id === h) ? h : 'overview'
}

// ---------- group nav ----------
//
// 14 tabs used to render as one flat strip fitted by ~165 lines of
// measure-then-render machinery (hidden probes, a ResizeObserver, a
// callback-ref mount detector) whose entire job was squeezing 14 items into
// one row. From md up the groups now fold open in the page menu on the left
// (components/JobNav.jsx), under the everyday jobs; on a phone they are in the
// header's "All pages" menu. Nothing is measured at all.
//
// This is a presentation layer OVER `TABS`. Tab ids, their order in `TABS`,
// `hashTab()` and the Palette are all untouched — every `#id` URL keeps
// behaving exactly as before, it is only the way a tab is *reached by mouse*
// that changed.
const GROUPS = [
  { id: 'overview', label: 'Overview', tabIds: ['overview', 'daily', 'ai'] },
  { id: 'investigate', label: 'Investigate', tabIds: ['network', 'dns', 'assets', 'infra', 'security', 'incidents', 'protected-names'] },
  {
    id: 'make-a-change', label: 'Make a change', note: 'Changes your Infoblox',
    tabIds: ['automate', 'selfservice', 'provision', 'editor', 'lists'],
  },
  { id: 'history', label: 'History', note: 'Undo changes your Infoblox', tabIds: ['changes', 'audit', 'made'] },
  {
    id: 'demos', label: 'Demos',
    tabIds: ['demo-ready', 'demo', 'demo-data', 'lab', 'protected-demo'],
    subheadings: { 'demo-ready': 'Prepare a demo account', demo: 'Prepare a demo account', 'demo-data': 'Prepare a demo account', lab: 'Prepare a demo account', 'protected-demo': 'Samples only' },
  },
  { id: 'reports', label: 'Reports', tabIds: ['best-practices', 'health-report', 'value', 'drift', 'chart', 'visibility'] },
]

// Investigate, Demos and Reports each have a page that lists what is in them
// (components/PageIndex.jsx), at the group's own id and under its own name.
const INDEX_PAGES = GROUPS.filter((g) => INDEX_IDS.includes(g.id)).map((g) => ({ id: g.id, label: g.label, el: PageIndex }))
const PAGES = [...TABS, ...HIDDEN_PAGES, ...INDEX_PAGES]

// Dev-only completeness check. A tab missing from every group is unreachable
// by mouse (its hash still works, so nothing throws and nothing looks broken —
// which is exactly why this needs to shout at the developer who adds tab 15).
if (import.meta.env?.DEV) {
  const seen = GROUPS.flatMap((g) => g.tabIds)
  const dupes = seen.filter((id, i) => seen.indexOf(id) !== i)
  const missing = TABS.map((t) => t.id).filter((id) => !seen.includes(id))
  const unknown = seen.filter((id) => !TABS.some((t) => t.id === id))
  if (missing.length || unknown.length || dupes.length) {
    throw new Error(
      `GROUPS must cover every TABS id exactly once — ` +
        `missing: [${missing}], unknown: [${unknown}], duplicated: [${dupes}]`,
    )
  }
}

// Cmd+K finds pages and jobs by today's name and by the names they used to have.
const JOB_PICKS = Object.entries(JOB_TITLES).map(([id, label]) => ({ id: `automate?job=${id}`, label, words: JOB_WORDS[id] || '' }))

const groupOf = (tabId) => GROUPS.find((g) => g.id === tabId || g.tabIds.includes(tabId))?.id ?? null

// What fills <main> on a COLD first load, while the landing tab's chunk is
// still downloading. It is not reachable on a tab switch: React keeps the
// outgoing tab on screen until the next chunk resolves (measured — see the
// hash-change handler), so this is the app's first paint and nothing else.
//
// It is the grid's own shape rather than a spinner, and it reserves height, so
// the header does not sit alone on a tall empty page and the content does not
// jump downward when the real tab lands underneath it. Skeleton is the existing
// component from components/ui.jsx, which is what the tabs themselves use while
// their data loads — one loading vocabulary, not two.
const TabLoading = () => (
  <div className="p-5 min-h-[70vh]" aria-hidden="true">
    <div className="grid gap-4 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
      <Skeleton h={150} />
      <Skeleton h={150} />
      <Skeleton h={150} />
      <Skeleton h={220} />
      <Skeleton h={220} />
      <Skeleton h={220} />
    </div>
  </div>
)

// A chunk fetch can fail — a flaky connection, or a stale tab open across a
// deploy that replaced the hashed filenames. React's answer to a rejected lazy
// import is to unmount the whole tree, so WITHOUT this the reader gets a white
// page and a console error nobody sees. Reset on tab change: a different tab is
// a different chunk, and the one that failed should not poison the ones that
// would load fine.
//
// The wording is aimed at whoever is actually looking at it, who is an operator
// and not an engineer: it says what happened and the one thing that fixes it.
// No error code, no stack, no "unexpected error occurred".
// The Settings sheet loads on demand, so its file can fail to arrive (the app
// updated under an open page and the old file is gone). The page behind is
// inert while the sheet is open, so the message is pinned where it is seen and
// carries its own two ways out: reload, or close and carry on without Settings.
const SHEET_BTN = `px-2.5 py-1 rounded-control border border-border text-copy text-txt cursor-pointer hover:border-border-hover ${FOCUS_RING}`

class SettingsBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div data-load-failed="" className="fixed top-4 inset-x-4 z-[200] flex flex-wrap items-center gap-3 border border-border bg-card p-4 text-copy text-txt">
        <span role="alert" className="flex-1">{this.props.what || 'Settings'} could not load.</span>
        <button type="button" ref={(el) => el?.focus()} onClick={() => location.reload()} className={SHEET_BTN}>Reload the page</button>
        <button type="button" onClick={this.props.onClose} className={SHEET_BTN}>Close</button>
      </div>
    )
  }
}

class TabErrorBoundary extends Component {
  state = { failed: false, tab: null }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  // Reset by deriving from props rather than by setState in componentDidUpdate:
  // the latter renders the failed state once and then immediately renders
  // again, so the reader gets a frame of the error message on a tab that is
  // loading perfectly well. Deriving clears it in the same render.
  //
  // Ordering note, since the two statics look like they could fight: after a
  // throw, getDerivedStateFromError sets failed, then this runs with the tab
  // unchanged and returns null, so the error survives its own re-render.
  static getDerivedStateFromProps(props, state) {
    return props.tab === state.tab ? null : { failed: false, tab: props.tab }
  }

  // After an update the old page files are gone, so a tab left open can't load
  // the next page. Reload once by itself to pick up the new files; the
  // timestamp stops a loop if the reload doesn't help.
  componentDidCatch(error) {
    if (!/dynamically imported module|Importing a module script failed/i.test(String(error?.message))) return
    try {
      const last = Number(sessionStorage.getItem('bx:chunk-reload')) || 0
      if (Date.now() - last < 60000) return
      sessionStorage.setItem('bx:chunk-reload', String(Date.now()))
    } catch {
      return
    }
    location.reload()
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="p-5">
        <div className="flex flex-wrap items-center gap-3 border border-border bg-card p-4 text-copy text-txt">
          <span role="alert" className="flex-1">This page could not load. The app may have just been updated.</span>
          <button type="button" onClick={() => location.reload()} className={SHEET_BTN}>Reload the page</button>
        </div>
      </div>
    )
  }
}

// A browser that blocks saved settings still opens the app, without a logo.
const savedDomain = () => {
  try { return localStorage.getItem('orgDomain') || '' } catch { return '' }
}

export default function App() {
  const [tab, setTab] = useState(hashTab)
  const view = useView()
  const offer = useOffer()
  const params = useHashParams()
  const navTab = tab === 'automate'
    ? ({ ip: 'selfservice', network: 'provision', edit: 'editor', demo: 'demo-ready' }[params.job] || tab)
    : tab
  // The header and report use the same ordered answer for this account.
  const write = useWriteTarget()
  const target = write.data
  const healthReport = {
    loading: write.checking,
    enabled: !!(target?.known && target.health_report),
    name: target?.label || target?.tenant || 'This account',
    tenant: target?.tenant || '',
    error: !write.checking && (write.error || !target?.known)
      ? (target?.reason || target?.error || 'Could not read the report setting.') : '',
  }
  const allowed = (id) => (id !== 'health-report' || healthReport.enabled) && pageOn(switches, TABS.find((t) => t.id === id)?.gate || id)
  const [showAccounts, setShowAccounts] = useState(false)
  const [showHeaderHelp, setShowHeaderHelp] = useState(false)
  const [showPhoneHelp, setShowPhoneHelp] = useState(false)
  const [showBrand, setShowBrand] = useState(false)
  // The setup checklist: VaultGate sends bx:open-setup once, right after the
  // first key is saved; Settings opens it after that.
  const [showSetup, setShowSetup] = useState(false)
  useEffect(() => {
    const open = () => setShowSetup(true)
    window.addEventListener('bx:open-setup', open)
    return () => window.removeEventListener('bx:open-setup', open)
  }, [])
  const [brandDomain, setBrandDomain] = useState(savedDomain)
  const [logoBust, setLogoBust] = useState(0)
  const { info: updateInfo, phase: updatePhase } = useUpdate()
  const updateIsReady = updateReady(updateInfo)
  // The bar says "update check failed" from 768px up; below it this is how a
  // phone finds out. A dev build and a switched-off check say nothing, as in
  // UpdateButton.
  const updateCheckFailed =
    !!updateInfo &&
    !!updateInfo.error &&
    !updateInfo.checkDisabled &&
    !String(updateInfo.current || '').startsWith('dev-')
  // Something to look at in Settings. The install's own state comes first: a
  // failed or running install leaves the update still "available", and saying
  // "ready to install" over a failure would be the wrong sentence.
  const settingsNote =
    updatePhase === 'error'
      ? 'The last update failed'
      : updatePhase === 'applying' || updatePhase === 'restarting'
        ? 'An update is installing'
        : updateIsReady
          ? 'An update is ready to install'
          : updateCheckFailed
            ? 'The last update check failed'
            : ''

  useEffect(() => {
    fetch('/api/brand', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (b && b.domain) setBrandDomain(b.domain) })
      .catch(() => {})
  }, [])

  // A PLAIN setState, AND THAT IS A DELIBERATE REVERSAL — this was written with
  // startTransition around it first, on the theory that a lazy tab switch would
  // otherwise flash the Suspense fallback. Both halves of that theory were
  // measured on 2026-08-10 and both came out against it:
  //
  //   - It prevents no flash, because there is none to prevent. Built without
  //     the wrapper and with the chunk fetch held for 2.5s, the outgoing tab
  //     stayed fully on screen for all 304 sampled frames and the fallback
  //     never painted. React 19 already keeps committed content visible when an
  //     update suspends; it does not need to be told.
  //   - It costs something real. Deferring this setState defers EVERYTHING it
  //     feeds, including which nav group carries aria-current — so the header
  //     went on pointing at the tab you just left until the chunk landed.
  //     tests/nav-groups.spec.ts caught it: on #ai the marked group was still
  //     `risk`. That marker is the only non-colour signal of where you are, so
  //     lagging it is a straight accessibility regression.
  //
  // Paying an a11y regression for a flash that does not happen is a bad trade,
  // so the transition is gone. The chunk it waits for is 6–20 kB, and the
  // outgoing tab stays put meanwhile, so there is nothing left to smooth over.
  //
  // What WOULD flash, if anyone is tempted: keying the Suspense boundary below
  // by tab. That destroys the old tab immediately and the heading vanishes for
  // 37 of 97 frames — tests/tab-switch-no-flash.spec.ts is what caught that.
  useEffect(() => {
    const on = () => setTab(hashTab())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  // The Settings switches (lib/groups.js): what is off leaves the menu and the
  // search, and its address says so instead of drawing the page.
  const switches = useGroups()
  const shownTabs = TABS.filter((t) => allowed(t.id)).map((t) => ({ ...t, words: PAGE_WORDS[t.id] || '' }))
  const shownGroups = GROUPS.map((g) => ({ ...g, href: INDEX_IDS.includes(g.id) && `#${g.id}`, tabIds: g.tabIds.filter((id) => allowed(id)) })).filter((g) => g.tabIds.length)
  const shownJobs = JOB_PICKS.filter((j) => jobOn(switches, j.id.split('=')[1]))
  // Whether an address the search would open is switched on.
  const opens = (hash) => {
    const [id, query] = hash.split('?')
    return id === 'automate' ? jobOn(switches, new URLSearchParams(query).get('job')) : allowed(id)
  }
  const shownIndexes = INDEX_PAGES.filter((p) => allowed(p.id)).map((p) => ({ ...p, words: '' }))
  const historyPages = navPages(GROUPS.find((g) => g.id === 'history'), shownTabs)
  // With Product off, a plain address lands on the first page there is.
  const landing = !pageOn(switches, 'overview') && shownTabs[0]?.id
  useEffect(() => {
    if (landing && !location.hash) location.replace(`#${landing}`)
  }, [landing])
  const searchable = [...shownIndexes, ...shownJobs, ...(allowed('demos') ? [PRESENT] : [])]
  const Active = PAGES.find((t) => t.id === tab)?.el ?? Overview

  // Exactly one group menu is open at a time: `openGroup` holds its id, or
  // null. (The flat nav's boolean `menuOpen` could not express that, because
  // it only ever had one menu to describe.)
  const [openGroup, setOpenGroup] = useState(null)
  const btnRefs = useRef({})
  const menuRef = useRef(null)
  const mainRef = useRef(null)
  // All pages exists below md only. Widening the window past md while it is
  // open would hide the menu with focus still inside it, so close it then and
  // hand focus to the page.
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const onChange = (e) => {
      if (!e.matches) return
      // The whole All pages area hides from md up: its button as well as its
      // open menu. Chrome drops focus from a hidden button to <body> before
      // this event arrives, so focus that was just dropped counts too.
      const a = document.activeElement
      if (!a || a === document.body || a.closest('nav[aria-label="All pages"]')) mainRef.current?.focus({ preventScroll: true })
      setOpenGroup((g) => (g === 'menu' ? null : g))
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const settingsBtnRef = useRef(null)
  // Help from the phone menu is about one page, so a new page puts it away and
  // keeps the focus that goes with it. Closing it by hand gives focus back to the
  // menu button, once Help is gone.
  useEffect(() => setShowPhoneHelp(false), [tab])
  const closePhoneHelp = () => {
    setShowPhoneHelp(false)
    setTimeout(() => btnRefs.current.menu?.focus())
  }
  // Settings opens from the header and from the foot of the side menu, and gives
  // focus back to the one that was used while it is still on screen.
  const settingsFrom = useRef(null)
  const openSettings = (e) => { settingsFrom.current = e.currentTarget; setShowAccounts(true) }
  const focusSettings = () => {
    const from = settingsFrom.current
    settingsFrom.current = null
    ;(from?.getClientRects().length ? from : settingsBtnRef.current)?.focus()
  }
  // A job is a destination of its own: Build a site has no menu line, but it
  // has its own title and Help.
  const activeLabel = tab === 'automate' ? jobPageTitle(params.job) : PAGES.find((t) => t.id === tab)?.label ?? ''
  // WCAG 2.4.2. The tabs are a hash router, so the title is the only thing the
  // browser history and the window list say about where you are.
  useEffect(() => {
    document.title = activeLabel ? `${activeLabel} — Bloxsmith` : 'Bloxsmith'
  }, [activeLabel])

  // Any tab change dismisses the open menu — including a hash change that
  // came from somewhere else entirely (a card drill-down, the palette).
  useEffect(() => {
    setOpenGroup(null)
  }, [tab])

  // Outside-click + Escape: same behaviour as the More menu this replaces,
  // with the boolean swapped for "which group".
  useEffect(() => {
    if (!openGroup) return undefined
    const onDocClick = (e) => {
      if (menuRef.current?.contains(e.target)) return
      if (btnRefs.current[openGroup]?.contains(e.target)) return
      // The "could not load" message stands in for the menu. Closing it on the
      // press would take its buttons away before the click reached them.
      if (e.target.closest?.('[data-load-failed]')) return
      setOpenGroup(null)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') {
        btnRefs.current[openGroup]?.focus()
        setOpenGroup(null)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [openGroup])

  // A `role="menu"` promises menu keyboard behaviour to anyone driving this
  // from the keyboard or from a screen reader's menu mode. It shipped with the
  // role and none of the behaviour: focus stayed on the trigger, so ArrowDown
  // scrolled the document instead of moving between items. These two pieces —
  // focus enters the menu on open, arrows move inside it — are what makes the
  // role true. Escape and outside-click are handled above; this deliberately
  // does not grow a second copy of them.
  const menuItems = () => [...(menuRef.current?.querySelectorAll('[role="menuitem"]') ?? [])]

  // "All pages, reports and settings · Advanced": the full menu in one press,
  // with the keyboard at its first page. The rail has it from 768px up, the All
  // pages menu below that.
  const showAllPages = () => {
    const phone = !window.matchMedia('(min-width: 768px)').matches
    flushSync(() => {
      setView('advanced')
      if (phone) setOpenGroup('menu')
    })
    if (!phone) document.querySelector('[data-job-rail] a')?.focus()
  }

  const onMenuKey = (e) => {
    const items = menuItems()
    if (!items.length) return
    const at = items.indexOf(document.activeElement)
    const go = (i) => {
      e.preventDefault() // Arrow keys must move focus, never scroll the page.
      items[(i + items.length) % items.length].focus()
    }
    if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(items.length - 1)
  }

  // ArrowDown/ArrowUp on a closed trigger opens its menu, which is both the
  // standard binding and the reason those two keys cannot scroll the page from
  // the nav bar either.
  const onTriggerKey = (id) => (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    setOpenGroup(id)
  }

  // Focus after a tab change. Activating a menu item unmounts the item it was
  // on, which drops focus to BODY: the keyboard user restarts at the top of the
  // document on every single navigation. Moving focus to the tab's own region
  // both puts them at the start of the new content and gets the region's name
  // read out. Skipped on first paint — nothing navigated, so nothing should be
  // stolen from whatever the page loaded with.
  const navigated = useRef(false)
  useEffect(() => {
    if (!navigated.current) {
      navigated.current = true
      return
    }
    mainRef.current?.focus()
  }, [tab])

  // Closing the settings sheet returns focus to the Settings button that opened it. Done
  // here rather than inside the sheet because the sheet is unmounted by the
  // time the focus has to land, and because every route out of it (✕, Escape,
  // backdrop click, "Lock vault now") runs through this one state change.
  const sheetWasOpen = useRef(false)
  useEffect(() => {
    if (showAccounts) sheetWasOpen.current = true
    else if (sheetWasOpen.current) {
      sheetWasOpen.current = false
      focusSettings()
    }
  }, [showAccounts])

  // Same contract for the control-help dialog, and deliberately a second copy
  // of five lines rather than a shared hook: the two sheets have different
  // triggers and are unmounted at different times, and a hook parameterised
  // over "which ref, which flag" would be longer than what it replaced.
  //
  // There is one door now — the settings sheet's link — so focus goes back to
  // the Settings button the reader started from.
  const helpWasOpen = useRef(false)
  useEffect(() => {
    if (showHeaderHelp) helpWasOpen.current = true
    else if (helpWasOpen.current) {
      helpWasOpen.current = false
      focusSettings()
    }
  }, [showHeaderHelp])

  // The settings sheet's "What these controls do →" row. Close, then open —
  // not two stacked modals, which would mean two focus traps and two Escape
  // handlers over each other, and a background that is inert for one reason
  // while a dialog inside it is inert for another.
  //
  // `sheetWasOpen` is cleared by hand because both state changes land in one
  // commit: the sheet's focus-return effect would otherwise fire in the same
  // pass that mounts the dialog and yank focus straight back out of it. Focus
  // still reaches the Settings button — just later, when the dialog itself closes.
  const openHelpFromSettings = () => {
    sheetWasOpen.current = false
    setShowAccounts(false)
    setShowHeaderHelp(true)
  }

  const logo = (
    <button type="button" aria-label="Edit brand" title="Edit brand" onClick={() => setShowBrand(true)} className="frame-logo">
      <BrandLogoImg domain={brandDomain} bust={logoBust} className="h-5 w-5 rounded-mark" />
    </button>
  )

  return (
    <VaultGate>
      <div className="min-h-screen bg-bg text-txt">
        {/* Everything behind the settings sheet goes inert while it is open, so
            Tab, a screen reader's virtual cursor and the pointer all stay
            inside the dialog. `display: contents` keeps this wrapper out of
            layout entirely — the header's sticky positioning and the flex rows
            below it see exactly the box tree they saw before. */}
        <div style={{ display: 'contents' }} inert={showAccounts || showHeaderHelp}>
          <div className="frame-root">
            {/* A button, not a link: the address hash is the router. */}
            <button type="button" className="frame-skip" onClick={() => mainRef.current?.focus()}>Skip to content</button>
            <JobRail tab={navTab} groups={shownGroups} tabs={shownTabs} logo={logo} view={view} onAllPages={showAllPages} foot={<>
              {/* Every tab's label is a "## " heading in docs/TABS.md. */}
              {groupOf(tab) && <PageHelp key={tab} anchor={activeLabel} />}
              <button type="button" className="frame-foot-row" aria-label="Open Settings" aria-haspopup="dialog" aria-expanded={!!showAccounts} onClick={openSettings}><NavIcon name="settings" size={18} />Settings</button>
            </>} />
            <div className="frame-col">
              <header ref={followHeader} className="frame-top">
                <div className="frame-bar">
                <HeaderOrder>
                <div key="lead" className="frame-lead">
                  <span className="frame-phone-logo">{logo}</span>
                  {/* The "All pages" menu, on a phone only: from md up every page
                      is in the side rail. */}
                  <nav aria-label="All pages" className="shrink-0 flex items-center md:hidden">
                    <div className="relative flex shrink-0">
                      <button
                        ref={(el) => { btnRefs.current.menu = el }}
                        type="button"
                        data-menu="all"
                        aria-haspopup="menu"
                        aria-expanded={openGroup === 'menu'}
                        onClick={() => setOpenGroup(openGroup === 'menu' ? null : 'menu')}
                        onKeyDown={onTriggerKey('menu')}
                        className="frame-menu-btn"
                      >
                        <NavIcon name="menu" />
                        <span className="sr-only">All pages</span>
                      </button>
                      {openGroup === 'menu' && (
                        <SettingsBoundary what="The menu" onClose={() => setOpenGroup(null)}><Suspense fallback={null}>
                          <PhoneMenu menuRef={menuRef} groups={shownGroups} tabs={shownTabs} tab={navTab} view={view} onAllPages={showAllPages} anchor={btnRefs.current.menu}
                            brand={<BrandLogoImg domain={brandDomain} bust={logoBust} className="h-7 w-7 rounded-mark" />}
                            onHelp={groupOf(tab) ? () => { setOpenGroup(null); setShowPhoneHelp(true) } : undefined}
                            onSettings={() => { setOpenGroup(null); setShowAccounts(true) }} settingsNote={settingsNote}
                            onClose={() => setOpenGroup(null)} onKeyDown={onMenuKey}
                            // The chosen row goes with the menu. Choosing the page already open
                            // changes no tab, so nothing else would give focus a place to land.
                            onPick={() => { setOpenGroup(null); mainRef.current?.focus() }} />
                        </Suspense></SettingsBoundary>
                      )}
                    </div>
                  </nav>
                </div>
                <div key="search" className="frame-search"><NavIcon name="search" /><OneBox tabs={shownTabs} jobs={searchable} opens={opens} /></div>
                {/* The header's box is hidden on a phone; this opens the same search. */}
                <button
                  key="find"
                  type="button"
                  className="frame-icon frame-phone-search"
                  aria-label="Search"
                  aria-keyshortcuts="Meta+K Control+K"
                  onClick={openSearch}
                >
                  <NavIcon name="search" />
                </button>
                {/* Opens the chat only: what is typed in Search stays there, and nothing is sent. */}
                {allowed('ai') && (
                  <a key="ask" href="#ai" className="frame-ask" aria-current={tab === 'ai' ? 'page' : undefined}>
                    {PAGE_NAMES.ai}
                  </a>
                )}
                <ViewSwitch key="view" />
                <UpdateButton key="updates" />
                <ThemeToggle key="theme" />
                  <button
                    key="settings"
                    ref={settingsBtnRef}
                    type="button"
                    onClick={openSettings}
                    title={settingsNote ? `Settings — ${settingsNote.toLowerCase()}` : 'Settings'}
                    aria-label="Settings"
                    aria-description={settingsNote || undefined}
                    aria-haspopup="dialog"
                    aria-expanded={!!showAccounts}
                    className="frame-icon"
                  >
                    {settingsNote && <span aria-hidden="true" className="frame-dot" />}
                    <NavIcon name="settings" />
                  </button>
                </HeaderOrder>
                </div>
                <div className="frame-context">
                  <PurposeSwitch />
                  <ConnStatus write={write} />
                  <div className="frame-read"><LastRead /><RefreshControl /></div>
                </div>
              </header>
              {offer && <ControlBoundary fallback={null}><ViewOffer /></ControlBoundary>}
              {/* Novice has one History choice, so its pages are named here.
                  Advanced names them in the menu. */}
              {view === 'novice' && historyPages.some((t) => t.id === tab) && (
                <nav aria-label="History pages" className="frame-tabs">
                  {historyPages.map((t) => <a key={t.id} href={`#${t.id}`} aria-current={t.id === tab ? 'page' : undefined}>{t.label}</a>)}
                </nav>
              )}
              {/* The landing place for focus after a tab change, and the only
                  named region on the page: its name is the tab, so a screen
                  reader that lands here is told which tab it landed on. */}
              <main ref={mainRef} tabIndex={-1} aria-label={`${activeLabel} page`} className="frame-main">
                <TabErrorBoundary tab={tab}>
                  <Suspense fallback={<TabLoading />}>
                    {allowed(tab) || tab === 'health-report' ? <Active page={tab} title={activeLabel} pages={shownTabs} onAllPages={view === 'novice' ? showAllPages : undefined} healthReport={healthReport} onOpenSettings={section => setShowAccounts(section)} /> : (
                      <p className="p-5 text-copy text-txt" data-group-off="">This page is switched off. Turn on {offNames(PAGE_GROUPS[TABS.find((t) => t.id === tab)?.gate || tab])} in Settings.</p>
                    )}
                  </Suspense>
                </TabErrorBoundary>
              </main>
            </div>
          </div>
          <Search tabs={shownTabs} jobs={searchable} opens={opens} onPick={(id) => { location.hash = id }} />
        </div>
        {/* Said out loud on every tab change. Focus moving into <main> covers
            most screen readers on its own; this covers the ones that do not
            announce a programmatically focused region, and costs one line.
            Outside the inert wrapper on purpose — inert content is not exposed
            at all, so a live region inside it would go quiet. */}
        <div data-tab-live="" aria-live="polite" aria-atomic="true" className="sr-only">
          {`${activeLabel} page`}
        </div>
        {showAccounts && (
          <SettingsBoundary onClose={() => setShowAccounts(false)}>
            {/* The page behind is already inert, so the wait is said out loud,
                dimmed like the sheet it is about to become, and can be left: a
                fetch that never answers must not hold the page. */}
            <Suspense
              fallback={
                <div className="fixed inset-0 z-[200] grid place-items-center bg-[var(--color-scrim)] text-copy text-txt">
                  <div className="flex items-center gap-3 border border-border bg-card p-4">
                    <span role="status">Loading settings…</span>
                    <button type="button" onClick={() => setShowAccounts(false)} className={SHEET_BTN}>Cancel</button>
                  </div>
                </div>
              }
            >
              <TenantManager initialSection={typeof showAccounts === 'string' ? showAccounts : 'connections'} onClose={() => setShowAccounts(false)} onOpenHelp={openHelpFromSettings} onOpenSetup={() => { setShowAccounts(false); setShowSetup(true) }} />
            </Suspense>
          </SettingsBoundary>
        )}
        {/* Outside the inert wrapper, like the settings sheet above it and for
            the same reason: inert content is not exposed at all, so a dialog
            rendered inside it would be unreachable by the pointer, the Tab key
            and a screen reader alike. */}
        {/* Help from the phone menu, which has closed by now. */}
        {showPhoneHelp && <SettingsBoundary what="Help" onClose={closePhoneHelp}><Suspense fallback={null}><DocsPanel anchor={activeLabel} onClose={closePhoneHelp} /></Suspense></SettingsBoundary>}
        {showHeaderHelp && <Suspense fallback={<p role="status">Loading Help…</p>}><HeaderHelp onClose={() => setShowHeaderHelp(false)} /></Suspense>}
        {showSetup && (
          <Suspense fallback={null}>
            <SetupChecklist onClose={() => setShowSetup(false)} onOpenBrand={() => setShowBrand(true)} brandOpen={showBrand} />
          </Suspense>
        )}
        {showBrand && (
          <SettingsBoundary onClose={() => setShowBrand(false)}>
            <Suspense fallback={null}>
              <BrandEdit
                onClose={() => setShowBrand(false)}
                onSaved={() => {
                  setBrandDomain(savedDomain())
                  setLogoBust(Date.now())
                }}
              />
            </Suspense>
          </SettingsBoundary>
        )}
      </div>
    </VaultGate>
  )
}
