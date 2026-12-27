import { createPortal } from 'react-dom'
import CalmNav from './components/CalmNav.jsx'
import { Component, Suspense, lazy, useEffect, useRef, useState } from 'react'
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
const Network = lazy(() => import('./tabs/Network.jsx'))
const Dns = lazy(() => import('./tabs/Dns.jsx'))
const Security = lazy(() => import('./tabs/Security.jsx'))
const Infra = lazy(() => import('./tabs/Infra.jsx'))
const Assets = lazy(() => import('./tabs/Assets.jsx'))
const Audit = lazy(() => import('./tabs/Audit.jsx'))
const Changes = lazy(() => import('./tabs/Changes.jsx'))
const ProtectedNames = lazy(() => import('./tabs/ProtectedNames.jsx'))
const Made = lazy(() => import('./tabs/Made.jsx'))
const HealthReport = lazy(() => import('./tabs/HealthReport.jsx'))
const BestPractices = lazy(() => import('./tabs/BestPractices.jsx'))
const Value = lazy(() => import('./tabs/Value.jsx'))
const Visibility = lazy(() => import('./tabs/Visibility.jsx'))
const Ai = lazy(() => import('./tabs/Ai.jsx'))
const ChartBuilder = lazy(() => import('./tabs/ChartBuilder.jsx'))
const Automate = lazy(() => import('./tabs/AutomatePage.jsx'))
const DossierPage = lazy(() => import('./components/DossierPage.jsx'))
import { PageHelp, Skeleton } from './components/ui.jsx'
import { MACHINE_TEXT } from './lib/machineText.js'
import { closeSearch, leaveSearch, openSearch, useSearch } from './lib/openSearch.js'
import UpdateButton from './components/UpdateButton.jsx'
import { updateReady, useUpdate } from './lib/updateState.js'
import ConnStatus, { LastRead, RefreshControl } from './components/ConnStatus.jsx'
import VaultGate from './components/VaultGate.jsx'
import LoadBoundary from './components/LoadBoundary.jsx'
import { sheetBtn } from './lib/sheetBtn.js'
// The Settings sheet is fetched when it is first opened. It is 19 KB that no
// first paint needs, and with it in the entry file #provision went over the
// budget tests/bundle-budget.spec.ts holds it to.
const TenantManager = lazy(() => import('./components/TenantManager.jsx'))
const SetupChecklist = lazy(() => import('./components/SetupChecklist.jsx'))
// The Cmd+K search. Until its file arrives its box is already there to type in.
const Palette = lazy(() => import('./components/Palette.jsx'))
function Search(props) {
  const search = useSearch()
  return search && (
    <LoadBoundary what="Search" onClose={leaveSearch}>
      <Suspense fallback={<>
        <button type="button" tabIndex={-1} aria-label="Close search" className="fixed inset-0 z-[200] cursor-default bg-[var(--color-scrim)]" onClick={leaveSearch} />
        <div role="dialog" aria-label="Command palette" className="search-wait">
          <input {...MACHINE_TEXT} autoFocus aria-label="Search tabs, IP or hostname" placeholder="Search… (tabs, IP, hostname)"
            onChange={(e) => { search.text = e.target.value; search.enter = false }} onKeyDown={(e) => { if (e.key === 'Enter') search.enter = true; else if (e.key === 'Tab') e.preventDefault() }} />
        </div>
      </>}><Palette {...props} search={search} onClose={closeSearch} /></Suspense>
    </LoadBoundary>
  )
}
const BrandEdit = lazy(() => import('./components/BrandEdit.jsx'))
// Puts the saved spacing on <html> before the first paint. This module used to
// arrive through the Settings sheet's own imports; now that the sheet loads
// late, it has to be asked for here or a saved Compact would wait for Settings
// to be opened.
import './lib/density.js'
import { jobPageTitle } from './lib/automateJobs.js'
import { itemParent, parseItem } from './lib/itemHref.js'
import PageTabs from './components/PageTabs.jsx'
import { TitleSlot } from './components/pageSlots.js'
import { PAGE_NAMES, PAGE_WORDS } from './lib/pageNames.js'
const HeaderHelp = lazy(() => import('./components/HeaderHelp.jsx'))
import { useHashParams } from './lib/hash.js'
import { followHeader } from './lib/headerHeight.js'
import { NavIcon } from './components/JobNav.jsx'
import PartsMenu from './components/PartsMenu.jsx'
import { movedPart, pagesIn, PARTS, partOf } from './lib/parts.js'
import { usePageVias } from './lib/api.js'
import { mergeVia, viaSentence } from './lib/via.js'
import './components/frame.css'
import { BrandLogoImg } from './components/BrandLogo.jsx'
import { useWriteTarget } from './lib/writeTarget.js'
import { dropWaiting, pageHeld, whenFree } from './lib/wizardState.js'
import { offNames, partsFor, pageOn, useGroups } from './lib/groups.js'

