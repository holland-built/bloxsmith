import TextInput from '../components/ax/TextInput.jsx'
import AboutPage from '../components/AboutPage.jsx'
import { Component, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { mergeStateKey, nextMergeState } from '../lib/assetColumns.js'
import { UNCLASSIFIED, parseSeen, rankTypes, seenAgo, shareText, typeTotal, unclassifiedCount } from '../lib/assetTypes.js'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { Card, CardGrid, Empty, FeedUnavailable, FIELD_CLS, Skeleton, useChartTheme } from '../components/ui.jsx'
import AssetTable from '../components/ax/AssetTable.jsx'
import AssetCoverage from '../components/AssetCoverage.jsx'
import AssetConnectors from '../components/AssetConnectors.jsx'
import AssetManagePanel from '../components/AssetManagePanel.jsx'
import { emptyWords, listCount, listLine, namesOf, PAGE_SIZE, SHOWN_AT_FIRST, tooManyLine, unknownLine } from '../lib/assetList.js'
import { selectionCounts } from '../lib/assetManage.js'
import AssetDetail from '../components/AssetDetail.jsx'
import { StatusTag } from '../components/EvidenceList.jsx'
import IPHistory from '../components/IPHistory.jsx'
import { Fold } from '../components/PageFolds.jsx'
import { historyAddress } from '../lib/historyAddress.js'
import { periodLine } from '../lib/ipHistory.js'
import { jumpToPanel } from '../lib/jumpToPanel.js'
import { HeadlineStrip, PageTitle } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { formatTime, formatWhen } from '../lib/dates.js'
import { countOf } from '../lib/plainWords.js'
import { setView, useView } from '../lib/view.js'
// Overview.css: the pill the Updated label wears (ov-pill, ov-live).
// Network.css: the list as a whole panel, and Novice's folds.
import './Overview.css'
import './Network.css'
import './Assets.css'

// The Assets tab: a searchable, filterable, paged inventory of every asset
// discovery found. Until this existed, asset data appeared only as scalar
// tiles — Security's "Asset Insights" and Infra's "Asset Discovery" — which
// could say how many there were and never which ones.
//
// WHY THIS TAB DOES NOT POLL, WHEN ALMOST EVERY OTHER ONE DOES. Security.jsx
// polls its CSP panels every 30s and that is right for a threat feed, where
// the whole point is that something new arrived. Asset inventory moves on
// discovery SYNC CYCLES, not second to second, so a poll here would spend two
// upstream cube calls every 30 seconds per open tab to redraw identical rows —
// and it would do it while the operator is mid-scroll through page 4, which is
// the one moment a table must not move under them. There is a Refresh button
// instead. (It re-requests; the server holds its own 5-minute TTL cache, so
// two refreshes inside that window legitimately return the same rows. The
// button makes no promise beyond "ask again".)
//
// WHY EVERY QUERY IS A URL. useApi refetches when its url changes, so search,
// type filter, sort and page are all just parts of a string. That is what
// keeps this component free of fetch orchestration: there is no "did the
// filter change since the request went out" bookkeeping to get wrong, because
// a stale response belongs to a url nobody is asking for any more.

function buildUrl({ q, type, gap, managed, sort, dir, page }) {
  const p = new URLSearchParams()
  if (q) p.set('q', q)
  if (type) p.set('type', type)
  if (gap) p.set('gap', gap)
  p.set('managed', managed)
  p.set('sort', sort)
  p.set('dir', dir)
  p.set('page', String(page))
  return `/api/csp/assets?${p.toString()}`
}

// Last seen as an age ("8h ago"), with the exact local time in its tip. The
// full date-time was cut off in the column at most widths.
function seenCell(v) {
  if (!v) return <span>—</span>
  const d = parseSeen(v)
  if (!d) return <span>{String(v)}</span>
  return <span className="whitespace-nowrap" title={formatWhen(d)}>{seenAgo(v)}</span>
}

// A cell that shows the value it has and an em-dash where it has none. The
// em-dash matters: several of these columns are genuinely sparse upstream
// (vendor is blank on ~19% of assets), and a blank cell reads as a rendering
// bug where "—" reads as "not recorded".
function textCell(v) {
  return <span title={v || undefined}>{v || '—'}</span>
}

const PHONE = '(max-width: 740px)'
const isPhone = () => window.matchMedia(PHONE).matches
// A read that answered "error" at HTTP 200 is as failed as one that never landed.
const failedRead = (api) => !api.loading && (!!api.error || api.data?.availability === 'error')
const reasonOf = (api) => (api.error ? api.error.message : api.data?.reason)

export default function Assets() {
  const advanced = useView() === 'advanced'
  // `input` is what is being typed; `q` is the last query actually searched.
  // Same split Audit.jsx's CSP panel uses, and for the same reason: it is the
  // only way to tell "you have not searched yet" apart from "your search
  // matched nothing", which are different things to put on screen.
  const [input, setInput] = useState('')
  const [q, setQ] = useState('')
  const historyIP = historyAddress(q)
  // The type filter lives in the address (#assets?type=Unclassified), so the
  // Unclassified tile at the top is a plain link to "show them", and a
  // filtered view can be shared or bookmarked.
  const hp = useHashParams()
  const type = hp.type ?? ''
  // A coverage-gap tile filters the list the same way (#assets?gap=<source>).
  const gap = hp.gap ?? ''
  const setType = (t) => setHashParams('assets', { type: t, gap: hp.gap, managed: hp.managed })
  const [sort, setSort] = useState({ key: 'last_seen', dir: 'desc' })
  const [page, setPage] = useState(0)
  // How many of the page's 50 rows are on screen. "Show 25 more" asks nothing.
  const [shown, setShown] = useState(SHOWN_AT_FIRST)
  const [selected, setSelected] = useState(null)
  const managed = ['true', 'false', 'all'].includes(hp.managed) ? hp.managed : gap ? 'all' : 'true'

  // Any change to what is being asked for puts you back on page 1. Without
  // this, narrowing a 2,620-asset list to 12 while sitting on page 4 leaves
  // you on an offset past the end of the new result — an empty table that
  // looks exactly like "your filter matched nothing". Set while rendering, so
  // the old page of the new question is never asked for.
  const asked = [q, type, gap, managed, sort.key, sort.dir].join('|')
  const [askedFor, setAskedFor] = useState(asked)
  if (askedFor !== asked) { setAskedFor(asked); setPage(0); setShown(SHOWN_AT_FIRST) }
  const turnTo = (p) => { setPage(p); setShown(SHOWN_AT_FIRST) }

  const url = useMemo(
    () => buildUrl({ q, type, gap, managed, sort: sort.key, dir: sort.dir, page }),
    [q, type, gap, managed, sort, page],
  )
  // THE TWO SLOWEST READS IN THE APP, AND WHY THEY GET A LONGER LEASH.
  //
  // Both are backed by Cube.js queries against the tenant's asset store, and
  // both are cached server-side for 5 minutes (cache.TTL) with nothing keeping
  // them warm — the dashboard stays hot because ConnStatus polls it from every
  // open tab, and this tab deliberately does not poll (see FetchAssetInventory's
  // comment in go/internal/dashboard/assets.go). So any visit more than five
  // minutes after the last one pays the full cold price.
  //
  // Measured cold against the live tenant on 2026-08-10, seconds:
  //   /api/csp/assets          11.2  11.0  18.5
  //   /api/csp/asset-filters    9.4   6.9
  // against a 12s default budget. That is why the tab so often showed "Asset
  // inventory unavailable": the read had not failed, it had not finished, and
  // the browser threw away an answer the server then went on to cache — which
  // is also why hitting Refresh straight afterwards always worked and made the
  // failure look random.
  //
  // The server side of this was fixed too (the paired cube queries now run
  // concurrently rather than end to end, which took the filters read from 9.4s
  // to 6.9s), but the inventory read is one dominant query and cannot be
  // parallelised below its own latency. The remaining gap is a wait, not a
  // fault, and a wait should be waited for rather than reported as a failure.
  const list = useApi(url, { coldMs: SLOW_COLD_TIMEOUT_MS })
  const filters = useApi('/api/csp/asset-filters', { coldMs: SLOW_COLD_TIMEOUT_MS })
  // Read here, not in their panels, so opening one in Novice or switching the
  // view asks for nothing again.
  const coverage = useApi('/api/csp/asset-coverage', { coldMs: SLOW_COLD_TIMEOUT_MS })
  const connections = useApi('/api/csp/asset-connectors', { coldMs: SLOW_COLD_TIMEOUT_MS })

  // Another Infoblox account: its devices are not these, so nothing open stays.
  useEffect(() => {
    const changed = () => {
      // An open device is a step of its own on a phone, so that step goes with it.
      if (window.history.state?.deviceOpen) window.history.back()
      setSelected(null); setPage(0); setShown(SHOWN_AT_FIRST)
    }
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [])

  // A type or a gap picked further down the page filters a list that may be off
  // the screen, so the list comes to the reader.
  const filter = `${type}|${gap}`
  const filteredBy = useRef(filter)
  useEffect(() => {
    if (filteredBy.current === filter) return
    filteredBy.current = filter
    const box = document.querySelector('[data-panel-id="assets-list"]')?.getBoundingClientRect()
    if (box && (box.top < 0 || box.top > window.innerHeight - 120)) jumpToPanel('assets-list')
  }, [filter])

  function refresh() {
    list.refetch()
    filters.refetch()
  }

  const devices = (
    <AssetList
      key="assets-list"
      panelId="assets-list"
      advanced={advanced}
      historyIP={historyIP}
      search={(
        <SearchRow
          input={input}
          onInput={setInput}
          onSearch={() => setQ(input.trim())}
          onClear={() => { setInput(''); setQ('') }}
          searched={q}
          onRefresh={refresh}
          busy={list.loading || filters.loading}
        />
      )}
      headline={advanced ? null : headlineWords(filters, type)}
      list={list}
      managed={managed}
      onManaged={(value) => setHashParams('assets', { ...hp, managed: value })}
      onShowAll={() => { setInput(''); setQ(''); setHashParams('assets', { managed: 'all' }) }}
      onChanged={refresh}
      allTotal={!filters.loading && !filters.error && filters.data?.availability !== 'error' && typeof filters.data?.total === 'number' ? filters.data.total : null}
      searched={q}
      type={type}
      gap={gap}
      sort={sort}
      onSort={setSort}
      page={page}
      onPage={turnTo}
      shown={shown}
      onShown={setShown}
      selected={selected}
      onSelect={setSelected}
    />
  )
  const types = <FilterBar key="assets-filter-bar" panelId="assets-filter-bar" filters={filters} type={type} onType={setType} />
  const gaps = <AssetCoverage key="assets-coverage" panelId="assets-coverage" gap={gap} read={coverage} />
  const connectors = <AssetConnectors key="assets-connectors" panelId="assets-connectors" read={connections} />
  const missing = (api) => (failedRead(api) ? "Couldn't read it" : null)

  return (
    <KeepRow view={advanced}>
    <div className="w-full px-6 py-5">
      <div className="ov-look mb-1">
        <div className="ov-head">
          <PageTitle>Devices and IP history</PageTitle>
          {/* An answer that says it failed is not an update. */}
          <UpdatedPill
            api={list.data?.availability === 'error' ? { ...list, data: null, error: list.error ?? new Error(list.data.reason) } : list}
            tip="When this list of devices last arrived. It is read again when the search or type changes."
          />
        </div>
      </div>
      <AboutPage page="Devices and IP history" />
      {advanced && <HeadlineStrip label="Headline numbers" items={headlines(filters, type)} />}
      {/* The panelIds sit on the call sites, not only on the Card each wrapper
          returns: CardGrid reads panelId off its OWN direct children to apply a
          saved order, and a wrapper that keeps the id inside is invisible to
          that read. Each wrapper forwards it to its Card unchanged. One grid in
          both views, so the list is the same list after a switch. */}
      <CardGrid layoutKey="assets" plain={!advanced}>
        {devices}
        {advanced && types}
        {advanced && gaps}
        {advanced && connectors}
      </CardGrid>
      {!advanced && (
        <div className="net-folds">
          <Fold name="Device types" asked={type} failed={missing(filters)}>{types}</Fold>
          <Fold name="Discovery connections" failed={missing(connections)}>{connectors}</Fold>
          <Fold name="Coverage gaps" asked={gap} failed={missing(coverage)}>{gaps}</Fold>
          <p className="net-more">
            To manage or unmanage devices, list the unmanaged ones, sort the list or arrange the panels,{' '}
            <button type="button" className="text-link underline underline-offset-2" onClick={() => setView('advanced')}>switch to Advanced</button>.
          </p>
        </div>
      )}
    </div>
    </KeepRow>
  )
}

// Novice draws the devices as rows and Advanced as a table, so after a switch
// the open device (or the list itself) is put back where it was on the screen.
// At the top of the page, the top stays in view.
const openRow = () => document.querySelector('[data-panel-id="assets-list"] [data-open-device]')
class KeepRow extends Component {
  getSnapshotBeforeUpdate(was) {
    if (was.view === this.props.view || window.scrollY === 0) return null
    const row = openRow()
    const el = row ?? document.querySelector('[data-panel-id="assets-list"]')
    return el && { row: !!row, top: el.getBoundingClientRect().top }
  }

  componentDidUpdate(_props, _state, place) {
    if (!place) return
    const put = () => {
      const el = place.row ? openRow() : document.querySelector('[data-panel-id="assets-list"]')
      if (!el) return
      // The table has a scroll of its own, so the row is brought into that first.
      if (place.row) el.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      const top = place.row ? Math.min(place.top, window.innerHeight - 80) : place.top
      window.scrollBy({ top: el.getBoundingClientRect().top - top, behavior: 'instant' })
    }
    put()
    // The grid, the table and the headline numbers find their sizes over the next
    // moments, so it is held there for half a second, or until the reader moves.
    const until = performance.now() + 500
    const stop = new AbortController()
    for (const kind of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(kind, () => stop.abort(), { signal: stop.signal, passive: true })
    const hold = () => {
      if (stop.signal.aborted) return
      if (performance.now() > until) { stop.abort(); return }
      put()
      requestAnimationFrame(hold)
    }
    requestAnimationFrame(hold)
  }

  render() { return this.props.children }
}

// ---------- filter bar: search + the types, largest first ----------

// The default view is deliberately NOT a blank table waiting for a search.
// It is the types this tenant has, largest first with each one's share, so the
// first thing on screen tells you the size and shape of what was found — and
// every row is a one-click way to ask a question, which a search box the
// operator has to guess at is not.
//
// The counts across the top come from the filter feed: the whole inventory,
// not the searched or filtered list. A feed that is down or loading is a dash,
// never zero. Unclassified is a tile of its own because it is the gap on this
// page: assets discovery found and could not name (29% of them on the live
// tenant in the 2026-11 review, shown then as one grey chip among 37). The
// total is printed here only, not again in the panel below.
function headlines(filters, type) {
  const d = filters.data
  const ok = !filters.loading && !filters.error && d?.availability !== 'error'
  const total = ok ? typeTotal(d) : null
  const unc = ok ? unclassifiedCount(d) : null
  const share = unc != null ? shareText(unc, total) : ''
  return [
    { panelId: 'assets-filter-bar', label: 'Devices', value: ok && typeof d?.total === 'number' ? d.total.toLocaleString() : null },
    {
      panelId: 'assets-filter-bar',
      label: 'Unclassified',
      value: unc != null ? unc.toLocaleString() : null,
      note: share ? `${share} of all` : undefined,
      tone: unc > 0 ? 'warn' : undefined,
      // A link that shows them, unless they are already shown (then the tile
      // jumps to the list like the others).
      href: unc > 0 && type !== UNCLASSIFIED ? `#assets?type=${encodeURIComponent(UNCLASSIFIED)}` : undefined,
    },
    // "Types", not "Asset types": on a phone the longer label wrapped and
    // dropped its number below the others (GUI audit R2-B8).
    { panelId: 'assets-filter-bar', label: 'Types', value: ok && Array.isArray(d?.types) ? d.types.length.toLocaleString() : null },
  ]
}

// The same numbers in one line, for Novice. Nothing is said while they load or
// when they could not be read; the fold below then says so.
function headlineWords(filters, type) {
  const [all, unknown, types] = headlines(filters, type)
  if (all.value == null) return null
  const kinds = types.value == null ? '' : `, ${countOf(filters.data.types.length, 'type')}`
  return (
    <>
      {all.value} found in all{kinds}.{' '}
      {unknown.value != null && unknown.value !== '0' && (unknown.href
        ? <a className="text-link underline underline-offset-2" href={unknown.href}>{unknown.value} with no known type</a>
        : `${unknown.value} with no known type`)}{unknown.value != null && unknown.value !== '0' && '.'}
    </>
  )
}

// How many types show before "+N more". Eight covered 90% of the live
// tenant's assets in the 2026-11 review; the rest were a long tail of ones.
const TOP_TYPES = 8

function FilterBar({ filters, type, onType, panelId }) {
  const { COLORS } = useChartTheme()
  const [showAll, setShowAll] = useState(false)
  const d = filters.data
  // Two separate failure sources, and they must both land in the same state:
  // filters.error is the fetch itself dying (network, timeout, non-2xx), and
  // availability === 'error' is the server saying the upstream read failed.
  // Checking only one of them leaves the other rendering as an empty list,
  // which reads as "this tenant has no asset types".
  const unavailable = !!filters.error || d?.availability === 'error'
  const types = d?.types ?? []
  const total = typeTotal(d)
  const ranked = rankTypes(types, total, { top: TOP_TYPES, active: type })
  const rows = showAll ? ranked.all : ranked.shown
  // Bars measure each type against every asset, so a type that is half of
  // them draws half a bar (GUI audit B12). They used to measure against the
  // biggest type, so two types of 50% each drew two full bars. With no total
  // the share is unknown, and so is the bar.

  return (
    <Card
      span={2}
      panelId={panelId}
      title="Device Inventory"
      note="found by Infoblox"
    >
      {filters.loading && !d ? (
        <Skeleton h={72} />
      ) : unavailable ? (
        <FeedUnavailable reason={d?.reason || filters.error?.message} label="Couldn't load Device Inventory" onRetry={() => filters.refetch()} />
      ) : (
        <div className="as-look">
          {/* total === null is a real state: the type query worked and the
              count query did not. It is said here, never shown as 0 — see
              assets.go's assembleAssetFilters. Shares then fall back to the
              sum of the type counts. */}
          {typeof d?.total !== 'number' && (
            <div className="text-note mb-2" style={{ color: COLORS.warn }}>
              total unavailable — the count query failed, the list below did not
            </div>
          )}
          {types.length === 0 ? (
            <div className="text-note text-dim">No device types recorded for this account</div>
          ) : (
            <>
              <div className="as-rank-head" aria-hidden="true"><span>Type</span><span>Devices</span></div>
              <ul className="as-rank" aria-label="Device types, largest first">
                {rows.map((t) => {
                  const active = t.label === type
                  const share = shareText(t.count, total)
                  return (
                    <li key={t.label}>
                      <button
                        type="button"
                        aria-pressed={active}
                        // Clicking the active row clears it. A filter you can turn
                        // on and cannot turn off from the same control is the most
                        // reliable way to strand someone in a filtered view.
                        onClick={() => onType(active ? '' : t.label)}
                        title={active ? 'Show every type' : `Show only ${t.label}`}
                        className={`as-row${t.label === UNCLASSIFIED ? ' gap' : ''}`}
                      >
                        <span className="as-name">{t.label}</span>{' '}
                        {/* A funnel, so the row reads as a filter to press and
                            not as a line of text (GUI audit B12). */}
                        <svg className="as-cue shrink-0 text-dim" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                          <path d="M1 2h10L7 6.5V10L5 11V6.5z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                        </svg>{' '}
                        {typeof t.count === 'number' && <span className="as-count">{t.count.toLocaleString()}</span>}{' '}
                        <span className="as-share">{share}</span>
                        <span className="as-bar" aria-hidden="true">
                          <i style={{ width: total > 0 && typeof t.count === 'number' ? `${Math.min(100, (t.count / total) * 100)}%` : 0 }} />
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              {ranked.hidden > 0 && (
                <button type="button" className="as-more" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
                  {showAll ? 'Show fewer' : `+${ranked.hidden} more`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  )
}

// ---------- the search row ----------

// In the list's own head, above the rows it fills. "Hardware address", not
// "MAC" (GUI audit B10).
function SearchRow({ input, onInput, onSearch, onClear, searched, onRefresh, busy }) {
  const btn = 'px-2.5 py-1.5 rounded-control border border-border bg-field text-field-txt text-copy'
  return (
    <div className="as-search">
      <TextInput {...MACHINE_TEXT}
        placeholder="Find device or IP"
        aria-label="Search devices by name, IP address or hardware (MAC) address"
        value={input}
        onChange={(e) => onInput(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onSearch()}
        className={`${FIELD_CLS} as-search-box`}
      />
      {/* Search is the one filled button: the thing this row is for. */}
      <button
        data-asset-search=""
        type="button"
        onClick={onSearch}
        className="px-2.5 py-1.5 rounded-control border border-accent bg-accent text-on-accent text-copy font-medium"
      >
        Search
      </button>
      {searched && (
        <button type="button" onClick={onClear} className={btn}>
          Clear
        </button>
      )}
      <button type="button" onClick={onRefresh} disabled={busy} className={`${btn} disabled:opacity-40`}>
        {busy ? 'Loading…' : 'Refresh'}
      </button>
    </div>
  )
}

// ---------- the list, beside one device ----------

const SEPARATE = 'The two numbers come from separate reads and can differ for a while.'
const managedTag = (managed) => (managed === true ? { word: 'Managed', tone: 'ok' } : managed === false ? { word: 'Unmanaged', tone: 'warn' } : null)

function AssetList({ list, allTotal, advanced, managed, onManaged, onShowAll, onChanged, searched, type, gap, sort, onSort, page, onPage, shown, onShown, selected, onSelect, panelId, search, headline, historyIP }) {
  const [ticks, setTicks] = useState(new Map())
  const [change, setChange] = useState(null)
  const ticked = [...ticks.values()]
  const actions = selectionCounts(ticked)
  const actionFrom = useRef(null)
  const switchRef = useRef(null)
  const heading = useRef(null)
  const rowsRef = useRef(null)
  const selection = useRef(null)
  useEffect(() => {
    if (!change && actionFrom.current) {
      const target = actionFrom.current.isConnected ? actionFrom.current : switchRef.current?.querySelector('[aria-pressed="true"]') ?? heading.current
      actionFrom.current = null
      target?.focus()
    }
  }, [change])
  // A device that is ticked keeps its tick through every search, filter, sort,
  // page, refresh and view. What was read about it last is what is kept.
  useEffect(() => {
    if (!list.data?.rows) return
    setTicks(current => {
      if (!current.size) return current
      const next = new Map(current)
      for (const row of list.data.rows) if (next.has(row.cqid)) next.set(row.cqid, row)
      return next
    })
  }, [list.data])
  const lastGood = useRef(null)
  // Another account: ticks are the last one's devices. A change that was already
  // sent keeps its panel, so its result is not lost (AssetManagePanel decides).
  useEffect(() => {
    const changed = () => { lastGood.current = null; setTicks(new Map()) }
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [])
  function preview(action, event) {
    actionFrom.current = event.currentTarget
    setChange({ action, rows: ticked.filter(row => row.managed === (action === 'unmanage')) })
  }

  // A new sort order keeps the current rows up until it lands. Swapping the
  // table for a skeleton would destroy the heading that holds keyboard focus.
  // Only for a sort: rows from another search must never show under this one.
  // The same page whose refresh failed keeps its rows too, with their age.
  const scope = `${searched}|${type}|${gap}|${managed}`
  const good = list.data && list.data.availability !== 'error' ? list.data : null
  if (good) lastGood.current = { scope, sort, page, data: good, at: list.readAtRef.current }
  const held = lastGood.current?.scope === scope ? lastGood.current : null
  const sameSort = !!held && held.sort.key === sort.key && held.sort.dir === sort.dir
  const samePage = sameSort && held.page === page
  const failed = failedRead(list)
  // Same page counts too: toggling a sort away and back before it loads returns
  // to the held order, and those rows are still the right ones.
  const resorting = !good && list.loading && !list.error && !!held && (!sameSort || samePage)
  const stale = failed && samePage
  const d = good ?? (resorting || stale ? held.data : list.data)
  const unavailable = failed && !stale
  const rows = d?.rows ?? []
  const visible = rows.slice(0, shown)
  const total = typeof d?.total === 'number' ? d.total : null
  const hasMore = d?.has_more === true
  // An IP or MAC was searched (assetsearch.go). That search only sees devices
  // synced in the last 7 days, so the page says so, and Provider becomes
  // "Seen by": which sources reported the device.
  const byAddress = d?.mode === 'address'

  // Provider and Vendor collapse into one column when they hold the same value
  // on every row. The decision lives in assetColumns.js, not here, because it
  // is not a property of this render: it is made once per search/type/sort
  // state and held across that state's pages, and a page that shows the two
  // differing loses the merge for good. See that file for why.
  //
  // The ref is written during render on purpose. Deriving it in an effect would
  // paint the two-column header first and merge on the following frame — a
  // visible header flicker on every page change. nextMergeState is idempotent
  // for a repeated page, so a StrictMode double-invoke lands on the same answer.
  const mergeRef = useRef(null)
  mergeRef.current = nextMergeState(mergeRef.current, mergeStateKey({ q: searched, type: gap ? `${type}|gap:${gap}` : type, sort }), rows)
  const merged = mergeRef.current.merged

  // keep: true on every column. DataTable auto-hides a column whose cells are
  // all empty, which is right for a one-shot panel and wrong for a paged one:
  // a page where nobody happens to have a vendor recorded would silently drop
  // the Vendor column, and the header would change shape as you page. A stable
  // column set is worth the occasional column of em-dashes.
  const columns = [
    { key: 'name', label: 'Name', sortable: true, keep: true, grow: true, render: (v, r) => <span title={v || undefined} data-open-device={selected?.cqid === r.cqid ? '' : undefined}>{v || '—'}</span> },
    { key: 'type', label: 'Type', sortable: true, keep: true, badge: true },
    { key: 'managed', label: 'Managed', keep: true, render: (value) => <span className={value === true ? 'text-ok' : 'text-muted'}>{value === true ? 'Yes' : value === false ? 'No' : 'Not checked'}</span> },
    // The merged column keeps the `provider` key. Both keys are server-side
    // sortable (assets.go assetSortDims whitelists provider and vendor alike),
    // so this is not a capability limit — it is that a merged column must sort
    // by one of the two, and picking `provider` keeps the sort key stable when
    // a later page unmerges the column back into two.
    ...(merged
      ? [{ key: 'provider', label: 'Provider / Vendor', sortable: true, keep: true, render: textCell }]
      : [
          { key: 'provider', label: 'Provider', sortable: true, keep: true, render: textCell },
          { key: 'vendor', label: 'Vendor', sortable: true, keep: true, render: textCell },
        ]),
    {
      key: 'last_seen',
      label: 'Last seen',
      sortable: true,
      keep: true,
      render: seenCell,
    },
  ]

  // Sorting is server-side, so this only re-points the url. DataTable is in
  // controlled mode (onSort supplied) and will NOT re-sort the rows locally —
  // which is the point: sorting 50 rows in the browser would order the page,
  // not the 2,620 assets the page is a window onto.
  function handleSort(next) {
    onSort((cur) => (cur.key === next.key ? { key: cur.key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key: next.key, dir: 'desc' }))
  }

  // The headline count and this list are two separate reads. With nothing
  // searched or filtered they should agree; when they do not, the list says
  // so, whether it has rows ("2 assets" above "1 of 1") or came back empty
  // (never "no assets discovered" under a headline that counted some).
  // With no total from the list read, only an empty first page is a count:
  // an empty later page means the pages ran out, not that the list is empty.
  const listed = total ?? (page === 0 && rows.length === 0 && !hasMore ? 0 : null)
  const unfiltered = !searched && !type && !gap
  const widest = unfiltered && managed === 'all'
  const expectedTotal = managed === 'all' ? allTotal : d?.counts?.[managed === 'true' ? 'managed' : 'unmanaged']
  const mismatch = unfiltered && expectedTotal != null && listed != null && listed !== expectedTotal
  const count = unavailable || !d ? '' : listCount({ page, shown: visible.length, total, more: hasMore })
  const elsewhere = ticked.filter((t) => !visible.some((r) => r.cqid === t.cqid)).length
  const cannotSend = [tooManyLine(actions.manage, 'manage'), tooManyLine(actions.unmanage, 'unmanage'), unknownLine(actions.unknown)].filter(Boolean)
  // Infoblox counted some and listed none: not an empty list.
  const missingRows = total || (mismatch && expectedTotal) || 0

  const openDevice = (device) => {
    onSelect(device)
    // Its own step in the history, so the phone's Back returns to the list.
    if (isPhone() && !window.history.state?.deviceOpen) window.history.pushState({ ...window.history.state, deviceOpen: true }, '')
  }
  // "Manage devices" ticks the open device and goes to the buttons for what is
  // ticked. On a phone the list has to be back first.
  const toButtons = useRef(false)
  const manageThis = (device) => {
    toButtons.current = true
    setTicks((current) => new Map(current).set(device.cqid, rows.find((r) => r.cqid === device.cqid) ?? device))
    if (isPhone() && window.history.state?.deviceOpen) window.history.back()
  }
  useEffect(() => {
    if (!toButtons.current || (selected && isPhone())) return
    toButtons.current = false
    selection.current?.querySelector('button')?.focus()
  }, [ticks, selected])
  useEffect(() => {
    const onPop = () => { if (isPhone() && !window.history.state?.deviceOpen) onSelect(null) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [onSelect])

  const showMore = () => {
    const first = visible.length
    flushSync(() => onShown(shown + SHOWN_AT_FIRST))
    // The button goes when nothing is left to show; the first new row takes the focus.
    if (document.activeElement === document.body || !document.activeElement) rowsRef.current?.querySelectorAll('[data-ev-row], [data-row-open]')[first]?.focus({ preventScroll: true })
  }
  const allShown = visible.length >= rows.length
  const pager = (
    <>
      {!allShown && <button type="button" className="ev-more" onClick={showMore}>Show {Math.min(SHOWN_AT_FIRST, rows.length - visible.length)} more</button>}
      <Pager page={page} onPage={onPage} hasMore={hasMore} total={total} loading={list.loading} rest={!allShown} always={advanced} />
    </>
  )

  return (
    // Full width: the box holds the list and the device beside it, so the table's
    // own width must not narrow it.
    <Card panelId={panelId} span={6} fit={false} className={`net-list as-list${advanced ? ' as-wide' : ''}`} panelName="Device list"
      // The open device has no info button of its own; its words are in this one.
      aboutExtra={selected && <p>In a device&apos;s details, &ldquo;not recorded&rdquo; means nobody filled that field in, not that the device has none.</p>}>
      <div className="ev" data-open={selected ? '' : undefined}>
        <section className="ev-list" aria-labelledby="as-devices">
          <div className="ev-head">
            <div className="ev-title">
              <h2 id="as-devices" ref={heading} tabIndex={-1}>Devices</h2>
              {count && <span className="ev-count" data-ev-count="">{count}</span>}
            </div>
            <div className={change ? 'as-manage-open' : undefined}>{search}</div>
            {advanced && (
              <div ref={switchRef} className="as-managed-switch" role="group" aria-label="Managed devices filter">
                {[['true', 'Managed', 'managed'], ['false', 'Unmanaged', 'unmanaged'], ['all', 'All', 'all']].map(([value, label, key]) => (
                  <button key={value} type="button" aria-pressed={managed === value} disabled={!!change} onClick={() => onManaged(value)}>
                    {label} {typeof d?.counts?.[key] === 'number' ? d.counts[key].toLocaleString() : '—'}
                  </button>
                ))}
              </div>
            )}
            {headline && <p className="ev-summary" data-asset-headline="">{headline}</p>}
            {!byAddress && <p className="ev-summary" data-asset-line="">
              {listLine({ managed, type, gap, searched, sort })}{advanced && managed !== 'all' ? ' Headline numbers include all devices.' : ''}
              {(type || gap || (!advanced && managed !== 'true')) && <>{' '}<button type="button" className="text-link underline underline-offset-2" onClick={() => { heading.current?.focus({ preventScroll: true }); if (widest) onManaged('true'); else onShowAll() }}>{widest ? 'Show managed devices' : 'Show all devices'}</button></>}
            </p>}
            {byAddress && rows.length > 0 && <p className="ev-summary">
              Managed devices with {d.address} seen in the last {d.window_days} days.
              {d.truncated ? ` Only the first ${(d.fetched ?? rows.length).toLocaleString()} found can be shown.` : ''}
            </p>}
            {d?.managed_scope === 'managed_only' && <p className="ev-summary">{d.scope_reason || 'Address search includes only managed devices seen in the last seven days.'}</p>}
            {stale && (
              <p className="ev-summary ev-warn" role="status" data-ev-stale="">
                Couldn&apos;t refresh. This list is from {held.at ? formatTime(held.at) : 'before'}.{' '}
                <button type="button" className="text-link underline underline-offset-2" onClick={() => list.refetch()}>Try again</button>
              </p>
            )}
          </div>
          {(ticked.length > 0 || change) && <div className="as-work">
            {ticked.length > 0 && <div ref={selection} className="as-selection" role="group" aria-label="Selected devices">
              <span aria-live="polite">{ticked.length} selected</span>
              {actions.manage > 0 && <button type="button" className="as-manage-button" disabled={!!change} onClick={event => preview('manage', event)}>Manage {actions.manage}</button>}
              {actions.unmanage > 0 && <button type="button" className="as-manage-button" disabled={!!change} onClick={event => preview('unmanage', event)}>Unmanage {actions.unmanage}</button>}
              <button type="button" className="as-manage-button" disabled={!!change} onClick={() => { setTicks(new Map()); heading.current?.focus({ preventScroll: true }) }}>Clear</button>
              <p className="as-ticked" data-ticked-names="">{namesOf(ticked)}</p>
              {elsewhere > 0 && <p className="as-note">{elsewhere === ticked.length ? (elsewhere === 1 ? 'It is' : 'They are') : `${elsewhere} of them ${elsewhere === 1 ? 'is' : 'are'}`} not in the rows shown below, and {elsewhere === 1 ? 'is' : 'are'} still selected.</p>}
              {cannotSend.map((line) => <p key={line} className="as-note text-warn">{line}</p>)}
            </div>}
            {change && <AssetManagePanel action={change.action} rows={change.rows} onClose={() => setChange(null)}
              onChanged={(confirmed) => { setTicks((current) => new Map([...current].filter(([id]) => !confirmed.some((r) => r.cqid === id)))); onChanged() }} />}
          </div>}
          <div ref={rowsRef}>
          {list.loading && !d ? (
            <div className="ev-pad" role="status" aria-label="Checking devices"><Skeleton h={320} /></div>
          ) : unavailable ? (
            // The whole reason this branch is separate from the one below: a feed
            // that could not be read must never render as a tenant with no assets.
            <div className="ev-pad"><FeedUnavailable reason={reasonOf(list)} label="Couldn't load Devices" onRetry={() => list.refetch()} /></div>
          ) : rows.length === 0 && page > 0 ? (
            // The pager stays, so Previous is still there to press.
            <>
              <Empty>Nothing more to show.</Empty>
              <Pager page={page} onPage={onPage} hasMore={false} total={total} loading={list.loading} always />
            </>
          ) : rows.length === 0 && missingRows > 0 ? (
            <p className="ev-pad text-muted">
              Infoblox&apos;s list came back empty but its count says {countOf(missingRows, 'device')}. {SEPARATE}
            </p>
          ) : rows.length === 0 ? (
            <Empty>{emptyWords({ byAddress, days: d?.window_days, managed, searched, type, gap })}</Empty>
          ) : (
            <>
              {mismatch && (
                <p className="as-note as-beside">
                  Infoblox listed {countOf(listed, 'device')} but counted {expectedTotal.toLocaleString()}. {SEPARATE}
                </p>
              )}
              {advanced ? (
                <div className="as-asset-list">
                  <AssetTable
                    ticks={ticks}
                    onTicks={setTicks}
                    disabled={!!change}
                    rows={visible}
                    // After an address search, Provider is which sources saw the device.
                    columns={byAddress ? columns.map((c) => (c.key === 'provider' ? { ...c, label: c.label.replace('Provider', 'Seen by') } : c)) : columns}
                    rowCap={PAGE_SIZE}
                    maxHeight={480}
                    stickyHeader
                    sort={sort}
                    onSort={handleSort}
                    rowKey={(r) => r.cqid}
                    onRowClick={openDevice}
                    rowStyle={(r) => (selected && r.cqid === selected.cqid ? { background: 'var(--color-pick-bg)' } : undefined)}
                  />
                </div>
              ) : (
                <ul className="ev-rows" aria-label="Devices">
                  {visible.map((r, i) => <li key={r.cqid ?? i}><DeviceRow row={r} address={byAddress && d.matched !== 'mac' ? d.address : null} open={!!selected && selected.cqid === r.cqid} onOpen={openDevice} /></li>)}
                </ul>
              )}
              {pager}
            </>
          )}
          </div>
        </section>
        <section className="ev-detail" aria-label="Device details" data-history={historyIP ? '' : undefined}>
          {historyIP && <IPHistory key={historyIP} ip={historyIP} onSelect={(device) => openDevice({ ...device, ip: historyIP })} picked={selected?.cqid} />}
          {selected ? (
            <AssetPanel
              cqid={selected.cqid}
              row={selected.period ? selected : rows.find((r) => r.cqid === selected.cqid) ?? selected}
              searchedIP={historyIP}
              onHolder={openDevice}
              onManage={advanced ? manageThis : null}
              managing={!!change}
              gone={!selected.period && !!d && !list.loading && !visible.some((r) => r.cqid === selected.cqid)}
              onClose={() => onSelect(null)}
              fallback={heading}
            />
          ) : !historyIP && <Empty>Pick a device to see its details and the addresses it has had.</Empty>}
        </section>
      </div>
    </Card>
  )
}

// One device in Novice. Infoblox's list does not say which address each device
// has, so the line has its type and when it was last seen; opening it reads the
// addresses.
function DeviceRow({ row, address, open, onOpen }) {
  const tag = managedTag(row.managed)
  const seen = row.last_seen && parseSeen(row.last_seen)
  return (
    <button type="button" className="ev-row" data-ev-row={row.cqid} data-open-device={open ? '' : undefined} aria-current={open || undefined} onClick={() => onOpen(row)}>
      <svg className="as-glyph" viewBox="0 0 18 18" aria-hidden="true"><path d="M6.5 2.5h5v4h-5zM2 11.5h5v4H2zM11 11.5h5v4h-5zM9 6.5V9M4.5 11.5V9h9v2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" /></svg>
      <span className="ev-row-name">
        <b className="ev-name">{row.name || row.cqid}</b>
        <small className="ev-note" title={seen ? formatWhen(seen) : undefined}>{[row.type || 'Type not recorded', address, seen ? `seen ${seenAgo(row.last_seen)}` : 'last seen not recorded'].filter(Boolean).join(' · ')}</small>
      </span>
      {tag && <StatusTag status={tag} />}
      <svg className="ev-go" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  )
}

// Paging is server-side and offset-based. `hasMore` is what drives Next when
// the total is unknown (a failed count query still leaves a usable list); when
// the total IS known, the last page is the one whose end reaches it. Both are
// checked, so Next is offered when either says there is more. `rest` is rows of
// this page still behind "Show 25 more": Next would step over them, so it waits.
function Pager({ page, onPage, hasMore, total, loading, rest, always }) {
  const knownMore = total != null && (page + 1) * PAGE_SIZE < total
  const next = hasMore || knownMore
  const pages = total != null ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : null
  if (!always && page === 0 && (rest || !next)) return null
  const btn = 'px-2.5 py-1.5 rounded-control border border-border bg-field text-field-txt text-copy disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div className="as-pager">
      <span>Page {page + 1}{pages != null ? ` of ${pages.toLocaleString()}` : ''}</span>
      <button type="button" className={btn} disabled={page === 0 || loading} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      {!rest && <button type="button" className={btn} disabled={!next || loading} onClick={() => onPage(page + 1)}>
        Next
      </button>}
    </div>
  )
}

// ---------- one device ----------

// What a device is and the addresses it has had are drawn by the shared
// components/AssetDetail.jsx, as in the search result; this is its place here.
function AssetPanel({ cqid, row, searchedIP, onHolder, onManage, managing, gone, onClose, fallback }) {
  // Opening a row moves focus here, and Close gives it back to the row. Only a
  // keyboard user is scrolled, so a mouse click does not jump the page. On a
  // phone the device takes the list's place, so it starts at its top.
  const closeRef = useRef(null)
  const openedFrom = useRef(null)
  useEffect(() => {
    const close = closeRef.current
    // StrictMode runs this twice: the second run must not record Close itself.
    if (document.activeElement !== close) openedFrom.current = document.activeElement
    if (isPhone()) close?.closest('.ev')?.scrollIntoView({ block: 'start', behavior: 'instant' })
    close?.focus({ preventScroll: true })
    if (!isPhone() && close?.matches(':focus-visible')) close.scrollIntoView({ block: 'nearest' })
  }, [cqid])
  // The list is back on a phone when this goes, also with the browser's Back.
  useEffect(() => {
    const from = openedFrom
    const title = fallback
    return () => setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const back = from.current?.isConnected && from.current !== document.body ? from.current : title.current
      back?.focus({ preventScroll: !isPhone() })
    }, 0)
  }, [fallback])
  const tag = managedTag(row.managed)

  return (
    <>
      {row.period?.earlier ? <StatusTag status={{ word: 'Earlier holder', tone: 'neutral' }} /> : tag && <StatusTag status={tag} />}
      {/* A grid of its own, so arranging the page never counts this panel. */}
      <CardGrid plain>
        <Card
          span={6}
          panelId="assets-detail"
          className="as-device"
          // The heading is whichever device is open, so it is a fine heading and a
          // useless NAME.
          panelName="Device detail"
          title={row.name || row.cqid}
          right={(
            <button ref={closeRef} type="button" className="as-close" onClick={() => { if (isPhone() && window.history.state?.deviceOpen) window.history.back(); else onClose() }}>
              <span className="as-on-phone">Back to the list</span><span className="as-off-phone">Close</span>
            </button>
          )}
        >
          {row.period ? <p className="ev-note">{periodLine(row.period, row.ip)}</p>
            : <p className="ev-note">{[row.type, row.last_seen && `last seen ${formatWhen(parseSeen(row.last_seen))}`].filter(Boolean).join(' · ')}</p>}
          {gone && <p className="as-note" role="status">No longer in this list as it is shown now.</p>}
          <AssetDetail key={cqid} cqid={cqid} folded searchedIP={searchedIP} onHolder={onHolder} />
          {onManage && <button type="button" className="as-manage-link" disabled={managing} onClick={() => onManage(row)}>Manage devices</button>}
        </Card>
      </CardGrid>
    </>
  )
}
