import { lazy, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { tokenFetch } from '../lib/authFetch.js'
import { noteTenant, refreshFeeds, useApi, useWatcherCount } from '../lib/api.js'
import { setGroups, useGroups } from '../lib/groups.js'
import { REFRESH_CHOICES, setRefresh, useRefreshChoice } from '../lib/refresh.js'
import { formatDay, formatTime } from '../lib/dates.js'
import Select from './ax/Select.jsx'
import { NavIcon } from './JobNav.jsx'
import ControlBoundary from './ax/ControlBoundary.jsx'

// Only someone with two accounts ever opens it, so it loads when it is opened.
const TenantList = lazy(() => import('./TenantList.jsx'))

// Long enough that repeated presses cannot keep emptying the server's cache
// while the slowest reads (3.5-7.5s cold) are still coming back.
const REFRESH_PAUSE_MS = 5000
const REFRESH_OFF = 'Automatic refresh is off'

// One pause for the whole app: the page bar and the menu each draw this control,
// and a pause kept per button would let the second one empty the cache again.
let refreshPaused = false
const pauseListeners = new Set()
const setRefreshPaused = (value) => {
  refreshPaused = value
  pauseListeners.forEach((listen) => listen())
}
const onPauseChange = (listen) => {
  pauseListeners.add(listen)
  return () => pauseListeners.delete(listen)
}

// When the account's data last arrived, for the header and the phone menu. A
// failed read leaves the last good time alone.
let lastRead = null
const readListeners = new Set()
const noteRead = (at) => {
  if (at === lastRead) return
  lastRead = at
  readListeners.forEach((listen) => listen())
}
const onRead = (listen) => {
  readListeners.add(listen)
  return () => readListeners.delete(listen)
}
export function LastRead() {
  const at = useSyncExternalStore(onRead, () => lastRead)
  return <span className="frame-updated" data-last-read="">{at ? <><span className="frame-updated-day">{formatDay(at)} · </span>Updated {formatTime(at)}</> : 'Not read yet'}</span>
}

/** How often the screen reloads by itself, and a button to reload it now. */
export function RefreshControl() {
  const choice = useRefreshChoice()
  const paused = useSyncExternalStore(onPauseChange, () => refreshPaused)
  const refreshNow = () => {
    if (refreshPaused) return
    setRefreshPaused(true)
    refreshFeeds()
    setTimeout(() => setRefreshPaused(false), REFRESH_PAUSE_MS)
  }
  return (
    <span className="frame-refresh" data-off={choice === 'off' ? '' : undefined}>
      {choice === 'off' && <span className="frame-refresh-off">{REFRESH_OFF}</span>}
      <Select
        aria-label="Automatic refresh"
        title="How often this page reloads its data"
        value={choice}
        onChange={(e) => setRefresh(e.target.value)}
        className="border"
      >
        {REFRESH_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </Select>
      <button
        type="button"
        onClick={refreshNow}
        disabled={paused}
        aria-label="Refresh now"
        title="Refresh now"
        className="frame-icon disabled:opacity-50 disabled:cursor-default"
      >
        <span className={paused ? 'inline-grid motion-safe:animate-spin' : 'inline-grid'}><NavIcon name="refresh" /></span>
      </button>
    </span>
  )
}

// The lists each /api/data page shows, read from its tab (see PAGE_FEEDS use).
const PAGE_FEEDS = { network: ['subnets'], infra: ['hosts'], daily: ['subnets', 'hosts'] }
const pageId = () => window.location.hash.slice(1).split('?')[0]
const subscribeHash = (cb) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

/** The account in the header. What a change to it would do goes to `foot`, the bottom bar. */
export default function ConnStatus({ write, foot, calm = false }) {
  const parts = useGroups()
  const [locked, setLocked] = useState(false)
  const [open, setOpen] = useState(false)
  const chipRef = useRef(null)
  // Kept here, not in the list: closing the list must not allow a second switch
  // while the first is still being answered, or lose its refusal.
  const [switching, setSwitching] = useState(false)
  const [switchErr, setSwitchErr] = useState('')
  const [, forceTick] = useState(0)

  // Adopts only within 2s, which in practice means only VaultGate's read: the
  // gate reads this url to decide whether to draw the app, and hands its answer
  // over (shareResult) just before this mounts. Every 30s poll after that still
  // asks for itself, so the lock check in lib/api.js stays this poll's own.
  const { data: status, error: statusError, loading: statusLoading } = useApi('/api/vault/status', { poll: 30000, adoptIfFresherThan: 2000, live: true })
  // Switches changed elsewhere reach an open page with this poll.
  useEffect(() => { setGroups(status?.groups) }, [status])
  // ADOPTS, because this dot and the Overview tab want the same 294KB and used
  // to fetch it separately — this one at t=39ms and Overview at t=331ms on every
  // load, measured 2026-08-27. Whichever of the two asks second now takes the
  // other's answer. The window is 2000ms: an order of magnitude above the
  // measured 261ms gap between the two mounts, and far below both poll intervals
  // (60s here, 30s there), so it collapses the duplicate without ever merging
  // two intended poll cycles into one.
  //
  // Nothing about this dot's own freshness claim changes: it reports when data
  // was last SEEN, and an adopted result was seen just as recently as a fetched
  // one — more recently, in fact, than the request this call site no longer makes.
  //
  // The window is 45s, not 2s, so the dot shares the PAGE's poll as well as its
  // mount. Overview, Network, Infra and Daily poll this url every 30s, so at each
  // of this dot's 60s ticks one of their answers is at most ~30s old and is taken
  // instead of a third full fetch a minute. 45s sits between the two: above a
  // 30s page poll, below this dot's own 60s, so it never re-takes its own answer
  // from the tick before. On every other page nobody else asks and it fetches as
  // it always did, which also keeps the server's full aggregate warm for the
  // pages above.
  const { data: rows, error: dataError, loading: dataLoading, readAtRef } = useApi('/api/data', { poll: 60000, adoptIfFresherThan: 45000, live: true })

  useEffect(() => {
    const onLocked = () => setLocked(true)
    window.addEventListener('bx:vault-locked', onLocked)
    return () => window.removeEventListener('bx:vault-locked', onLocked)
  }, [])

  useEffect(() => {
    if (status && (status.ready || status.vaultMode === false)) setLocked(false)
  }, [status])

  // Another browser tab can switch tenant without reloading this one.
  const activeId = status?.active
  useEffect(() => { noteTenant(activeId) }, [activeId])

  const FEED_KEYS = ['subnets', 'hosts', 'leases']
  // Which of these lists each page that reads /api/data actually shows, so a
  // hosts failure is not named on Network, which shows only subnets (Codex
  // review). A page missing here is assumed to show all three.
  const pageFeeds = PAGE_FEEDS[useSyncExternalStore(subscribeHash, pageId, () => '')] || FEED_KEYS
  // The header reads /api/data on every page. Its failure is worth a warning
  // only where the page on screen reads it too (GUI audit E9: the warning
  // showed on AI, which has no failed panel).
  const pageReadsData = useWatcherCount('/api/data') > 1
  const meta = rows?._meta || {}
  const totals = rows?._totals || {}

  const hasData =
    !dataError &&
    rows &&
    FEED_KEYS.some((k) => Array.isArray(rows[k]) && rows[k].length > 0)

  // A degraded/all-error /api/data payload must not present the same "no data"
  // pill as a genuinely empty tenant — dead feeds still say hasData===false,
  // so this checks the per-feed _meta and _totals.degraded that /api/data
  // ships specifically to tell the two apart.
  const feedsDegraded =
    !!dataError ||
    !!totals.degraded ||
    FEED_KEYS.some((k) => meta[k] === 'error')

  // The lists that failed: each one marked so, or all three when the whole
  // read failed, or when it is degraded with nothing loaded to tell them apart.
  const marked = FEED_KEYS.filter((k) => meta[k] === 'error')
  const failedFeeds = (dataError || (feedsDegraded && !hasData && !marked.length) ? FEED_KEYS : marked)
    .filter((k) => pageFeeds.includes(k))

  // Every answer that carried something counts, an empty account's too.
  // The time is the read's own: an answer the same as the last one changes no
  // rows, so the 5s tick below is what brings a new time to the screen.
  const arrived = !dataError && rows && (hasData || !feedsDegraded)
  useEffect(() => { if (arrived) noteRead(readAtRef.current) })

  // Tick every 5s so the tooltip's "Xs ago" stays fresh.
  useEffect(() => {
    const id = setInterval(() => forceTick((n) => n + 1), 5000)
    return () => clearInterval(id)
  }, [])

  const statusOk = status && (status.ready || status.vaultMode === false)
  const isLocked = locked || (status && status.ready === false) || (!status && statusError)

  // The tenant's NAME and its STATE are two facts and the chip says both. They
  // used to share one slot, so a failing feed or an empty estate replaced the
  // name with "feed error" or "no data" — and once the write words moved in
  // beside it, "feed error · Changes allowed" named no tenant at all, which is
  // the one thing a permission verdict must never leave out.
  let color = 'var(--color-crit)'
  let stateWord = 'offline'
  let stateTone = 'text-crit'
  if (isLocked) {
    stateWord = 'locked'
  } else if ((!status && statusLoading) || (statusOk && !rows && !dataError && dataLoading)) {
    // No answer yet is not "offline" or "empty".
    color = 'var(--color-muted)'
    stateWord = 'checking'
    stateTone = 'text-muted'
  } else if (statusOk && failedFeeds.length && pageReadsData) {
    // Name what did not load (GUI audit E9), checked BEFORE "has data": with
    // subnets loaded and hosts failed, the header must still say hosts failed.
    const list = new Intl.ListFormat('en').format(failedFeeds.map((k) => ({ leases: 'address leases', subnets: 'networks' }[k] ?? k)))
    stateWord = `${list[0].toUpperCase()}${list.slice(1)} didn't load`
  } else if (statusOk && hasData) {
    color = 'var(--color-ok)'
    stateWord = ''
  } else if (statusOk && feedsDegraded) {
    // Nothing on this page comes from the lists that failed.
    color = 'var(--color-muted)'
    stateWord = ''
  } else if (statusOk) {
    color = 'var(--color-warn)'
    stateWord = 'empty'
    stateTone = 'text-warn'
  }
  // The name, when the vault can say which tenant is active.
  const knownName = status?.tenants?.find((t) => t.id === status?.active)?.label || ''

  const tenantName = knownName || status?.active || 'tenant'
  const secsAgo = lastRead ? Math.round((Date.now() - lastRead) / 1000) : null
  const title = `${tenantName} · last data fetch ${secsAgo === null ? 'never' : `${secsAgo}s ago`}`

  // The build version used to be spelled out here as `· v{version}`, which on a
  // dev build renders "· vdev-4244bde" — a git sha, next to a tenant name, in
  // the one badge that is supposed to say who you are connected as. It reads
  // like part of the account. It is still in the "…" Settings sheet, which is
  // where a build number belongs.

  const tenants = status?.tenants ?? []
  const activeTenant = status?.active ?? null
  // Only worth opening for a choice. One tenant is not a choice, and a locked
  // vault has nothing to switch between.
  const canSwitch = !isLocked && tenants.length > 1

  const switchTenant = async (id) => {
    if (id === activeTenant || switching) return
    setSwitching(true)
    setSwitchErr('')
    const d = await tokenFetch('/api/vault/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).then((r) => r.json()).catch(() => ({}))
    if (d.ok) {
      // RELOAD, deliberately. The server rotates its cache on a tenant switch
      // (main.go's authReset), so nothing stale is served — but every panel in
      // the browser keeps the PREVIOUS tenant's rows on screen until its own
      // poll comes round, which is 15s on some tabs and 60s on others. A reader
      // watching numbers that belong to the account they just left cannot tell
      // that from a broken dashboard.
      window.location.reload()
      return
    }
    setSwitching(false)
    setSwitchErr(d.error || 'Could not switch account.')
  }

  // What a write would do, in words. Nothing is said until there is an answer,
  // and a failed read or `known: false` is "Can't tell" — never the last good
  // verdict, and never read-only. A locked or offline tenant says so in its state
  // word already and gets no permission words at all.
  let writeWords = ''
  let writeTone = ''
  let writeIcon = ''
  if (statusOk && !isLocked) {
    const writeTarget = write.data
    if (write.checking) {
      // Nothing is said until there is an answer to say.
    } else if (write.error || !writeTarget || writeTarget.known !== true) {
      writeWords = "Can't tell"
      writeTone = 'text-crit'
    } else {
      // A CSP account switch moves where a change lands without moving the
      // tenant named here: the write target's id is `<tenant>/<account>`, with
      // `-` for no switch. Its label is the base tenant's, so the id is what
      // tells them apart, and "Changes allowed" beside the wrong name would be
      // a false statement. Settings names the account.
      const switched = typeof writeTarget.tenant === 'string' && !writeTarget.tenant.endsWith('/-')
      const elsewhere = switched ? ' in another account' : ''
      // With Automation and Demos both off nothing here can change the account.
      const can = writeTarget.writable && (parts.automation || parts.demos)
      writeWords = writeTarget.writable && !can ? 'Automation is off' : (can ? 'Changes allowed' : 'Look only') + elsewhere
      writeIcon = can ? 'check' : 'lock'
      // A permission is not a status (DESIGN.md), so neither verdict takes
      // the warning colour; only "Can't tell", above, is a problem.
    }
  }

  // The name beside a permission verdict, always. The vault names the active
  // tenant when it has a list; a single-key server has none, and then the write
  // target's own label stands in, and failing that the chip says "This
  // connection" — a verdict with no subject is the one thing it must not show.
  // With nothing to say about permission, a healthy single-key server is simply
  // "connected" and a failing one is its state word alone.
  const shownName =
    knownName ||
    (write.data && write.data.label) ||
    (writeWords ? 'This connection' : stateWord ? '' : 'connected')

  // The name and state wrap instead of truncating, however many lines it takes,
  // because "Changes allowed in another account" cut to "Changes…" would hide
  // the one part that matters before Provision is pressed.
  // The side menu's account row: initials, the name, and a quieter line under
  // it with the state, what a change would do, or where the account lives.
  const initials = (shownName || 'Account').split(/[\s._/-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
  const body = calm ? (
    <>
      <span className="calm-avatar" aria-hidden="true">{initials}</span>
      <span className="frame-conn-body calm-account">
        <span>{shownName || 'Account'}</span>
        {stateWord ? <span data-state className={stateTone}>{stateWord}</span> : <small>{writeWords || 'Infoblox Portal'}</small>}
      </span>
      {canSwitch && <NavIcon name="caret" size={12} />}
    </>
  ) : (
    <>
      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
      <span className="frame-conn-body">
        {shownName && (
          <span>{shownName}</span>
        )}
        {stateWord && (
          <span
            data-state
            className={stateTone}
          >
            {stateWord}
          </span>
        )}
      </span>
      {/* A chip that opens a tenant list says so; one tenant is not a choice. */}
      {canSwitch && (
        <NavIcon name="caret" size={12} />
      )}
    </>
  )
  const chipCls = 'frame-conn'
  // What a change would do stands on its own at the other end of the row, so a
  // long account name cannot push it out of sight. It wraps, and is never cut.
  const permission = writeWords && foot && createPortal(
    <span data-permission={writeIcon === 'check' ? 'allowed' : ''} className={`frame-permission ${writeTone}`}>
      {writeIcon && <NavIcon name={writeIcon} size={14} />}<span data-write="">{writeWords}</span>
    </span>, foot,
  )

  if (!canSwitch) {
    return (
      <span className="frame-where" title={`${title}${writeWords ? ` · ${writeWords}` : ''}`}>
        {/* The browser's own popover: a tap opens it, Escape or a tap away closes it. */}
        <button type="button" popoverTarget="conn-details" className={chipCls}>
          {body}
        </button>
        <div id="conn-details" popover="auto" onBeforeToggle={(e) => setOpen(e.newState === 'open')}>
          {open && [shownName, stateWord, writeWords].filter(Boolean).join(' · ')}
        </div>
        {permission}
      </span>
    )
  }

  // The list takes the keys once it has focus; until its file is here the chip
  // still closes it.
  const onMenuKey = (e) => {
    if (!open || (e.key !== 'Escape' && e.key !== 'Tab')) return
    if (e.key === 'Escape') e.stopPropagation()
    setOpen(false)
    chipRef.current?.focus({ preventScroll: true })
  }

  return (
    <span className="frame-where">
    <span className="frame-tenant" onKeyDown={onMenuKey}>
      <button
        ref={chipRef}
        type="button"
        className={chipCls}
        title={`${title}${writeWords ? ` · ${writeWords}` : ''} — click to switch account`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => { setSwitchErr(''); setOpen((o) => !o) }}
      >
        {body}
      </button>
      {open && (
        <ControlBoundary fallback={<span role="status" className="absolute top-full z-50 border bg-card p-2">Loading accounts… Settings can switch them too.</span>}>
          <TenantList tenants={tenants} active={activeTenant} switching={switching} error={switchErr} onSwitch={switchTenant} onClose={() => setOpen(false)} />
        </ControlBoundary>
      )}
      {switchErr && !open && <span role="alert" className="text-crit">{switchErr}</span>}
    </span>
    {permission}
    </span>
  )
}