const TABS = [
  { id: 'overview', label: PAGE_NAMES.overview, el: Overview },
  { id: 'daily', label: PAGE_NAMES.daily, el: Overview },
  { id: 'reports', label: PAGE_NAMES.reports, el: Value },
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
  { id: 'incidents', label: PAGE_NAMES.incidents, el: Overview },
  { id: 'history', label: PAGE_NAMES.history, el: HistoryPage },
  { id: 'automate', label: PAGE_NAMES.automate, el: Automate },
  { id: 'selfservice', label: PAGE_NAMES.selfservice, el: Automate, href: '#automate?job=ip', gate: 'made' },
  { id: 'editor', label: PAGE_NAMES.editor, el: Automate, href: '#automate?job=edit', gate: 'made' },
  { id: 'protected-names', label: PAGE_NAMES['protected-names'], el: ProtectedNames },
  { id: 'protected-demo', label: PAGE_NAMES['protected-demo'], el: ProtectedNames },
  { id: 'made', label: PAGE_NAMES.made, el: Made },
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
// Job forms are opened from the row they change, so search never lists them.
const JOB_PAGES = new Set(['automate', 'selfservice', 'editor'])

const HIDDEN_PAGES = [{ id: 'dossier', label: 'Search result', el: DossierPage },
  { id: 'proxblox', label: 'Moved', el: Moved }]

function HistoryPage() {
  const { view, who } = useHashParams()
  const audit = view === 'audit'
  return audit ? <Audit /> : <Changes key={who} who={who} />
}

// Keep each saved address as the source of truth, including Back and Forward.
// Mount only the current page so hidden tabs never poll or follow another hash.
const sections = [
  { id: 'history', tabs: [
    ['history', 'History'], ['made', 'Made in Bloxsmith'],
    ['made?show=deleted', 'Deleted'], ['history?view=audit', 'Audit log'],
  ] },
  { id: 'reports', tabs: ['value', 'best-practices', 'health-report', 'visibility', 'chart'].map(id => [id, PAGE_NAMES[id]]) },
  { id: 'protected-names', tabs: [['protected-names', 'Risky names'], ['protected-demo', 'Practice']] },
]

function Section({ section, value, allowed, children }) {
  if (!section) return children
  // A permission change must not unmount an in-flight change or its result.
  const tabs = section.tabs.filter(([id]) => id === value || allowed(id.split('?')[0])).map(([id, name]) => ({ id, name }))
  if (value === 'made?other=1') tabs.push({ id: value, name: 'Delete any item' })
  return <PageTabs label={PAGE_NAMES[section.id]} tabs={tabs} value={value} onChange={id => { location.hash = id }}>
    {children}
  </PageTabs>
}

function Moved({ page }) {
  if (page === 'proxblox') {
    return <div className="p-5"><h1 className="page-title">Moved</h1>
      <p>This job moved to Proxblox.</p>
      <a className="text-link underline" href="#overview">Open Overview</a>
    </div>
  }
  return <p className="p-5">This page moved. <a className="text-link underline" href="#overview">Open Overview</a></p>
}

function hashTab() {
  // '#automate?job=ip' deep-links: tab id is the part before '?'
  const [h, query] = location.hash.slice(1).split('?', 2)
  if (['lists', 'site-lists'].includes(h)) return 'security'
  if (['drift', 'provision'].includes(h) ||
      (h === 'automate' && new URLSearchParams(query).get('job') === 'network')) return 'proxblox'
  // #home was the Inbox page (v3.108); old links and bookmarks land on Overview.
  if (h === 'changes' || h === 'audit') return 'history'
  if (!h || ['home', 'daily', 'incidents'].includes(h)) return 'overview'
  return PAGES.some((t) => t.id === h) ? h : 'moved'
}

const PAGES = [...TABS, ...HIDDEN_PAGES]

// Dev-only completeness check: a page in no part (lib/parts.js) has no tab lit
// and no tick box, and its hash still works, so nothing else would say so.
if (import.meta.env?.DEV) {
  const lost = TABS.map((t) => t.id).filter((id) => !partOf(id))
  if (lost.length) throw new Error(`lib/parts.js must hold every page. Missing: ${lost}`)
}

// The bottom line's last words: which way the page was read, and why not the MCP.
function ReadBy() {
  const via = mergeVia(usePageVias())
  if (!via) return null
  const line = !via.api ? 'Read with the Infoblox MCP' : via.mcp ? 'Read with the Infoblox MCP, some with the API' : 'Read with the Infoblox API'
  return via.api ? <details className="frame-via"><summary>{line}</summary><p>{viaSentence(via)}</p></details> : <span>{line}</span>
}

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
          <button type="button" onClick={() => location.reload()} className={sheetBtn()}>Reload the page</button>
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
  const [titleSlot, setTitleSlot] = useState(null)
  const [tab, setTab] = useState(hashTab)
  const params = useHashParams()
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
  const [partsOpen, setPartsOpen] = useState(false)
  const [showAccounts, setShowAccounts] = useState(false)
  const [showHeaderHelp, setShowHeaderHelp] = useState(false)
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
    // An old list of pages has a tab in its place now.
    const on = () => {
      const moved = movedPart(location.hash)
      if (moved) location.replace(moved)
      else setTab(hashTab())
    }
    on()
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  // The Settings switches (lib/groups.js): what is off leaves the menu and the
  // search, and its address says so instead of drawing the page.
  const switches = useGroups()
  const shownTabs = TABS.filter((t) => allowed(t.id)).map((t) => ({ ...t, words: PAGE_WORDS[t.id] || '' }))
  // Whether an address the search would open is switched on.
  const opens = (hash) => allowed(hash.split('?')[0])
  const shownParts = PARTS.filter((p) => switches[p.id]).map((p) => ({ ...p, links: pagesIn(p, allowed) }))
  const foot = useState(null)
  // With Dashboard off, a plain address opens the first part there is.
  const landing = !switches.dashboard && shownParts[0]?.links[0]?.href
  useEffect(() => {
    if (landing && !location.hash) location.replace(landing)
  }, [landing])
  // Jobs are started from the row they change (one way to do each), so search
  // opens the page that holds that row, never a job form (lib/searchRows.js).
  // These are views of History, not jobs.
  const searchable = switches.automation ? [
    { id: 'history?view=audit', label: 'Audit log' },
    { id: 'made?show=deleted', label: 'Deleted' },
    { id: 'made?other=1', label: 'Delete any item' },
  ] : []
  const Active = PAGES.find((t) => t.id === tab)?.el ?? Moved

  // A part switched off while one of its changes is on its way, or its result is
  // on screen, keeps that page until it is done, so the outcome is never lost.
  const opened = useRef('')
  const [, redraw] = useState(0)
  const waits = !allowed(tab) && opened.current === tab && pageHeld()
  // Keep an open job mounted so switching Automation off clears its preview but keeps the answers.
  const shown = allowed(tab) || waits || ((partsOpen || showAccounts) && tab === 'automate' && opened.current === tab)
  useEffect(() => { opened.current = shown ? tab : '' }, [shown, tab])
  useEffect(() => {
    if (!waits) return undefined
    const free = () => redraw((n) => n + 1)
    whenFree(free)
    return () => dropWaiting(free)
  }, [waits])

  const mainRef = useRef(null)
  const settingsBtnRef = useRef(null)
  const sideSettings = useRef(null)
  const fromSide = useRef(false)
  const openSettings = () => {
    fromSide.current = false
    setShowAccounts(true)
  }
  const focusSettings = () => (fromSide.current || !settingsBtnRef.current?.getClientRects().length ? sideSettings : settingsBtnRef).current?.focus({ preventScroll: true })
  const section = sections.find(group => group.tabs.some(([id]) => id === tab))
  // An item's own page lights up the menu page it belongs to: a zone DNS, a server Servers (UX round 4).
  const navTab = tab === 'dossier' ? itemParent(parseItem(params))?.nav ?? tab : tab
  const selected = tab === 'history' && params.view === 'audit' ? 'history?view=audit'
    : tab === 'made' && params.show === 'deleted' ? 'made?show=deleted'
    : tab === 'made' && params.other === '1' ? 'made?other=1' : tab
  const activeLabel = tab === 'automate' ? jobPageTitle(params.job) : tab === 'made' ? PAGE_NAMES.history : PAGES.find((t) => t.id === tab)?.label ?? ''
  // WCAG 2.4.2. The tabs are a hash router, so the title is the only thing the
  // browser history and the window list say about where you are.
  useEffect(() => {
    document.title = activeLabel ? `${activeLabel} — Bloxsmith` : 'Bloxsmith'
  }, [activeLabel])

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
    if (!document.activeElement?.matches('.page-tabs [aria-selected=true]')) mainRef.current?.focus()
  }, [tab])

  // Closing the settings sheet returns focus to the Settings button that opened it. Done
  // here rather than inside the sheet because the sheet is unmounted by the
  // time the focus has to land, and because every route out of it (✕, Escape,
  // backdrop click, "Lock vault now") runs through this one state change. The
  // setup checklist opens from that sheet, so focus waits until it has closed too.
  const sheetWasOpen = useRef(false)
  useEffect(() => {
    if (showAccounts || showSetup) sheetWasOpen.current = true
    else if (sheetWasOpen.current) {
      sheetWasOpen.current = false
      focusSettings()
    }
  }, [showAccounts, showSetup])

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

  // The pages whose title sits in the top bar, named as the side menu names them.
  const calm = tab === 'overview' || tab === 'dns' || tab === 'network' || tab === 'infra' || tab === 'security'
  // The browser title says History for #made, but its Help stays the Made page's,
  // because that is where Delete and Remove are explained.
  const helpAnchor = tab === 'made' ? PAGE_NAMES.made : activeLabel
  const calmTitle = tab === 'network' ? 'Addresses' : activeLabel
  const logo = brandDomain && <BrandLogoImg domain={brandDomain} bust={logoBust} className="h-5 w-5 rounded-mark" />

  return (
    <VaultGate>
      <div className="min-h-screen bg-bg text-txt">
        {/* Everything behind the settings sheet goes inert while it is open, so
            Tab, a screen reader's virtual cursor and the pointer all stay
            inside the dialog. `display: contents` keeps this wrapper out of
            layout entirely — the header's sticky positioning and the flex rows
            below it see exactly the box tree they saw before. */}
        <div style={{ display: 'contents' }} inert={showAccounts || showHeaderHelp}>
          <div className="frame-root calm-frame">
            {/* A button, not a link: the address hash is the router. */}
            <button type="button" className="frame-skip" onClick={() => mainRef.current?.focus()}>Skip to content</button>
            <CalmNav current={section?.id ?? navTab} allowed={allowed} logo={logo} settingsRef={sideSettings}
              settings={() => { fromSide.current = true; setShowAccounts(true) }} brand={() => setShowBrand(true)}>
              <ConnStatus write={write} foot={foot[0]} />
            </CalmNav>
            <div className="frame-col">
              <header className="calm-top" ref={followHeader}>
                <div ref={setTitleSlot} style={{ display: 'contents' }} />
                <button type="button" className="search" aria-label="Search" aria-keyshortcuts="Meta+K Control+K" onClick={openSearch}><NavIcon name="search" size={16} /><span>Search names, IPs, networks, zones, servers</span><kbd>⌘K</kbd></button>
                <span id="calm-time" className="updated" />
                <UpdateButton />
                <details key={tab}><summary aria-label="Help and settings">•••</summary>
                  <div className="more-pages">
                    <div className="frame-tools"><PageHelp anchor={helpAnchor} /><PartsMenu open={partsOpen} setOpen={setPartsOpen} buttonRef={settingsBtnRef} note={settingsNote} onSettings={openSettings} /></div>
                  </div>
                </details>
              </header>
              {/* The landing place for focus after a tab change, and the only
                  named region on the page: its name is the tab, so a screen
                  reader that lands here is told which tab it landed on. */}
              <main ref={mainRef} tabIndex={-1} aria-label={`${activeLabel} page`} className="frame-main">
                <TitleSlot value={calm ? null : titleSlot}>
                <TabErrorBoundary tab={tab}>
                  <Suspense fallback={<TabLoading />}>
                    {/* Commit the heading with its page. Keep the old heading while a lazy page loads. */}
                    {calm && titleSlot && createPortal(<h1>{calmTitle}</h1>, titleSlot)}
                    {shown || tab === 'health-report' ? <Section section={section} value={selected} allowed={allowed}><Active page={tab} title={activeLabel} pages={shownTabs} healthReport={healthReport} onOpenSettings={section => setShowAccounts(section)} /></Section> : (
                      <p className="p-5 text-copy text-txt" data-group-off="">This page is switched off. Turn on {offNames(partsFor(TABS.find((t) => t.id === tab)?.gate || tab))} in Parts and settings.</p>
                    )}
                  </Suspense>
                </TabErrorBoundary>
                </TitleSlot>
              </main>
              <footer className="frame-foot">
                <div className="frame-read"><LastRead /><RefreshControl /></div>
                <div className="frame-foot-end"><ReadBy /><span ref={foot[1]} className="frame-may" /></div>
              </footer>
            </div>
          </div>
          <Search tabs={shownTabs.filter((t) => !JOB_PAGES.has(t.id))} jobs={searchable} opens={opens} onPick={(id) => { location.hash = id }} />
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
          <LoadBoundary onClose={() => setShowAccounts(false)}>
            {/* The page behind is already inert, so the wait is said out loud,
                dimmed like the sheet it is about to become, and can be left: a
                fetch that never answers must not hold the page. */}
            <Suspense
              fallback={
                <div className="fixed inset-0 z-[200] grid place-items-center bg-[var(--color-scrim)] text-copy text-txt">
                  <div className="flex items-center gap-3 border border-border bg-card p-4">
                    <span role="status">Loading settings…</span>
                    <button type="button" onClick={() => setShowAccounts(false)} className={sheetBtn()}>Cancel</button>
                  </div>
                </div>
              }
            >
              <TenantManager initialSection={typeof showAccounts === 'string' ? showAccounts : 'connections'} onClose={() => setShowAccounts(false)} onOpenHelp={openHelpFromSettings} onOpenSetup={() => { setShowAccounts(false); setShowSetup(true) }} />
            </Suspense>
          </LoadBoundary>
        )}
        {/* Outside the inert wrapper, like the settings sheet above it and for
            the same reason: inert content is not exposed at all, so a dialog
            rendered inside it would be unreachable by the pointer, the Tab key
            and a screen reader alike. */}
        {showHeaderHelp && <Suspense fallback={<p role="status">Loading Help…</p>}><HeaderHelp onClose={() => setShowHeaderHelp(false)} /></Suspense>}
        {showSetup && (
          <Suspense fallback={null}>
            <SetupChecklist onClose={() => setShowSetup(false)} onOpenBrand={() => setShowBrand(true)} brandOpen={showBrand} />
          </Suspense>
        )}
        {showBrand && (
          <LoadBoundary onClose={() => setShowBrand(false)}>
            <Suspense fallback={null}>
              <BrandEdit
                onClose={() => setShowBrand(false)}
                onSaved={() => {
                  setBrandDomain(savedDomain())
                  setLogoBust(Date.now())
                }}
              />
            </Suspense>
          </LoadBoundary>
        )}
      </div>
    </VaultGate>
  )
}
