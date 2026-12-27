import PanelTabs from '../components/PanelFold.jsx'
import { subnetBands } from '../lib/inventoryCharts.js'
import TextInput from '../components/ax/TextInput.jsx'
import Button from '../components/ax/Button.jsx'
import Chart, { ChartLoading } from '../components/Chart.jsx'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import ItemLink from '../components/ItemLink.jsx'
import { itemCell } from '../components/itemCell.jsx'
import { SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { dataVia } from '../lib/via.js'
import { Card, Empty, FeedUnavailable, FIELD_CLS, hiddenPanelGroup, Skeleton, utilStatus } from '../components/ui.jsx'
import { DataTable } from '../components/DataTable.jsx'
import { withSize } from '../lib/sizes.js'
import { SERVICE_GROUPS, useOwnedServices } from '../lib/services.js'
import { usePageRequest, setHashParams } from '../lib/hash.js'
import { cameBack } from '../lib/listPlace.js'
import { num } from '../lib/measured.js'
import { sharedRanges, spacesFromOverlaps } from '../lib/networkRows.js'
import { UTIL_CRIT, UTIL_WARN, utilBand } from '../lib/utilBands.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { useGroups } from '../lib/groups.js'
import { useSavedChartPanels } from '../components/useSavedChartPanels.jsx'
import Tip from '../components/Tip.jsx'
import { DHCP_REQUEST_ROWS, DHCP_REQUEST_WINDOWS, dhcpTotal, HA_NOTE } from '../lib/dhcpRequests.js'
// The look the owner picked for dashboards (Overview's tokens and tiles), plus
// this page's own few rules.
import './Overview.css'
import './Network.css'
import { formatTime, formatWhen } from '../lib/dates.js'
import CalmTime from '../components/CalmTime.jsx'
import NetworkList from './NetworkList.jsx'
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

// ---------- main ----------

// `page=2` is the second page of unused networks; anything else is the first.
const pageAsked = (params) => (params.unused === '1' && /^[1-9]\d{0,5}$/.test(params.page ?? '') ? Number(params.page) - 1 : 0)
// Changes the address with no new step in the history, and takes the linked row
// out: it is not on another page of unused networks, nor in another account.
function forgetRow(page) {
  if (!/^#network(\?|$)/.test(window.location.hash)) return
  const p = new URLSearchParams(window.location.hash.split('?')[1] ?? '')
  p.delete('row')
  if (page > 0) p.set('page', String(page + 1))
  else p.delete('page')
  window.history.replaceState(window.history.state, '', `#network?${p}`.replace(/\?$/, ''))
}
const whenRead = (at) => (at.toDateString() === new Date().toDateString() ? `today, ${formatTime(at)}` : formatWhen(at))
const oldLine = (at) => `Couldn't refresh. These numbers are from ${at ? whenRead(at) : 'an earlier read'}.`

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
  const [asked, repeat] = usePageRequest()
  // Which page of the unused networks, counted from 0. The address starts it and
  // each new address sets it; turning the page is written back to the address.
  const unusedPaging = useState(() => pageAsked(asked))
  const [unusedPage, setUnusedPage] = unusedPaging
  const [pagedFor, setPagedFor] = useState(asked)
  if (pagedFor !== asked) { setPagedFor(asked); setUnusedPage(pageAsked(asked)) }
  const hp = useMemo(() => ({ ...asked, page: asked.unused === '1' && unusedPage > 0 ? String(unusedPage + 1) : undefined }), [asked, unusedPage])
  const turnPage = useCallback((to) => { forgetRow(to); setUnusedPage(to) }, [setUnusedPage])
  // Another Infoblox account starts on its own first page.
  useEffect(() => {
    const changed = () => turnPage(0)
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [turnPage])
  // Back to a list that was left keeps the place it had on screen.
  const back = useMemo(() => cameBack(), [asked]) // eslint-disable-line react-hooks/exhaustive-deps
  const plan = useCloudPlan(hp.plan || '')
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

  // Spaces the page already knows: from the overlaps read, and from each
  // network somebody asked about since. Both lists name them.
  const overlapsRead = overlaps.error ? null : overlaps.data
  const [learned, setLearned] = useState(NO_ROWS)
  const onSpace = useCallback((id, space) => setLearned((l) => (l.some(([k]) => k === id) ? l : [...l, [id, space]])), [])
  const spaces = useMemo(() => new Map([...spacesFromOverlaps(overlapsRead?.groups), ...learned]), [overlapsRead, learned])
  const shared = useMemo(() => sharedRanges(overlapsRead?.groups), [overlapsRead])

  const items = headlines(subnets, totals, subnetsStatus, dhcp)
  const target = hp.focus === 'leases' || hp.lease ? 'network-dhcp-leases'
    : hp.focus === 'overlaps' || hp.overlaps ? 'network-overlaps'
    : hp.focus === 'spaces' ? 'network-ipam-spaces'
    : hp.plan ? 'network-cloud-plan'
    : hp.minUtil || hp.unused || hp.links || hp.focus === 'subnets' ? 'network-exhaustion' : null
  const bands = <UtilBands key="network-utilization-distribution" panelId="network-utilization-distribution" via={dataVia(data.via, 'subnets')} subnets={subnets} totals={totals} subnetsStatus={subnetsStatus} loading={data.loading} />
  const ipSpaces = <IpamSpaces key="network-ipam-spaces" panelId="network-ipam-spaces" ipam={ipam} />
  const overlapping = <Overlaps key="network-overlaps" panelId="network-overlaps" overlaps={overlaps} only={hp.overlaps} hp={hp} opened={openOverlap} />
  const cloud = <CloudPlan key="network-cloud-plan" panelId="network-cloud-plan" hp={hp} spaces={plan.spaces} report={plan.report} onRefresh={plan.refresh} filtering={cloudFilter} />
  const leases = <DhcpLeases key="network-dhcp-leases" panelId="network-dhcp-leases" dhcp={dhcp} lease={hp.lease} repeat={repeat} find={leaseFind} only={leaseState} />
  const requests = <DhcpRequests key="network-dhcp-requests" panelId="network-dhcp-requests" requests={dhcpRequests} />

  return (
    <div className="w-full px-8 pt-7 pb-10">
      <CalmTime at={data.readAtRef.current} failed={feedDown || !!data.error} />
      <PanelTabs label="Addresses" charts={savedCharts} target={target} request={JSON.stringify([asked, repeat])} scroll={!back || repeat > 0} tabs={[
        { id: 'networks', name: 'Networks', asked: !target && ['site', 'cloud', 'subnet', 'sort', 'row'].some((k) => hp[k]) && JSON.stringify([asked, repeat]), hiddenTarget: 'network-exhaustion', failed: subnetsStatus === 'error',
          children: <NetworkList panelId="network-exhaustion" hp={asked} subnets={subnets} totals={totals} subnetsStatus={subnetsStatus} loading={data.loading} readFailed={!!data.error} onRetry={data.refetch}
            at={data.readAtRef.current} oldLine={oldLine} via={dataVia(data.via, 'subnets')} spaces={spaces} shared={shared} onSpace={onSpace} items={items} unusedPaging={[unusedPage, turnPage]} /> },
        // Only leases and requests require a deployed DHCP service.
        { id: 'leases', name: 'Leases', hiddenTarget: 'network-dhcp-leases', failed: requestsFailed(dhcpRequests),
          panels: hiddenPanelGroup({ ...SERVICE_GROUPS.dhcp, state: owned, children: [leases, requests] }) },
        { id: 'spaces', name: 'IP spaces', failed: overlapsFailed(overlaps), panels: [ipSpaces, overlapping, bands, cloud] },
      ]} />
    </div>
  )
}

// ---------- headline numbers ----------

// Use the same rows and thresholds as Utilization Distribution.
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
  return [
    { label: 'Networks', value: fmt(subOk && Number.isFinite(t.subnets) ? t.subnets : null) },
    { label: `≥${UTIL_CRIT}%${scope}`, value: fmt(over) },
    { label: `${UTIL_WARN}–${UTIL_CRIT - 1}%${scope}`, value: fmt(mid) },
    { label: 'Leases', ...leasesHeadline(dhcp.data, leasesOk ? leases : null) },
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

function DhcpLeases({ panelId, dhcp, lease, repeat, find, only }) {
  const rows = dhcp.data?.rows ?? NO_ROWS
  // CSPDHCPLeases returns status:"error" at HTTP 200 on an upstream failure —
  // the fetch itself never errors, so `dhcp.error` alone never catches this.
  const status = dhcp.data?.status
  const leasesNote = readNote(dhcp.data, 'leases')
  const [q, setQ] = find
  const [state, setState] = only

  useEffect(() => {
    if (lease) setQ(lease)
  }, [lease, repeat, setQ])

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
    // Keep the span on the grid item itself. A wrapper leaves a gap when hidden.
    <Card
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
