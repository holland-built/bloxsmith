import TextInput from '../components/ax/TextInput.jsx'
import AboutPage from '../components/AboutPage.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import ItemLink from '../components/ItemLink.jsx'
import { SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { mergeStateKey, nextMergeState } from '../lib/assetColumns.js'
import { UNCLASSIFIED, parseSeen, rankTypes, seenAgo, shareText, typeTotal, unclassifiedCount } from '../lib/assetTypes.js'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { Card, CardGrid, Empty, FeedUnavailable, FIELD_CLS, Skeleton, useChartTheme } from '../components/ui.jsx'
import { DataTable } from '../components/DataTable.jsx'
import AssetCoverage from '../components/AssetCoverage.jsx'
import AssetConnectors from '../components/AssetConnectors.jsx'
import AssetManagePanel from '../components/AssetManagePanel.jsx'
import { selectionCounts } from '../lib/assetManage.js'
import IPHistory from '../components/IPHistory.jsx'
import { historyAddress } from '../lib/historyAddress.js'
import { HeadlineStrip, PageTitle } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import './Assets.css'
import { formatWhen } from '../lib/dates.js'
import { countOf } from '../lib/plainWords.js'
// Overview.css: the pill the Updated label wears (ov-pill, ov-live).
import './Overview.css'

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

const PAGE_SIZE = 50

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

export default function Assets() {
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
  const [selected, setSelected] = useState(null)
  const managed = ['true', 'false', 'all'].includes(hp.managed) ? hp.managed : gap ? 'all' : 'true'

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

  // Any change to what is being asked for puts you back on page 1. Without
  // this, narrowing a 2,620-asset list to 12 while sitting on page 4 leaves
  // you on an offset past the end of the new result — an empty table that
  // looks exactly like "your filter matched nothing".
  useEffect(() => {
    setPage(0)
    setSelected(null)
  }, [q, type, gap, managed, sort])

  function refresh() {
    list.refetch()
    filters.refetch()
  }

  return (
    <div className="w-full px-6 py-5">
      <div className="ov-look mb-1">
        <div className="ov-head">
          <PageTitle>Devices</PageTitle>
          <UpdatedPill api={list} tip="When this list of assets last arrived. It is read again when the search or type changes." />
        </div>
      </div>
      <AboutPage page="Devices" />
      <HeadlineStrip label="Headline numbers" items={headlines(filters, type)} />
      {/* The panelIds sit on the call sites, not only on the Card each wrapper
          returns: CardGrid reads panelId off its OWN direct children to apply a
          saved order, and a wrapper that keeps the id inside is invisible to
          that read. Each wrapper forwards it to its Card unchanged. */}
      <CardGrid layoutKey="assets">
        <AssetCoverage panelId="assets-coverage" gap={gap} />
        <FilterBar
          panelId="assets-filter-bar"
          filters={filters}
          type={type}
          onType={setType}
        />
        <AssetList
          panelId="assets-list"
          history={historyIP ? <IPHistory key={historyIP} ip={historyIP} onSelect={setSelected} /> : null}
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
          list={list}
          managed={managed}
          onManaged={(value) => { setPage(0); setHashParams('assets', { ...hp, managed: value }) }}
          onChanged={refresh}
          allTotal={!filters.loading && !filters.error && filters.data?.availability !== 'error' && typeof filters.data?.total === 'number' ? filters.data.total : null}
          searched={q}
          type={type}
          gap={gap}
          sort={sort}
          onSort={setSort}
          page={page}
          onPage={setPage}
          selected={selected}
          onSelect={setSelected}
        />
        {/* The only conditional child in this grid, so it carries an explicit
            key as well as the panelId. Without one its key is positional, and
            Children.toArray would hand the same key to whatever child sits at
            that index once the detail panel closes. */}
        {selected && (
          <AssetDetail
            key="assets-detail"
            panelId="assets-detail"
            cqid={selected.cqid}
            row={selected}
            onClose={() => setSelected(null)}
          />
        )}
        <AssetConnectors panelId="assets-connectors" />
      </CardGrid>
    </div>
  )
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
    { panelId: 'assets-filter-bar', label: 'Assets', value: ok && typeof d?.total === 'number' ? d.total.toLocaleString() : null },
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
      title="Asset Inventory"
      note="found by Infoblox"
    >
      {filters.loading && !d ? (
        <Skeleton h={72} />
      ) : unavailable ? (
        <FeedUnavailable reason={d?.reason || filters.error?.message} label="Couldn't load Asset Inventory" onRetry={() => filters.refetch()} />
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
            <div className="text-note text-dim">no asset types recorded for this tenant</div>
          ) : (
            <>
              <div className="as-rank-head" aria-hidden="true"><span>Type</span><span>Assets</span></div>
              <ul className="as-rank" aria-label="Asset types, largest first">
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

// In the Asset list's own header, beside the rows it fills. It sat in the
// Asset Inventory panel, so a search changed a different panel from the one
// it was typed into (GUI audit B12). "Hardware address", not "MAC" (B10).
function SearchRow({ input, onInput, onSearch, onClear, searched, onRefresh, busy }) {
  const btn = 'px-2.5 py-1.5 rounded-control border border-border bg-field text-field-txt text-copy'
  return (
    <div className="flex items-center gap-2 min-w-0">
      {/* Shrinks on a phone: at a fixed 220px the box ran off the left
          edge of the card. */}
      <TextInput {...MACHINE_TEXT}
        placeholder="Name or address"
        aria-label="Search assets by name, IP address or hardware (MAC) address"
        value={input}
        onChange={(e) => onInput(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onSearch()}
        className={`${FIELD_CLS} min-w-0 w-full sm:w-[240px]`}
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

// ---------- the list ----------

function AssetList({ list, allTotal, managed, onManaged, onChanged, searched, type, gap, sort, onSort, page, onPage, selected, onSelect, panelId, search, history }) {
  const [ticks, setTicks] = useState(new Map())
  const [change, setChange] = useState(null)
  const ticked = [...ticks.values()]
  const actions = selectionCounts(ticked)
  const actionFrom = useRef(null)
  const switchRef = useRef(null)
  useEffect(() => {
    if (!change && actionFrom.current) {
      const target = actionFrom.current.isConnected ? actionFrom.current : switchRef.current?.querySelector('[aria-pressed="true"]')
      target?.focus()
    }
  }, [change])
  useEffect(() => {
    if (!list.data?.rows) return
    setTicks(current => {
      const next = new Map(current)
      for (const row of list.data.rows) if (next.has(row.cqid)) next.set(row.cqid, row)
      return next
    })
  }, [list.data])
  function preview(action, event) {
    actionFrom.current = event.currentTarget
    setChange({ action, rows: ticked.filter(row => row.managed === (action === 'unmanage')) })
  }
  function closeChange() {
    setChange(null)
  }
  function switchManaged(value) {
    onManaged(value)
  }
  // However the Managed choice changes (switch, link, address), ticks from the
  // old list are cleared, as the help text says.
  const lastManaged = useRef(managed)
  useEffect(() => {
    if (lastManaged.current !== managed) { lastManaged.current = managed; setTicks(new Map()) }
  }, [managed])
  // A new sort order keeps the current rows up until it lands. Swapping the
  // table for a skeleton would destroy the heading that holds keyboard focus.
  // Only for a sort: rows from another search must never show under this one.
  const scope = `${searched}|${type}|${gap}|${managed}`
  const lastShown = useRef(null)
  if (list.data) lastShown.current = { scope, sort, page, data: list.data }
  const held = lastShown.current
  // Same page counts too: toggling a sort away and back before it loads returns
  // to the held order, and those rows are still the right ones.
  const resorting = !list.data && list.loading && !list.error && held?.scope === scope
    && (held.sort.key !== sort.key || held.sort.dir !== sort.dir || held.page === page)
  const d = resorting ? held.data : list.data
  const unavailable = !!list.error || d?.availability === 'error'
  const rows = d?.rows ?? []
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
    { key: 'select', label: '', keep: true, width: 42, render: (_v, row) => (
      <input type="checkbox" aria-label={`Select ${row.name || row.cqid}`} checked={ticks.has(row.cqid)} disabled={!!change || (row.managed == null && !ticks.has(row.cqid))}
        title={row.managed == null ? 'Managed state could not be read' : undefined}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => setTicks((current) => {
          const next = new Map(current)
          if (event.target.checked) next.set(row.cqid, row)
          else next.delete(row.cqid)
          return next
        })} />
    ) },
    { key: 'name', label: 'Name', sortable: true, keep: true, grow: true, render: textCell },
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
  const expectedTotal = managed === 'all' ? allTotal : d?.counts?.[managed === 'true' ? 'managed' : 'unmanaged']
  const mismatch = unfiltered && expectedTotal != null && listed != null && listed !== expectedTotal
  const SEPARATE = 'The two numbers come from separate reads and can differ for a while.'

  const from = page * PAGE_SIZE + 1
  const to = page * PAGE_SIZE + rows.length

  return (
    <Card
      span={4}
      // The one card in the app that opts out of content-driven width: this is
      // the page's primary table, not a dashboard panel, so it takes the four
      // tracks it declares (the filter panel has the other two beside it)
      // rather than shrinking to its columns.
      fit={false}
      panelId={panelId}
      // Not "Assets" again, the page's own name (GUI audit B12).
      title="Asset list"
      right={<div ref={switchRef} className="as-managed-switch" role="group" aria-label="Managed assets filter">
        {[['true', 'Managed', 'managed'], ['false', 'Unmanaged', 'unmanaged'], ['all', 'All', 'all']].map(([value, label, key]) => (
          <button key={value} type="button" aria-pressed={managed === value} disabled={!!change} onClick={() => switchManaged(value)}>
            {label} {typeof d?.counts?.[key] === 'number' ? d.counts[key].toLocaleString() : '—'}
          </button>
        ))}
      </div>}
    >
      <div className={`as-asset-list${change ? ' as-manage-open' : ''}`}>
      {managed !== 'all' && !byAddress && <p className="text-note text-muted mb-2">Showing {managed === 'true' ? 'managed' : 'unmanaged'} assets only. Headline numbers include all assets.</p>}
      <div className="mb-3">{search}</div>
      {history}
      {ticked.length > 0 && <div className="as-selection" aria-label="Selected assets">
        <span aria-live="polite">{ticked.length} selected</span>
        {actions.manage > 0 && <button type="button" className="as-manage-button" disabled={!!change} onClick={event => preview('manage', event)}>Manage {actions.manage}</button>}
        {actions.unmanage > 0 && <button type="button" className="as-manage-button" disabled={!!change} onClick={event => preview('unmanage', event)}>Unmanage {actions.unmanage}</button>}
        <button type="button" className="as-manage-button" disabled={!!change} onClick={() => setTicks(new Map())}>Clear</button>
      </div>}
      {change && <AssetManagePanel action={change.action} rows={change.rows} onClose={closeChange}
        onChanged={() => { setTicks(new Map()); onChanged() }} />}
      {d?.managed_scope === 'managed_only' && <p className="text-note text-muted mb-2">{d.scope_reason || 'Address search includes only managed devices seen in the last seven days.'}</p>}
      {list.loading && !d ? (
        <Skeleton h={320} />
      ) : unavailable ? (
        // The whole reason this branch is separate from the one below: a feed
        // that could not be read must never render as a tenant with no assets.
        <FeedUnavailable reason={d?.reason || list.error?.message} label="Couldn't load Asset list" onRetry={() => list.refetch()} />
      ) : rows.length === 0 && page > 0 ? (
        // The pager stays, so Previous is still there to press.
        <>
          <Empty>Nothing more to show.</Empty>
          <Pager page={page} onPage={onPage} hasMore={false} total={total} loading={list.loading} />
        </>
      ) : rows.length === 0 && mismatch && expectedTotal > 0 ? (
        <p className="text-note text-muted py-2">
          Infoblox's list came back empty but its count says {countOf(expectedTotal, 'asset')}. {SEPARATE}
        </p>
      ) : rows.length === 0 ? (
        <Empty>
          {gap && !byAddress
            ? `every device seen on the network is in ${gap}`
            : byAddress
            ? `No device with that address was seen in the last ${d.window_days} days`
            : managed !== 'all' ? `no ${managed === 'true' ? 'managed' : 'unmanaged'} assets match`
            : searched || type ? 'no assets match' : 'no assets discovered for this tenant'}
        </Empty>
      ) : (
        <>
          {mismatch && (
            <p className="text-note text-muted mb-2">
              Infoblox listed {countOf(listed, 'asset')} but counted {expectedTotal.toLocaleString()}. {SEPARATE}
            </p>
          )}
          {gap && !byAddress && (
            <p className="text-note text-muted mb-2">
              Showing devices seen on the network but not in {gap}.{' '}
              <button type="button" className="underline" onClick={() => setHashParams('assets', {})}>
                Show all devices
              </button>
            </p>
          )}
          {byAddress && (
            <p className="text-note text-muted mb-2">
              Devices with {d.address} seen in the last {d.window_days} days.
              {d.truncated ? ` Only the first ${(d.fetched ?? rows.length).toLocaleString()} found can be shown.` : ''}
            </p>
          )}
          <DataTable
            rows={rows}
            // After an address search, Provider is which sources saw the device.
            columns={byAddress ? columns.map((c) => (c.key === 'provider' ? { ...c, label: c.label.replace('Provider', 'Seen by') } : c)) : columns}
            rowCap={PAGE_SIZE}
            maxHeight={480}
            stickyHeader
            sort={sort}
            onSort={handleSort}
            rowKey={(r) => r.cqid}
            onRowClick={onSelect}
            rowStyle={(r) => (selected && r.cqid === selected.cqid ? { background: 'var(--color-pick-bg)' } : undefined)}
          />
          <Pager
            page={page}
            onPage={onPage}
            hasMore={hasMore}
            total={total}
            loading={list.loading}
            // Which rows these are. It sat in the header, where the search
            // row now is (GUI audit B12).
            range={`${from.toLocaleString()}–${to.toLocaleString()}${total != null ? ` of ${total.toLocaleString()}` : ''}`}
          />
        </>
      )}
      </div>
    </Card>
  )
}

// Paging is server-side and offset-based. `hasMore` is what drives Next when
// the total is unknown (a failed count query still leaves a usable list); when
// the total IS known, the last page is the one whose end reaches it. Both are
// checked, so Next is offered when either says there is more.
function Pager({ page, onPage, hasMore, total, loading, range }) {
  const knownMore = total != null && (page + 1) * PAGE_SIZE < total
  const next = hasMore || knownMore
  const pages = total != null ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : null
  const btn = 'px-2.5 py-1.5 rounded-control border border-border bg-field text-field-txt text-copy disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div className="flex items-center justify-end gap-2 pt-2">
      <span className="text-note text-dim mr-auto">
        {range ? <><span>{range}</span>{' · '}</> : null}
        <span>Page {page + 1}{pages != null ? ` of ${pages.toLocaleString()}` : ''}</span>
      </span>
      <button type="button" className={btn} disabled={page === 0 || loading} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <button type="button" className={btn} disabled={!next || loading} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </div>
  )
}

// ---------- row detail ----------

// The fields here are the second budget of six cube dimensions (the cube
// blocks a seventh outright), fetched per row rather than per page. os is the
// reason this panel exists at all: it is blank on 72% of assets, so it costs
// a table column almost nothing is in — but on the one asset someone clicked,
// it is often the first thing they wanted.
function AssetDetail({ cqid, row, onClose, panelId }) {
  const detail = useApi(`/api/csp/asset-detail?cqid=${encodeURIComponent(cqid)}`)
  const d = detail.data
  const unavailable = !!detail.error || d?.availability === 'error'

  // Opening a row moves focus here, and Close gives it back to the row. Only a
  // keyboard user is scrolled, so a mouse click does not jump the page.
  const closeRef = useRef(null)
  const openedFrom = useRef(null)
  useEffect(() => {
    const close = closeRef.current
    // StrictMode runs this twice: the second run must not record Close itself.
    if (document.activeElement !== close) openedFrom.current = document.activeElement
    close?.focus({ preventScroll: true })
    if (close?.matches(':focus-visible')) close.scrollIntoView({ block: 'nearest' })
  }, [cqid])

  // Each address opens its own page.
  const ipLinks = d?.detail?.ip_addresses
    ? String(d.detail.ip_addresses).split(/[,\s]+/).filter(Boolean).map((ip, i) => (
      <span key={ip}>{i > 0 && ', '}<ItemLink kind="address" value={ip} /></span>
    ))
    : null
  const fields = [
    ['OS', d?.detail?.os],
    ['IP addresses', ipLinks],
    ['MAC addresses', d?.detail?.mac_addresses],
    ['Model', d?.detail?.model],
    ['Location', d?.detail?.location],
  ]

  return (
    <Card
      span={6}
      panelId={panelId}
      // The heading is whichever device is open, so it is a fine heading and a
      // useless NAME: the popup's row would change every time a different row
      // was clicked, and would fall back to the raw "assets-detail" for a
      // device carrying neither a name nor a cqid.
      panelName="Asset Detail"
      title={row.name || row.cqid}
      note="asset detail"
      right={
        <button ref={closeRef} type="button" onClick={() => { openedFrom.current?.focus?.(); onClose() }} className="px-2.5 py-1.5 rounded-control border border-border bg-field text-field-txt text-copy">
          Close
        </button>
      }
    >
      {detail.loading && !d ? (
        <Skeleton h={110} />
      ) : unavailable ? (
        <FeedUnavailable reason={d?.reason || detail.error?.message} label="Couldn't load Asset detail" onRetry={() => detail.refetch()} />
      ) : d?.availability === 'empty' ? (
        // Distinct from the failure above on purpose: the lookup ran and the
        // asset was not there. An asset can be decommissioned between the page
        // load and the click, and telling someone the feed broke when the
        // machine was simply deleted sends them debugging the wrong thing.
        <Empty>this asset no longer exists — it was removed since the list loaded</Empty>
      ) : (
        <dl className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-2">
          {fields.map(([label, value]) => (
            <div key={label}>
              <dt className="text-note text-muted">{label}</dt>
              {/* "not recorded", not a blank: these fields are sparse upstream
                  and the difference between "we know it has none" and "nobody
                  wrote one down" is worth the four extra words. */}
              <dd className="text-copy break-words">{value || <span className="text-dim">not recorded</span>}</dd>
            </div>
          ))}
        </dl>
      )}
      <IPHistory key={cqid} cqid={cqid} />
    </Card>
  )
}
