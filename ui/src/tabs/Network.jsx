import InlineChange from '../components/InlineChange.jsx'
import { useReadOnly } from '../lib/writeTarget.js'
import { subnetBands } from '../lib/inventoryCharts.js'
import TextInput from '../components/ax/TextInput.jsx'
import Button from '../components/ax/Button.jsx'
import '../components/ax/choices.css'
import Chart, { ChartLoading } from '../components/Chart.jsx'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import ItemLink from '../components/ItemLink.jsx'
import { itemCell } from '../components/itemCell.jsx'
import { SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { dataVia } from '../lib/via.js'
import { Card, CardGrid, Empty, FeedUnavailable, FIELD_CLS, hiddenPanelGroup, Skeleton, utilStatus } from '../components/ui.jsx'
import { DataTable } from '../components/DataTable.jsx'
import { Fold, KeepPlace } from '../components/PageFolds.jsx'
import { onScreen } from '../lib/onScreen.js'
import { withSize } from '../lib/sizes.js'
import { SERVICE_GROUPS, useOwnedServices } from '../lib/services.js'
import { useHashParams, setHashParams } from '../lib/hash.js'
import { alarmTone, DASH, num } from '../lib/measured.js'
import { FULLEST, headlineLine, listParams, listStart, networkRows, readLine, sharedRanges, sortsFor, spacesFromOverlaps, tinyFullLine } from '../lib/networkRows.js'
import { UTIL_CRIT, UTIL_WARN, utilBand } from '../lib/utilBands.js'
import { PROBLEM_SEV } from '../lib/severity.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { jumpToPanel } from '../lib/jumpToPanel.js'
import { useGroups } from '../lib/groups.js'
import { useSavedChartPanels } from '../components/useSavedChartPanels.jsx'
import Tip from '../components/Tip.jsx'
import { DHCP_REQUEST_ROWS, DHCP_REQUEST_WINDOWS, dhcpTotal, HA_NOTE } from '../lib/dhcpRequests.js'
// The look the owner picked for dashboards (Overview's tokens and tiles), plus
// this page's own few rules.
import './Overview.css'
import './Network.css'
import { formatTime, formatWhen } from '../lib/dates.js'
import { setView, useView } from '../lib/view.js'
import EvidenceList from '../components/EvidenceList.jsx'
import { Actions, AddressesLeft, DetailList } from '../components/ItemPage.jsx'
import { HeadlineStrip, PageTitle } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import CloudPlan from './CloudPlan.jsx'
import { useCloudPlan } from '../lib/cloudPlanReads.js'
import { COULD_NOT_READ, failReason } from '../lib/plainWords.js'
import { leaseNoMatch, leasesHeadline, leasesShown, readNote } from '../lib/cappedLists.js'
import Select from '../components/ax/Select.jsx'

// A single frozen empty array, shared by every `?? NO_ROWS` fallback below.
// `?? []` builds a NEW array on every render, so any useMemo depending on that
// value recomputed every render and memoized nothing — oxlint reports it as
// "depends on `rows`, which changes every render". One stable reference makes
// the dependency honest instead of suppressing the warning. When data IS
// present the reference is the fetch hook's own array, which is already stable
// between renders, so the memo now works in both states.
const NO_ROWS = Object.freeze([])


// IP address octet-order comparator (ascending); DataTable applies direction.
function ipCompare(a, b) {
  const av = (a.address || '').split('.').map(Number)
  const bv = (b.address || '').split('.').map(Number)
  for (let i = 0; i < 4; i++) {
    if ((av[i] || 0) !== (bv[i] || 0)) return (av[i] || 0) - (bv[i] || 0)
  }
  return 0
}

// "Show unused networks" pages through every unused network in the tenant,
// UNUSED_PAGE at a time, from GET /api/ipam/subnets/unused (server order:
// address). The server cannot search inside an address or name (CSP answers
// 500 to address~"..."), so there is no sorting, and the find box and the note
// say they cover one page.
const UNUSED_PAGE = 50

// The line under the table heading while "Show unused networks" is on.
function unusedNote(page, total) {
  const all = total == null ? '' : ` ${total.toLocaleString()} unused across all networks.`
  return `Only the first and last address in use. Page ${page + 1}, ${UNUSED_PAGE} a page, in address order.${all} Find looks at this page only. /31, /32 and IPv6 networks were not checked.`
}

// ---------- main ----------


// Switching between Novice and Advanced adds and takes away what is above the
// list, and a failed read takes the list away until the next good one. This
// keeps what is being looked at where it is on the screen, which not every
// browser does by itself. At the top of the page, the top stays in view.
// After a view switch: the open row, or the first one on screen.
function rowInView() {
  const on = [...document.querySelectorAll('.net-list [data-ev-row]')].filter(onScreen)
  return on.find((r) => r.hasAttribute('aria-current')) ?? on[0]
}
// When the list goes or comes back: what has the focus, or when the list starts
// above the screen, the first panel after it.
function besideList() {
  const list = document.querySelector('.net-list')
  const focused = document.activeElement
  if (focused && focused !== document.body && !list?.contains(focused) && onScreen(focused)) return focused
  return list && list.getBoundingClientRect().top < 0 ? [...document.querySelectorAll('[data-panel-id]')].find((el) => !list.contains(el) && onScreen(el)) : null
}
// `when` is the view and whether the list is there, as one word each.
const lookedAt = (was, now) => (was.split(' ')[0] !== now.split(' ')[0] ? rowInView() : besideList())

export default function Network() {
  // Charts added from Build a chart; they join the grid as ordinary panels.
  const savedCharts = useSavedChartPanels('network')
  const data = useApi('/api/data', { poll: 30000 })
  const ipam = useApi('/api/csp/ipam-util', { poll: 30000 })
  const dhcp = useApi('/api/csp/dhcp-leases', { poll: 30000 })
  // Totals over a day and a month, so once a minute is plenty.
  const dhcpRequests = useApi('/api/csp/dhcp-requests', { poll: 60000 })
  // Read once per page load, no poll: it reads every address block and every
  // top-level subnet (about 7 s on an 11,000-subnet tenant), hence the slow budget.
  const overlaps = useApi('/api/ipam/overlaps', { coldMs: SLOW_COLD_TIMEOUT_MS })
  const asked = useHashParams()
  // Which page of the unused networks, counted from 0. The address starts it and
  // each new address sets it; turning the page is written back to the address.
  const unusedPaging = useState(() => pageAsked(asked))
  const [unusedPage, setUnusedPage] = unusedPaging
  const [pagedFor, setPagedFor] = useState(asked)
  if (pagedFor !== asked) { setPagedFor(asked); setUnusedPage(pageAsked(asked)) }
  const hp = useMemo(() => ({ ...asked, page: asked.unused === '1' && unusedPage > 0 ? String(unusedPage + 1) : undefined }), [asked, unusedPage])
  const advanced = useView() === 'advanced'
  const plan = useCloudPlan(hp.plan || '')
  // Kept here, so switching between Novice and Advanced keeps them.
  const leaseFind = useState(hp.lease || '')
  const leaseState = useState('')
  const openOverlap = useState(null)
  const cloudFilter = useState({})
  // One shared read of /api/service-inventory per page load — see Security.jsx.
  const owned = useOwnedServices()

  const subnets = data.data?.subnets ?? []
  const totals = data.data?._totals
  const meta = data.data?._meta ?? {}

  // The whole /api/data request failed — a 500, or the cold-request abort
  // (measured 17-26s cold against a 12s warm budget). There is then no payload
  // at all: no `_meta`, so every per-slice status is undefined, and every
  // slice reads as [] — which the panels below would render as "you have
  // none" over a dead backend. This is the same rule lib/data.js gives the
  // useData() tabs (see its header: "Requested but missing => 'error'"); this
  // tab reads /api/data raw and so has to apply it itself. The status
  // vocabulary stays exactly ok / empty / error.
  //
  // Not while loading: a request still in flight is a Skeleton, not a failure.
  const feedDown = !data.loading && data.data == null
  const subnetsStatus = feedDown ? 'error' : meta.subnets

  const leasesRef = useRef(null)
  // Needs a look's "See full subnets" lands on the table, not two charts above it.
  const subnetsRef = useRef(null)
  // Once for each address, when the list above has its rows: before that, they
  // would push the panel away again.
  const places = [hp.focus, hp.lease, hp.overlaps, hp.plan].join('|')
  const wentTo = useRef(null)
  useEffect(() => {
    if (data.loading || wentTo.current === places) return
    wentTo.current = places
    const panel = (id) => document.querySelector(`[data-panel-id="${id}"]`)
    // An address that only names a lease, a space or a plan goes to its panel
    // when that is off the screen; picking a plan in the panel moves nothing.
    const named = panel(hp.lease ? 'network-dhcp-leases' : hp.overlaps ? 'network-overlaps' : hp.plan ? 'network-cloud-plan' : '')
    const box = named?.getBoundingClientRect()
    const el = hp.focus === 'leases' ? leasesRef.current : hp.focus === 'subnets' ? subnetsRef.current
      : hp.focus === 'overlaps' ? panel('network-overlaps') : box && (box.top >= window.innerHeight || box.bottom <= 0) ? named : null
    el?.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [data.loading, places, hp.focus, hp.lease, hp.overlaps, hp.plan])

  const items = headlines(subnets, totals, subnetsStatus, dhcp)
  const list = (
    <ExhaustionTable key="network-exhaustion" panelId="network-exhaustion" via={dataVia(data.via, 'subnets')} subnets={subnets} totals={totals} hp={hp} subnetsStatus={subnetsStatus} loading={data.loading} readFailed={!!data.error} readAtRef={data.readAtRef} overlaps={overlaps.error ? null : overlaps.data} items={advanced ? null : items} advanced={advanced} unusedPaging={unusedPaging} innerRef={subnetsRef} />
  )
  // Every other panel, in the order each view shows them. The same elements in
  // both: on the page in Advanced, behind their names in Novice.
  const bands = <UtilBands key="network-utilization-distribution" panelId="network-utilization-distribution" via={dataVia(data.via, 'subnets')} subnets={subnets} totals={totals} subnetsStatus={subnetsStatus} loading={data.loading} />
  const spaces = <IpamSpaces key="network-ipam-spaces" panelId="network-ipam-spaces" ipam={ipam} />
  const overlapping = <Overlaps key="network-overlaps" panelId="network-overlaps" overlaps={overlaps} only={hp.overlaps} hp={hp} opened={openOverlap} />
  const cloud = <CloudPlan key="network-cloud-plan" panelId="network-cloud-plan" hp={hp} spaces={plan.spaces} report={plan.report} onRefresh={plan.refresh} filtering={cloudFilter} />
  const leases = <DhcpLeases key="network-dhcp-leases" panelId="network-dhcp-leases" dhcp={dhcp} find={leaseFind} only={leaseState} innerRef={leasesRef} />
  const requests = <DhcpRequests key="network-dhcp-requests" panelId="network-dhcp-requests" requests={dhcpRequests} />

  return (
    <KeepPlace when={`${advanced} ${subnets.length > 0}`} find={lookedAt}>
    <div className="w-full px-6 py-5">
      <PageTitle className="mb-4" end={<UpdatedPill api={data} />}>Networks</PageTitle>
      {/* The shared strip, as on Infra and Assets (GUI audit B9). In Novice the
          same four numbers are the line under the list's name. */}
      {advanced && <HeadlineStrip label="Headline numbers" items={items} />}
      {/* One grid in both views, so the list is the same list after a switch: the
          same row open, the same place, and nothing read again. */}
      {/* Every direct child of a grid with a layoutKey carries its own panelId,
          because CardGrid reads the saved order off `props.panelId` of its own
          children while it reads the live order off the DOM. A wrapper whose id
          only exists on the <Card> inside it is invisible to the first and
          visible to the second, which is exactly the mismatch the guard in
          components/ui.jsx logs. Each wrapper below forwards the id to its
          Card, which is what registers the saved span. */}
      <CardGrid layoutKey="network" plain={!advanced}>
        {list}
        {advanced && bands}
        {advanced && spaces}
        {advanced && overlapping}
        {advanced && cloud}
        {/* Leases are issued by a deployed DHCP service. The panels above read
            address-space config, which exists with no DHCP service at all, so
            none of them is mapped.

            hiddenPanelGroup is a function, not a component, so each panel in
            the run stays a direct child of the grid and keeps its own panelId —
            see its comment in components/ui.jsx for why that matters to a saved
            layout. */}
        {advanced && hiddenPanelGroup({ ...SERVICE_GROUPS.dhcp, state: owned, children: [leases, requests] })}
        {advanced && savedCharts}
      </CardGrid>
      {!advanced && (
        <div className="net-folds">
          {/* A name per panel. The panel is drawn, and its own reads start, when its name is opened. */}
          {hiddenPanelGroup({
            ...SERVICE_GROUPS.dhcp,
            state: owned,
            children: [
              <Fold key="leases" name="DHCP Leases" asked={hp.lease || (hp.focus === 'leases' && 'leases')}>{leases}</Fold>,
              <Fold key="requests" name="DHCP Requests" failed={requestsFailed(dhcpRequests)}>{requests}</Fold>,
            ],
          })}
          <Fold name="Utilization Distribution">{bands}</Fold>
          <Fold name="IP spaces, most used">{spaces}</Fold>
          <Fold name="Overlapping ranges" failed={overlapsFailed(overlaps)} asked={hp.overlaps || (hp.focus === 'overlaps' && 'overlaps')}>{overlapping}</Fold>
          <Fold name="Cloud: planned vs built" asked={hp.plan}>{cloud}</Fold>
          {savedCharts.map((c) => <Fold key={c.key} name={c.props.chart.title}>{c}</Fold>)}
          <p className="net-more">
            To see every panel at once, move, resize or hide one, or sort the list,{' '}
            <button type="button" className="text-link underline underline-offset-2" onClick={() => setView('advanced')}>show every panel</button>.
          </p>
        </div>
      )}
    </div>
    </KeepPlace>
  )
}

// ---------- headline numbers ----------

// The counts across the top, each a jump to its panel. The two band counts are
// Utilization Distribution's own bars (the amber and the red band of
// lib/utilBands.js), counted from the same rows, so the number and the bar it
// jumps to always agree.
//
// Those rows are meant to hold every subnet at 70% or more, but the server's
// at-risk pager is capped (dashboard.go atRiskPageCap/RowCap/TimeCap) and sets
// _totals.degraded when a cap trips. The bands are only called estate-wide
// when the loaded >= 70 rows reach _totals.subnetsWarn and nothing was capped;
// otherwise the labels say they count the loaded rows. A feed that is down or
// loading is a dash, never zero.
function headlines(subnets, totals, subnetsStatus, dhcp) {
  const t = totals ?? {}
  const subOk = subnetsStatus === 'ok' || subnetsStatus === 'empty'
  const util = subOk ? subnets.map((s) => num(s.util)).filter((u) => u !== null) : []
  const band = (test) => (subOk ? util.filter(test).length : null)
  const complete = subOk && t.degraded !== true && Number.isFinite(t.subnetsWarn) &&
    util.filter((u) => utilBand(u) !== 'ok').length >= t.subnetsWarn
  const scope = subOk && !complete ? ' (of loaded)' : ''
  const leases = dhcp.data?.count
  const leasesOk = !dhcp.loading && (!dhcp.error || !!dhcp.data) && dhcp.data?.status !== 'error' && Number.isFinite(leases)
  const fmt = (v) => (v == null ? null : v.toLocaleString())
  const over = band((u) => utilBand(u) === 'crit')
  const mid = band((u) => utilBand(u) === 'warn')
  const loadedWord = scope ? ' Counted over the networks loaded, not all of them.' : ''
  return [
    { panelId: 'network-utilization-distribution', label: 'Networks', value: fmt(subOk && Number.isFinite(t.subnets) ? t.subnets : null),
      tip: 'Every network, all sizes.' },
    { panelId: 'network-utilization-distribution', label: `≥${UTIL_CRIT}%${scope}`, value: fmt(over), tone: alarmTone(over, PROBLEM_SEV.subnetsFull),
      tip: `Networks ${UTIL_CRIT}% full or more, tiny networks of 8 addresses or fewer included.${loadedWord}` },
    { panelId: 'network-utilization-distribution', label: `${UTIL_WARN}–${UTIL_CRIT - 1}%${scope}`, value: fmt(mid), tone: alarmTone(mid, 'warn'),
      tip: `Networks ${UTIL_WARN}% to ${UTIL_CRIT - 1}% full, tiny networks of 8 addresses or fewer included.${loadedWord}` },
    { panelId: 'network-dhcp-leases', label: 'Leases', ...leasesHeadline(dhcp.data, leasesOk ? leases : null) },
  ]
}

// ---------- utilization distribution ----------

// Healthy stays quiet across the chart and both sets of bars.
const barColor = (status) => status.label === 'Healthy' ? 'var(--color-status-success-quiet)' : status.color

function UtilBands({ panelId, subnets, totals, subnetsStatus, loading }) {
  const { counts, measured, unmeasured } = subnetBands(subnets)
  const hasData = measured > 0
  const estateTotal = Number.isFinite(totals?.subnets) ? totals.subnets : null
  const unmeasuredLabel = unmeasured > 0 ? ` · ${unmeasured.toLocaleString()} util unknown` : ''
  // "0 loaded" over a dead feed reads as an empty estate; the count is
  // unknown, so it prints as an em-dash.
  const scopeLabel = subnetsStatus === 'error'
    ? ''
    : estateTotal !== null
      ? `${subnets.length.toLocaleString()} loaded of ${estateTotal.toLocaleString()} total${unmeasuredLabel}`
      : `${subnets.length.toLocaleString()} loaded (total unavailable)${unmeasuredLabel}`

  return (
    <Card panelId={panelId} span={4} title="Utilization Distribution" right={<span className="text-note text-muted">{scopeLabel}</span>}>
      {!hasData ? (
        loading && subnets.length === 0 ? (
          <ChartLoading type="splitBar" />
        ) : subnetsStatus === 'error' ? (
          <FeedUnavailable label="Couldn't load Utilization Distribution" reason={COULD_NOT_READ} />
        ) : subnets.length > 0 ? (
          <Empty>Infoblox has not reported how full these networks are.</Empty>
        ) : (
          <Empty>No networks found</Empty>
        )
      ) : (
        <Chart type="splitBar" label="Utilization Distribution" data={counts} unit="networks" />
      )}
    </Card>
  )
}

// ---------- IPAM spaces ----------

const IPAM_SPACES_CAP = 12

function IpamSpaces({ panelId, ipam }) {
  // A space whose feed reports no total has no capacity to be "top used" against,
  // so it is not ranked. Those are dropped by the filter; everything that
  // survives it is what the cap below is measured against, so the label states a
  // denominator that was actually counted rather than the raw feed length.
  const eligible = (ipam.data?.rows ?? NO_ROWS)
    .filter((r) => (Number(r.total) || 0) > 0)
    .map((r) => ({ ...r, used: Number(r.used) || 0, total: Number(r.total) || 0, pct: ((Number(r.used) || 0) / (Number(r.total) || 1)) * 100 }))
    .sort((a, b) => b.used - a.used)
  const rows = eligible.slice(0, IPAM_SPACES_CAP)
  // Bars measure addresses used against the busiest row, the same figure the
  // number beside each bar and the sort use. They used to show % full, so the
  // busiest spaces in large pools drew almost no bar.
  const maxUsed = Math.max(1, ...rows.map((r) => r.used))
  // The cap was silent until 2026-08-19: against the live tenant this ranked 31
  // spaces and drew 12, and the panel said only "addresses used" — so 19 spaces
  // were missing with nothing on screen admitting it. Same wording as Overview's
  // "top 12 of N subnets", which is this repo's standard for a capped ranking.
  //
  // AND THE LIST ITSELF CAN BE A SLICE. The server makes one read of at most
  // 500 spaces (go/internal/dashboard/csp.go, CSPIpamUtil) and says `atLimit`
  // when that read came back full. On a tenant with more spaces than that, the
  // busiest ones may not be among them: seen live on 2026-10-04, this panel's
  // "top" space showed 24 addresses while single subnets below it used 512.
  // "top 12 of 496" would then claim a ranking over everything, so the label
  // names what was actually read and a line under the bars says why.
  const atLimit = ipam.data?.atLimit === true && Number.isFinite(ipam.data?.limit)
  const capLabel = atLimit
    ? `top ${rows.length} of the first ${ipam.data.limit.toLocaleString()} read`
    : eligible.length > rows.length ? `top ${rows.length} of ${eligible.length.toLocaleString()}` : null
  // CSPIpamUtil returns status:"error" at HTTP 200 on an upstream failure —
  // the fetch itself never errors, so `ipam.error` alone never catches this.
  const status = ipam.data?.status

  return (
    <Card panelId={panelId} span={2} title="IP spaces, most used" right={<span className="text-note text-muted">addresses used{capLabel ? ` · ${capLabel}` : ''}{ipam.error && ipam.data && !ipam.loading && status !== 'error' ? ' · last check failed, showing data from before' : ''}</span>}>
      {ipam.loading ? (
        <Skeleton h={220} />
      ) : (ipam.error && !ipam.data) || status === 'error' ? (
        <FeedUnavailable label="Couldn't load IP spaces" reason={failReason(ipam)} />
      ) : rows.length === 0 ? (
        <Empty>{ipam.data?.rows?.length > 0 ? 'No IP spaces report how full they are' : 'No IP spaces found'}</Empty>
      ) : (
        <div className="flex flex-col gap-2 mt-1">
          {rows.map((r, i) => {
            const status = utilStatus(r.pct)
            return (
              <div key={`${r.id ?? r.label ?? ''}|${i}`} className="flex items-center gap-2 text-note">
                <span className="w-[110px] truncate text-muted" title={r.label}>{r.label ? (
                  // inline-flex so a touch screen's 44px link height (index.css,
                  // pointer: coarse) applies; an inline link ignores min-height.
                  <ItemLink kind="space" value={r.label} id={String(r.id || '').startsWith('ipam/ip_space/') ? r.id : undefined} className="inline-flex items-center max-w-full">
                    <span className="truncate">{r.label}</span>
                  </ItemLink>
                ) : r.id || '—'}</span>
                <div className="h-[6px] rounded-full bg-fill-quiet overflow-hidden flex-1">
                  <div className="h-full" style={{ width: `${(r.used / maxUsed) * 100}%`, background: barColor(status) }} />
                </div>
                <span className="w-12 text-right text-muted">{r.used.toLocaleString()}</span>
                {/* The bar's colour is how full the space is; its length is
                    addresses used. Saying the percent in words means a short
                    red bar on a small, nearly full space explains itself. */}
                <span className="w-[64px] text-right text-muted whitespace-nowrap">{`${Math.round(r.pct)}% full`}</span>
              </div>
            )
          })}
          {atLimit && (
            <p data-ipam-partial="" className="mt-1 text-note text-dim">
              Only the first {ipam.data.limit.toLocaleString()} spaces were read, which is the most the server reads at
              once. A busier space may be missing from this list.
            </p>
          )}
        </div>
      )}
    </Card>
  )
}

// ---------- overlapping ranges ----------

// One row per address range used by 2 or more IP spaces, the most spaces
// first. A row is ranges that TOUCH, not one range shared everywhere, so an
// opened row lists every space with its own ranges in it. The server
// (go/internal/dashboard/overlaps.go) answers status:"error" with a plain
// sentence when it could not read every block and subnet, and then sends no
// rows at all: a partial list could hide an overlap.
// An IP space in the Infoblox Portal's IPAM page. Shape checked in a
// signed-in browser on 2026-11-16: the space's uuid, the part of its id after
// "ipam/ip_space/". base is the server's own Infoblox address (it sends
// `portal`), so another region opens its own Portal.
function spacePortalUrl(base, id) {
  const host = typeof base === 'string' && /^https:\/\/[^/?#]+$/.test(base) ? base : 'https://csp.infoblox.com'
  const uuid = String(id).split('/').pop()
  return `${host}/#/perspective/ipam/address_space/ipam/ip_space/${encodeURIComponent(uuid)}`
}

// A range in Create or edit an item, with its block or subnet picked.
const editorUrl = (r) =>
  `#automate?job=edit&type=${r.kind}&id=${encodeURIComponent(r.id)}&q=${encodeURIComponent(r.prefix.split('/')[0])}`
const KIND_WORD = { address_block: 'address block', subnet: 'network' }

// Does this space (by id or name) use a range in the group?
const usesSpace = (g, want) => {
  const w = String(want).toLowerCase()
  return g.members.some((m) => m.id === want || String(m.name || '').toLowerCase() === w)
}

const NOT_READ = "Couldn't read it"
const overlapsFailed = (o) => ((!!o.error && !o.data) || (!o.loading && o.data?.status !== 'ok') ? NOT_READ : null)

function Overlaps({ panelId, overlaps, only, hp, opened }) {
  const [open, setOpen] = opened
  const listId = useId()
  const canEdit = useGroups().automation
  // The server already sends the most spaces first; sorted here too so the
  // order on screen never depends on that.
  const all = useMemo(() => [...(overlaps.data?.groups ?? NO_ROWS)].sort((a, b) => b.spaces - a.spaces), [overlaps.data])
  // #network?overlaps=<space>, from an IP space's Show overlaps: only the
  // ranges that space shares with another.
  const groups = useMemo(() => (only ? all.filter((g) => usesSpace(g, only)) : all), [all, only])
  const onlyName = only ? (all.flatMap((g) => g.members).find((m) => m.id === only)?.name || only) : ''
  const failed = !!overlapsFailed(overlaps)
  const maxSpaces = Math.max(1, ...groups.map((g) => g.spaces))

  return (
    <Card panelId={panelId} span={2} title="Overlapping ranges" right={<span className="text-note text-muted">IP spaces using each range{overlaps.error && overlaps.data && !overlaps.loading && !failed ? ' · last check failed, showing data from before' : ''}</span>}>
      {overlaps.loading ? (
        <Skeleton h={220} />
      ) : failed ? (
        // A request that failed outright has no list at all, so it gives the
        // request's own error; the "could be wrong" line is for a partial read (B6).
        <FeedUnavailable label="Couldn't load Overlapping ranges" reason={overlaps.error ? overlaps.error.message : overlaps.data?.error || "Couldn't read every network, so the list could be wrong."} />
      ) : (
        <>
        {only && (
          <p data-overlaps-only="" className="flex flex-wrap items-center gap-x-3 text-note text-muted mb-1">
            <span>Only ranges {onlyName} shares with another IP space.</span>
            <button type="button" className="text-link underline" onClick={() => setHashParams('network', { ...hp, overlaps: undefined, focus: undefined })}>
              Show all
            </button>
          </p>
        )}
        {groups.length === 0 ? (
        <Empty>{only ? `${onlyName} shares no address range with another IP space.` : 'No address range is used in more than one IP space.'}</Empty>
      ) : (
        <ul className="flex flex-col gap-1 mt-1 max-h-[420px] overflow-auto">
          {groups.map((g, i) => {
            const isOpen = open === g.range
            return (
              <li key={g.range}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={isOpen ? `${listId}-${i}` : undefined}
                  onClick={() => setOpen(isOpen ? null : g.range)}
                  className="w-full flex items-center gap-2 text-note text-left py-0.5 px-1 rounded-control cursor-pointer hover:bg-pick-bg"
                >
                  <span aria-hidden="true" className="w-3 text-muted">{isOpen ? '−' : '+'}</span>
                  <span className="w-[120px] truncate text-muted font-mono" title={g.range}>{g.range}</span>
                  <span className="h-[6px] rounded-full bg-fill-quiet overflow-hidden flex-1">
                    <span className="block h-full" style={{ width: `${(g.spaces / maxSpaces) * 100}%`, background: 'var(--color-series)' }} />
                  </span>
                  <span className="w-[72px] text-right text-muted tabular-nums">{g.spaces.toLocaleString()} spaces</span>
                </button>
                {isOpen && (
                  <ul id={`${listId}-${i}`} data-overlap-spaces="" className="ml-2 mt-1 mb-2 pl-2 border-l border-line flex flex-col gap-0.5 text-note">
                    {g.members.map((m) => (
                      <li key={m.id} className="flex flex-wrap gap-x-2">
                        <a
                          href={spacePortalUrl(overlaps.data?.portal, m.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${m.name} in Infoblox (opens in a new tab)`}
                          className="text-link underline"
                        >
                          {m.name}<span className="text-muted"> in Infoblox</span>
                        </a>
                        <span className="font-mono">
                          {m.ranges.map((r, j) => (
                            <span key={r.id || r.prefix}>
                              {j > 0 && <span className="text-muted">, </span>}
                              {r.kind === 'address_block' ? (
                                // An address block has its own menu (right-click or Shift+F10).
                                <ItemLink kind="block" value={r.prefix} id={r.id} space={m.id} label={`${withSize(r.prefix)}, open this address block in Create or edit an item`} className="underline">{withSize(r.prefix)}</ItemLink>
                              ) : (
                                canEdit ? <a href={editorUrl(r)} aria-label={`${withSize(r.prefix)}, open this ${KIND_WORD[r.kind] || 'range'} in Create or edit an item`} className="text-link underline">{withSize(r.prefix)}</a> : withSize(r.prefix)
                              )}
                            </span>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
        )}
        </>
      )}
    </Card>
  )
}

// ---------- DHCP leases ----------

// A lease set never to end comes back ending in the year 9999; that is a
// date nobody reads as "never", so it says so.
function endsWord(ms, raw) {
  if (isNaN(ms)) return raw || '—'
  return new Date(ms).getUTCFullYear() >= 9999 ? 'never' : formatWhen(ms)
}

// Some DHCP clients send their name wrapped in quote marks ("Mac"); the marks
// are not part of the name.
const unquote = (v) => (typeof v === 'string' ? v.replace(/^"(.*)"$/, '$1') : v)

function DhcpLeases({ panelId, dhcp, find, only, innerRef }) {
  const hp = useHashParams()
  const rows = dhcp.data?.rows ?? NO_ROWS
  // CSPDHCPLeases returns status:"error" at HTTP 200 on an upstream failure —
  // the fetch itself never errors, so `dhcp.error` alone never catches this.
  const status = dhcp.data?.status
  const leasesNote = readNote(dhcp.data, 'leases')
  const [q, setQ] = find
  const [state, setState] = only

  useEffect(() => {
    if (hp.lease) setQ(hp.lease)
  }, [hp.lease, setQ])

  const states = useMemo(() => [...new Set(rows.map((r) => r.state).filter(Boolean))].sort(), [rows])

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return rows.filter((r) => {
      if (state && r.state !== state) return false
      if (!needle) return true
      return [r.address, r.hostname, r.hardware].filter(Boolean).some((v) => String(v).toLowerCase().includes(needle))
    })
  }, [rows, q, state])

  // Precompute ends timestamp + display label; default order is ends-desc.
  const tableRows = useMemo(() => {
    return filtered
      .map((r) => {
        const ms = r.ends ? new Date(r.ends).getTime() : NaN
        return {
          ...r,
          hostname: unquote(r.hostname),
          _endsMs: isNaN(ms) ? 0 : ms,
          endsLabel: endsWord(ms, r.ends),
        }
      })
      .sort((a, b) => b._endsMs - a._endsMs)
  }, [filtered])

  const columns = [
    { key: 'address', label: 'Address', mono: true, sortable: true, comparator: ipCompare, render: itemCell('address', undefined, { mono: true }) },
    { key: 'hostname', label: 'Hostname', grow: true, sortable: true, render: itemCell('address') },
    { key: 'endsLabel', label: 'Ends', mono: true, sortable: true, comparator: (a, b) => (a._endsMs || 0) - (b._endsMs || 0) },
    { key: 'hardware', label: 'Hardware', mono: true, priority: 'low', sortable: true },
    { key: 'state', label: 'State', sortable: true },
  ]

  return (
    // No wrapper div. The span must live on the GRID ITEM, and with the wrapper
    // gone the Card is that item, so the span class sits on the Card's own
    // element.
    // The wrapper had to go for two reasons: a plain div carrying the span class
    // is one of the two shapes CardGrid's layoutKey guard rejects, because the
    // panelId it can see on the DOM is not on the child it sorts; and once this
    // tile is hidden the Card renders null while the div stayed a grid item,
    // holding a blank gap open where the panel used to be. `innerRef` is Card's
    // own ref-forwarding prop, so #network?focus=leases still scrolls here.
    <Card
      innerRef={innerRef}
      panelId={panelId}
      // 4, not 6 (GUI audit, Codex B): a table sizes its own panel, so the
      // declared span shows only while it cannot, as when the read failed.
      // At 6 a failed read moved this panel onto a row of its own.
      span={4}
      title="DHCP Leases"
      right={
        <div className="flex flex-wrap items-center justify-end gap-2 max-w-full">
          {/* Last on a phone, beside the state picker, not alone left of the
              search box (B15). A failed or unfinished read has no count (B2). */}
          <span className="text-note text-muted max-md:order-last">{dhcp.loading || (dhcp.error && !dhcp.data) || status === 'error' ? '—' : `${leasesShown(dhcp.data, filtered.length, rows.length)}${dhcp.error ? ' · last check failed, showing data from before' : ''}`}</span>
          <TextInput {...MACHINE_TEXT}
            aria-label="Search address, hostname, MAC"
            placeholder="Address, name or hardware"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className={`${FIELD_CLS} w-[220px] max-w-full`}
          />
          <Select
            aria-label="Filter by state"
            value={state}
            onChange={(e) => setState(e.target.value)}
            className={FIELD_CLS}
          >
            <option value="">All states</option>
            {states.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </Select>
        </div>
      }
    >
      {dhcp.loading ? (
        <Skeleton h={200} />
      ) : (dhcp.error && !dhcp.data) || status === 'error' ? (
        <FeedUnavailable label="Couldn't load DHCP Leases" reason={failReason(dhcp)} />
      ) : rows.length === 0 ? (
        <Empty>No DHCP leases found</Empty>
      ) : tableRows.length === 0 ? (
        <Empty>{leaseNoMatch(dhcp.data)}</Empty>
      ) : (
        <div className="mt-2.5">
          <DataTable rows={tableRows} columns={columns} maxHeight={420} rowCap={150} stickyHeader emptyText="no leases match" />
          {leasesNote && (
            <p data-leases-partial="" className="mt-1 text-note text-dim">
              {leasesNote} A search covers only those, so a lease may be missing from this list.
            </p>
          )}
        </div>
      )}
    </Card>
  )
}

// ---------- dhcp requests ----------

// How many devices asked DHCP for an address, and how many requests got none,
// as totals for today and the last 30 days (lib/dhcpRequests.js). Each number
// stands alone: one that could not be read says "not checked".
const requestStates = (requests) => DHCP_REQUEST_WINDOWS.flatMap((w) => DHCP_REQUEST_ROWS.map((r) => dhcpTotal(requests, r.key, w.key).state))
const requestsFailed = (requests) => {
  const states = requests.loading && !requests.data ? [] : requestStates(requests)
  return !states.includes('error') ? null : states.every((st) => st === 'error') ? NOT_READ : "Couldn't read all of it"
}

function DhcpRequests({ panelId, requests }) {
  // Any number that failed is said once, with a way to ask again. When only
  // some failed each of those says "not checked"; when all did, no numbers
  // are shown under the error (GUI audit B2).
  const states = requestStates(requests)
  const allFailed = states.every((st) => st === 'error')
  const someFailed = states.some((st) => st === 'error')
  return (
    <Card panelId={panelId} span={2} title="DHCP Requests">
      {requests.loading && !requests.data ? (
        <Skeleton h={140} />
      ) : (
        <>
          {someFailed && (
            <p role="status" data-panel-failed="" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-copy pt-1">
              {/* FetchError's look, at body size (GUI audit R3-B2). */}
              <span className="font-semibold text-crit">{allFailed ? "Couldn't read these numbers from Infoblox." : "Couldn't read some of these numbers from Infoblox."}</span>
              <Button onClick={requests.refetch} label="Try again" />
            </p>
          )}
          {!allFailed && DHCP_REQUEST_WINDOWS.map((w) => (
            <div key={w.key} data-dhcp-window={w.key}>
              <div className="text-note text-muted pt-1">{w.label}</div>
              <dl className="flex flex-wrap gap-x-6 gap-y-2 mt-1 mb-3 tabular-nums">
                {DHCP_REQUEST_ROWS.map((r) => {
                  const t = dhcpTotal(requests, r.key, w.key)
                  return (
                    <div key={r.key} data-dhcp-request={r.key} data-state={t.state}>
                      <dt className="text-note text-muted"><Tip tip={r.tip}>{r.label}</Tip></dt>
                      <dd className={t.state === 'ok' ? 'text-figure font-medium' : 'text-copy text-muted'}>{t.text}</dd>
                    </div>
                  )
                })}
              </dl>
            </div>
          ))}
          <p className="text-note text-muted mt-2">{HA_NOTE}</p>
        </>
      )}
    </Card>
  )
}

// ---------- fullest networks ----------

const isPercent = (n) => Number.isFinite(n) && n >= 0 && n <= 100
const addressParams = () => Object.fromEntries(new URLSearchParams(window.location.hash.split('?')[1] ?? ''))
// `page=2` is the second page of unused networks; anything else is the first.
const pageAsked = (params) => (params.unused === '1' && /^[1-9]\d{0,5}$/.test(params.page ?? '') ? Number(params.page) - 1 : 0)
// Changes the address with no new step in the history, and takes the open row
// out: it is not on another page of unused networks, nor in another Infoblox
// account. What the list had marked in this step goes too, so nothing moves the
// focus back to that row.
function forgetRow(change) {
  if (!/^#network(\?|$)/.test(window.location.hash)) return
  const rest = Object.entries({ ...addressParams(), ...change, row: undefined }).filter(([, v]) => v !== undefined)
  window.history.replaceState({ ...window.history.state, evidence: undefined, evidenceRow: undefined, evidenceOpen: undefined }, '', `#network?${new URLSearchParams(rest)}`.replace(/\?$/, ''))
}
const whenRead = (at) => (at.toDateString() === new Date().toDateString() ? `Today, ${formatTime(at)}` : formatWhen(at))

// How full a network is, beside its name: Advanced only, the detail says the
// same in both views. No bar for a network nobody measured: a bar of no length
// and a bar at 0% look the same, and one of them is a lie.
function UseBar({ use }) {
  if (use.pct === null) return <span className="net-use">{DASH}</span>
  return (
    <span className="net-use">
      <b>{use.pct}%</b>
      <span className="block h-[5px] rounded-full bg-fill-quiet overflow-hidden"><span className="block h-full" style={{ width: `${use.pct}%`, background: barColor(utilStatus(use.pct)) }} /></span>
      {use.known && <span>{use.used.toLocaleString()} used</span>}
    </span>
  )
}

// The space comes with the network's own read (GET /api/item/network), which is
// sent only when somebody presses Show. The list's read does not name it.
function SpaceFact({ space, asked, api, onAsk }) {
  if (space) return <ItemLink kind="space" value={space.name || space.id} id={space.id}>{space.name || space.id}</ItemLink>
  if (!asked) return <button type="button" className="text-link underline underline-offset-2" onClick={onAsk}>Show</button>
  if (api.loading) return <span role="status">Checking…</span>
  if (api.error || api.data?.availability !== 'ok') {
    return <span role="status">Couldn&apos;t read it. <button type="button" className="text-link underline underline-offset-2" onClick={api.refetch}>Try again</button></span>
  }
  return <span>Not known</span>
}

function NetworkDetail({ row, checked, onSpace }) {
  const { raw, title, use } = row
  const [asked, setAsked] = useState(false)
  const want = !row.space && !!raw.id && asked
  const api = useApi(want ? `/api/item/network?${new URLSearchParams({ q: title, id: raw.id })}` : null)
  // Only this very network's answer counts, never another with the same address.
  const found = want ? api.data?.rows?.find((n) => n.id === raw.id && n.space) : null
  const space = row.space ?? (found ? { id: found.space, name: found.space_name } : null)
  const [spaceId, spaceName] = [found?.space, found?.space_name]
  useEffect(() => { if (spaceId) onSpace(raw.id, { id: spaceId, name: spaceName }) }, [spaceId, spaceName, raw.id, onSpace])
  return (
    <>
      <AddressesLeft name={title} use={use} />
      <DetailList rows={[
        ['Network use', use.pct === null ? null : `${use.pct}% full`],
        ...(row.name && row.name !== row.group ? [['Name', row.name]] : []),
        ...(row.group ? [['Site', <ItemLink key="site" kind="site" value={row.group}>{row.group}</ItemLink>]] : []),
        ['IP space', raw.id ? <SpaceFact key="space" space={space} asked={want} api={api} onAsk={() => setAsked(true)} /> : null],
        ...(raw.cloud ? [['Cloud', <span key="cloud" title={raw.cloud_detail || undefined}>{raw.cloud}</span>]] : []),
        ['Last checked', checked],
      ]} />
      <Actions kind="network" q={title} id={raw.id} space={space?.id}>
        <ItemLink kind="network" value={title} id={raw.id} space={space?.name || space?.id} className="text-copy underline">Open network</ItemLink>
      </Actions>
    </>
  )
}

function NextFree({ row, named, target, close, onApplying }) {
  return <InlineChange job="ip" onApplying={onApplying} target={target} url="/api/selfservice/allocate"
    input={{ subnet_id: row.raw.id, count: 1 }} title={`Reserve next free in ${named}`}
    verb="Reserve" onClose={close} check={reply => !!reply.addresses?.[0]?.address}
    preview={reply => {
      const address = reply.addresses?.[0]?.address
      if (!address) return 'No free address offered.'
      return <><strong>{address}</strong> offered. The next free address may change before you reserve it.
        {reply.warnings?.length > 0 && <p className="text-warn">Also in use in another IP space.</p>}</>
    }}
    result={reply => reply.addresses?.[0]?.address ? `Reserved ${reply.addresses[0].address}.` : 'Reservation sent. Check History for the address.'} />
}

function ExhaustionTable({ panelId, via, subnets, totals, hp, subnetsStatus, loading, readFailed, readAtRef, overlaps, items, advanced, unusedPaging, innerRef }) {
  // Only a real percentage is a filter. Anything else in the address is ignored.
  const askedUtil = hp.minUtil?.trim() ? Number(hp.minUtil) : NaN
  const minUtil = isPercent(askedUtil) ? askedUtil : null

  // /29-/32 are infra links (point-to-point/loopback), always ~100%, so they
  // are left out by default or they'd bury real exhaustion (old app: 67db14e).
  // links=1 puts them back, so a "subnets ≥90%" count that includes them
  // (Overview, Daily, the tile above) opens a list of the same length.
  const links = hp.links === '1'
  // "Show unused networks" (unused=1) pages through every network in the
  // tenant with nothing in use but its network and broadcast address (see
  // UNUSED_PAGE). It covers every size the rule can judge (/30 and up), so the
  // tiny-networks switch and the util filter do not apply to it. The count in
  // its label is the tenant-wide one (_totals.subnetsUnused).
  const unused = hp.unused === '1'
  const [unusedPage, setUnusedPage] = unusedPaging
  const turnPage = (to) => { forgetRow({ page: to > 0 ? String(to + 1) : undefined }); setUnusedPage(to) }
  // Another Infoblox account starts with nothing of the last one: not its row,
  // its search or its site, and on the first page.
  useEffect(() => {
    const changed = () => { forgetRow({ subnet: undefined, site: undefined, page: undefined }); setUnusedPage(0) }
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [setUnusedPage])
  useEffect(() => { if (!unused) setUnusedPage(0) }, [unused, setUnusedPage])
  const unusedApi = useApi(unused ? `/api/ipam/subnets/unused?offset=${unusedPage * UNUSED_PAGE}&limit=${UNUSED_PAGE}` : null)
  const unusedTotal = Number.isFinite(totals?.subnetsUnused) ? totals.subnetsUnused : null
  const base = useMemo(() => (unused ? unusedApi.data?.subnets ?? NO_ROWS : links ? subnets : subnets.filter((s) => (Number(s.cidr) || 0) <= 28)),
    [subnets, links, unused, unusedApi.data])

  // An unknown utilisation cannot satisfy "util >= N", so it is excluded
  // explicitly. Counted as 0 it would pass a minUtil of 0 as if measured at
  // zero, and fail every other threshold for the wrong reason.
  const filtered = useMemo(() => (unused || minUtil === null ? base : base.filter((s) => { const u = num(s.util); return u !== null && u >= minUtil })), [base, minUtil, unused])

  // Spaces the page already knows: from the overlaps read, and from each
  // network somebody asked about since.
  const [learned, setLearned] = useState(NO_ROWS)
  const onSpace = useCallback((id, space) => setLearned((l) => (l.some(([k]) => k === id) ? l : [...l, [id, space]])), [])
  const spaces = useMemo(() => new Map([...spacesFromOverlaps(overlaps?.groups), ...learned]), [overlaps, learned])
  const shared = useMemo(() => sharedRanges(overlaps?.groups), [overlaps])
  // A filtered view (especially the paged unused list) cannot prove that
  // another space does not hold the same CIDR.
  const complete = !unused && subnetsStatus === 'ok' && !totals?.degraded &&
    Number.isFinite(totals?.subnets) && subnets.length >= totals.subnets
  // Even a successful overlap read only lists outermost ranges. It cannot
  // rule out a duplicate subnet inside an address block on another page.
  // Every matching row goes to the list, which shows 25 and says how many there
  // are: a cut made here is one nothing on screen could admit to.
  const target = useReadOnly()
  const [applying, setApplying] = useState(false)
  const [reserve, setReserve] = useState(null)
  const rows = useMemo(() => networkRows(filtered, { all: unused ? filtered : subnets, spaces, shared })
    .map((r) => {
      const space = r.space?.name?.trim()
      // Only a range seen in more than one space blocks Reserve. The request
      // names the network by its own id, so an unknown space alone cannot send
      // it to the wrong network; the panel title says the space is not known.
      const reason = space || !r.sharedRange ? ''
        : 'This network is in more than one IP space. Check the IP space before reserving'
      // A refresh can change the evidence. Block a new request without
      // unmounting an in-flight reservation or losing its result.
      const guarded = reason ? { ...target, blocked: true, off: reason } : target
      return {
        ...r, extra: advanced ? <UseBar use={r.use} /> : null,
        action: r.raw.id && !target.partOff && <div className="px-3 pb-2">
          {reserve === r.id
            ? <NextFree onApplying={setApplying} key={target.id} row={r} named={space ? `${r.title} (${space})` : complete ? r.title : `${r.title} (IP space not known)`} target={guarded} close={() => setReserve(null)} />
            : <><button type="button" className="text-link text-note cursor-pointer disabled:opacity-50" disabled={applying || guarded.blocked || readFailed}
                title={guarded.off} onClick={() => setReserve(r.id)}>Reserve next free</button>
              {reason && <span> {reason}.</span>}</>}
        </div>,
      }
    }), [filtered, unused, subnets, spaces, shared, complete, advanced, target, reserve, readFailed, applying])

  // Arriving on a "N% full or more" address: the list in view once it has
  // loaded. Once per address, so a 30s poll never moves the page.
  const landing = minUtil !== null && !unused ? `${minUtil}|${links}` : null
  const jumpedFor = useRef(null)
  useEffect(() => {
    if (!landing) { jumpedFor.current = null; return }
    if (loading || jumpedFor.current === landing) return
    jumpedFor.current = landing
    jumpToPanel(panelId)
  }, [landing, loading, panelId])
  const landingWhat = `networks ${minUtil}% full or more${links ? '' : ', not counting tiny networks'}`
  const listFailed = !!readFailed || subnetsStatus === 'error'
  // The rows hold every subnet at 70% or more only when the server's capped
  // pager finished and they reach its count (the same test as the headlines).
  const atRisk = subnets.filter((s) => { const u = num(s.util); return u !== null && u >= UTIL_WARN }).length
  const listComplete = totals?.degraded !== true && (minUtil !== null && minUtil >= UTIL_WARN
    ? Number.isFinite(totals?.subnetsWarn) && atRisk >= totals.subnetsWarn
    : Number.isFinite(totals?.subnets) && subnets.length >= totals.subnets)
  const landingLine = loading && !subnets.length ? `Checking ${landingWhat}…`
    : rows.length === 0 && listFailed ? `Could not load networks, so the ${landingWhat} are not known.`
    : rows.length === 0 ? (listComplete ? `No ${landingWhat}.`
      : `None found in the networks loaded. Not every network could be read, so some may be ${minUtil}% full or more.`)
    : `${rows.length.toLocaleString()} ${rows.length === 1 ? landingWhat.replace('networks', 'network is') : landingWhat.replace('networks', 'networks are')}.${listFailed ? ' The latest read failed, so this list may be out of date.' : ''}${listComplete ? '' : ' Not every network could be read, so there may be more.'}`

  // Where the list starts is in the address (find, site, sort and the row that
  // is open), so a reload, Back or a shared link opens the same place. The hash
  // params change only when somebody goes somewhere; what is typed here is
  // written straight to the address bar and does not come back through them.
  const place = JSON.stringify([unused, unusedPage, minUtil, hp.subnet, hp.site, hp.sort, hp.row])
  const listed = rows.length > 0
  // Read again on a view switch: Novice then knows of a sort made in Advanced.
  // And when the list comes back after a failed read: the address has what was
  // typed and picked since.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const start = useMemo(() => listStart(addressParams()), [place, advanced, listed])
  // Only an arrival brings the open row back on screen: the first list of this
  // visit, or an address that names another row. A list that comes back after a
  // failed read moves neither the page nor the focus.
  const arrivedAt = useRef(null)
  const arriving = arrivedAt.current !== (hp.row ?? '')
  useEffect(() => { if (listed) arrivedAt.current = hp.row ?? '' }, [listed, hp.row])
  const address = useCallback((state) => `#network?${new URLSearchParams(listParams(hp, state))}`.replace(/\?$/, ''), [hp])

  const at = (unused ? unusedApi.readAtRef : readAtRef).current
  const failedNow = unused ? !!unusedApi.error : listFailed
  // Novice has one order, fullest first, unless a shared link asks for another.
  const sortable = !unused && (advanced || !!start.sort)
  const title = unused ? 'Unused networks' : sortable ? 'Address use' : 'Fullest networks first'
  const tinyFull = items && !unused && !links ? tinyFullLine(subnets, base) : null
  const partial = unused || !subnets.length ? null : readLine(subnets, totals)
  const summary = (
    <>
      {items && <span className="net-line" data-net-summary="">{headlineLine(items)}</span>}
      {tinyFull && <span className="net-line" data-net-tiny="">{tinyFull}</span>}
      {partial && <span className="net-line" data-net-partial="">{partial}</span>}
      {unused && <span className="net-line">{unusedNote(unusedPage, unusedTotal)}</span>}
      {landing && (
        <span role="status" data-landing-filter className="net-line net-landing">
          <span>{landingLine}</span>{' '}
          <button type="button" className="text-link underline whitespace-nowrap px-1 py-1.5" onClick={() => setHashParams('network', {})}>Show all</button>
        </span>
      )}
      <span className="net-switches">
        <label title="Networks where nothing but the first and last address is taken">
          <input type="checkbox" className="ax-choice" checked={unused}
            onChange={(e) => setHashParams('network', { ...hp, row: undefined, site: undefined, sort: undefined, subnet: undefined, page: undefined, unused: e.target.checked ? '1' : undefined })} />
          Show unused networks{unusedTotal == null ? '' : ` (${unusedTotal.toLocaleString()})`}
        </label>
        {!unused && <label title="Networks of 8 addresses or fewer">
          <input type="checkbox" className="ax-choice" checked={links}
            onChange={(e) => setHashParams('network', { ...hp, links: e.target.checked ? '1' : undefined })} />
          Tiny networks (8 addresses or fewer)
        </label>}
      </span>
    </>
  )
  const nothing = unused && !unusedApi.data ? (
    unusedApi.error ? <FeedUnavailable label="Couldn't load Unused networks" reason={failReason(unusedApi)} onRetry={unusedApi.refetch} /> : <Skeleton />
  ) : !unused && loading && subnets.length === 0 ? (
    <Skeleton />
  ) : base.length === 0 ? (
    listFailed && !unused ? <FeedUnavailable label="Couldn't load Networks" reason={COULD_NOT_READ} />
      : <Empty>{unused ? (unusedPage > 0 ? 'No more on this page' : 'No unused networks found') : subnets.length > 0 ? 'No networks of /28 or larger' : 'No networks found'}</Empty>
  ) : rows.length === 0 ? (
    landing && listFailed ? <FeedUnavailable label="Couldn't load Networks" reason={COULD_NOT_READ} />
      : <Empty>{landing && !listComplete ? 'none in the networks loaded' : 'no networks match'}</Empty>
  ) : null

  return (
    // No title of its own: the list's name is the heading, as in the picked
    // design, and panelName is what Arrange panels calls it.
    <Card innerRef={innerRef} panelId={panelId} via={via} span={6} className="net-list" panelName="Which Networks Run Out First?">
      {nothing ? (
        <div className="ev" data-solo="">
          <section className="ev-list">
            <div className="ev-head"><div className="ev-title"><h2>{title}</h2></div><div className="ev-summary">{summary}</div></div>
            <div className="ev-pad">{nothing}</div>
          </section>
        </div>
      ) : (
        <EvidenceList
          key={place}
          stateKey={`network:${unused ? `unused${unusedPage}` : minUtil ?? ''}`}
          label={title}
          summary={summary}
          rows={unused ? rows.map((r) => ({ ...r, group: null })) : rows}
          sorts={sortable ? sortsFor(rows) : []}
          firstSort={unused ? null : FULLEST}
          start={start}
          arriving={arriving}
          address={address}
          groupLabel="All sites"
          alwaysFind={advanced}
          findLabel={unused ? 'Find on this page' : 'Find a network'}
          stale={failedNow && at ? `Couldn't refresh. These numbers are from ${whenRead(at).replace('Today', 'today')}.` : null}
          hold
          goneText="No longer in this list. Pick another network."
          renderDetail={(row) => <NetworkDetail key={row.id} row={row} checked={at ? whenRead(at) : null} onSpace={onSpace} />}
        />
      )}
      {unused && (
        <div className="net-pages">
          <button type="button" className="text-link disabled:opacity-40 disabled:cursor-not-allowed"
            disabled={unusedPage === 0} onClick={() => turnPage(unusedPage - 1)}>Previous</button>
          <span className="text-muted">Page {unusedPage + 1}</span>
          <button type="button" className="text-link disabled:opacity-40 disabled:cursor-not-allowed"
            disabled={!unusedApi.data?.more} onClick={() => turnPage(unusedPage + 1)}>Next</button>
        </div>
      )}
    </Card>
  )
}
