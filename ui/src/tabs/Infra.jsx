import PanelTabs from '../components/PanelFold.jsx'
import { hostBuckets } from '../lib/inventoryCharts.js'
import Button from '../components/ax/Button.jsx'
import { useEffect, useId, useMemo, useRef } from 'react'
import { itemCell } from '../components/itemCell.jsx'
import { COULD_NOT_READ, failReason, hostStatusWord } from '../lib/plainWords.js'
import { SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { dataVia, mergeVia } from '../lib/via.js'
import { dnsHosts, healthMetric, hostLoadRows, hostMetricText, NOT_CHECKED, splitPerHost } from '../lib/dnsHealth.js'
import { sliceState } from '../lib/data.js'
import { Card, Empty, FeedUnavailable, FOCUS_RING, Skeleton } from '../components/ui.jsx'
import Chart, { ChartLoading } from '../components/Chart.jsx'
import { DataTable, FeedCard, statusBadgeColor } from '../components/DataTable.jsx'
import { useThemeColors } from '../lib/theme.jsx'
import { usePageRequest } from '../lib/hash.js'
import { cameBack } from '../lib/listPlace.js'
import { statusBucket } from '../lib/statusBucket.js'
import { isWaiting } from '../lib/statusBucket.js'
import { useSavedChartPanels } from '../components/useSavedChartPanels.jsx'
import ServerList from './ServerList.jsx'
import { formatWhen } from '../lib/dates.js'
// Overview.css: the pill the Updated label wears (ov-pill, ov-live).
import './Overview.css'
import { staleText } from '../lib/staleRead.js'

// ---------- helpers ----------

// Matches the guard pattern used by Security.jsx's fmtDate; uses toLocaleString
// (date + time) instead of date-only since job timestamps need time precision.
function fmtDate(v) {
  if (!v) return '—'
  const ms = new Date(v).getTime()
  return isNaN(ms) ? '—' : formatWhen(ms)
}

// Per-slice status for a RAW useApi('/api/data') read.
//
// This tab reads the route directly, so it does not get the honesty rule that
// ui/src/lib/data.js applies for useData() tabs. Without it, a request that
// fails outright (a 500, or the cold-request abort) leaves data.data null =>
// _meta {} => the slice status undefined => every `=== 'error'` branch below
// falls through to <Empty/>, i.e. "you have no hosts" for a read that never
// happened. Same rule as lib/data.js: requested but missing => 'error', whether
// the whole request died or the payload came back without the slice.
//
// The vocabulary stays exactly ok / empty / error. A first read still in flight
// is not a verdict at all — it returns undefined so the panel keeps its
// skeleton rather than accusing the feed.
function feedStatus(api, name) {
  if (api.loading && !api.data) return undefined
  if (!api.data) return 'error'
  return sliceState(api.data, name).status
}

// A feed whose rows all come back with an empty status (Jobs and DFP do, for
// this tenant) gets no Status column: a column of grey dashes reads as "fine".
// The card's note says it once instead.
function noStatus(feed) {
  const rows = feed.data?.rows
  return Array.isArray(rows) && rows.length > 0 && rows.every((r) => !r.status)
}
function statusColumn(feed) {
  return noStatus(feed) ? [] : [{ key: 'status', label: 'Status', badge: true }]
}

// Jobs and DNS forwarding proxies: the table draws (and measures) the status
// pill itself, so the plain word goes into the rows. Infoblox's "ok" was a
// grey chip beside a green "completed" (GUI audit R2-B3); "Online" is a word
// the shared colour rule paints green. Every other word just gets a capital,
// which keeps its colour (lib/statusWord.js ignores case).
const FEED_WORD = { ok: 'Online' }
function feedWord(v) {
  const low = String(v ?? '').trim().toLowerCase()
  return low ? FEED_WORD[low] ?? low[0].toUpperCase() + low.slice(1) : v
}
function useFeedWords(feed) {
  const data = feed.data
  // Keyed on the data alone, so the rows stay the same objects between polls
  // that bring nothing new.
  const plain = useMemo(
    () => (Array.isArray(data?.rows) ? { ...data, rows: data.rows.map((r) => ({ ...r, status: feedWord(r.status) })) } : data),
    [data],
  )
  return { ...feed, data: plain }
}

// One word and one colour for each state on this page (GUI audit R2-B3, B8):
// Infoblox's "ok" was a grey chip beside a green "completed" and a green
// "healthy". The healthy words all paint green; "degraded" is the app's
// Review (lib/severity.js SEV_WORD). Any other word keeps its own colour rule
// (lib/statusWord.js) and gets a capital.
const HEALTHY = new Set(['ok', 'healthy', 'active', 'online', 'completed', 'complete', 'success'])
const WORD = { ok: 'Healthy', degraded: 'Review', critical: 'Needs action' }
function plainStatus(v) {
  const low = String(v ?? '').trim().toLowerCase()
  if (!low) return ''
  return WORD[low] ?? low[0].toUpperCase() + low.slice(1)
}
function statusPill(v) {
  return statusBadgeColor(HEALTHY.has(String(v ?? '').trim().toLowerCase()) ? 'active' : v)
}
function statusNote(feed, fallback) {
  return noStatus(feed) ? 'no status reported' : fallback
}

// ---------- main ----------

export default function Infra() {
  // Charts added from Build a chart; they join the grid as ordinary panels.
  const savedCharts = useSavedChartPanels('infra')
  const data = useApi('/api/data', { poll: 30000 })
  const onprem = useApi('/api/csp/onprem-hosts', { poll: 30000 })
  const jobs = useFeedWords(useApi('/api/csp/jobs', { poll: 15000, live: true }))
  const dfp = useFeedWords(useApi('/api/csp/dfp', { poll: 30000 }))
  const maint = useApi('/api/csp/maintenance', { poll: 60000 })
  // The Assets page's own count, so the tile and the page it opens say the
  // same number. It read /api/csp/discovery-status, a different Infoblox
  // table, and showed 7 beside the Assets page's 2 (GUI audit R3-B3). Same
  // slow-read budget as the Assets page (see its comment).
  const discovery = useApi('/api/csp/asset-filters', { poll: 60000, coldMs: SLOW_COLD_TIMEOUT_MS })
  // The DNS/DHCP/Security service rollup. Registered since the Go rewrite and
  // called by nothing until #152: no panel anywhere showed it, and
  // /api/service-inventory — the same underlying detail_services read — was used
  // only to decide which panels to HIDE, never to say whether those services are
  // actually up.
  const svcHealth = useApi('/api/hub/health', { poll: 30000 })
  const hostTriage = useApi('/api/csp/host-triage', { poll: 30000 })
  // Per-host CPU and memory, and DNS answer time and timeouts, for Host
  // Status. A minute apart: these are averages (the server keeps host-metrics 30s).
  const hostMetrics = useApi('/api/host-metrics', { poll: 60000 })
  const dnsHealth = useApi('/api/csp/dns-health', { poll: 60000 })

  const [hp, repeat] = usePageRequest()
  const hosts = data.data?.hosts ?? []
  const totalHosts = data.data?._totals?.hosts
  const hostsStatus = feedStatus(data, 'hosts')
  const dataLoading = data.loading && !data.data
  const maintEnabled = maint.data?.enabled
  const maintOk = maint.data?.status !== 'error' && !maint.error && maintEnabled != null
  // Overview's "View services" lands here. status=down belongs to this list,
  // and is not a host status for the inventory to filter on.
  const downService = hp.service && hp.status === 'down' ? hp.service : null
  const hostStatus = downService ? undefined : hp.status

  // Back to a list that was left keeps the place it had on screen.
  const back = useMemo(() => cameBack(), [hp]) // eslint-disable-line react-hooks/exhaustive-deps
  // #infra?focus=service-status. ServiceHealth goes to itself.
  const servicesAsked = hp.focus === 'service-status'

  const statusPanel = <HostStatus key="infra-host-status" panelId="infra-host-status" stale={staleText(data)} via={mergeVia([dataVia(data.via, 'hosts'), hostMetrics.via, dnsHealth.via])} hosts={hosts} totalHosts={totalHosts} hostsStatus={hostsStatus} loading={dataLoading} hostMetrics={hostMetrics} dnsHealth={dnsHealth} />
  const health = <ServiceHealth key="infra-service-health" panelId="infra-service-health" feed={svcHealth} />
  const apps = (
    <FeedCard
      key="infra-onprem-hosts"
      span={2}
      panelId="infra-onprem-hosts"
      title="Host Apps"
      note="Infoblox Portal"
      feed={onprem}
      count
      columns={[
        { key: 'name', label: 'Name', render: itemCell('server') },
        { key: 'ophid', label: 'Host ID', mono: true, priority: 'low' },
        { key: 'app_count', label: 'Apps', mono: true },
      ]}
    />
  )
  const jobsPanel = (
    <FeedCard
      key="infra-jobs"
      span={3}
      panelId="infra-jobs"
      title="Jobs"
      feed={jobs}
      count
      note={statusNote(jobs, 'recent')}
      columns={[
        { key: 'created_at', label: 'Created', mono: true, render: (v) => fmtDate(v) },
        { key: 'type', label: 'Type', grow: true },
        ...statusColumn(jobs),
        // Opaque service-principal string; maxCh is a measured ceiling, not a guess.
        { key: 'user', label: 'User', maxCh: 20, priority: 'low' },
      ]}
    />
  )
  const proxies = (
    <FeedCard
      key="infra-dfp-services"
      span={3}
      panelId="infra-dfp-services"
      title="DNS forwarding proxies"
      note={statusNote(dfp, 'from the Infoblox Portal')}
      feed={dfp}
      count
      columns={[
        { key: 'name', label: 'Name' },
        ...statusColumn(dfp),
      ]}
    />
  )

  return (
    <div className="w-full px-8 pt-7 pb-10">
      <PanelTabs label="Servers" charts={savedCharts} request={JSON.stringify([hp, repeat])}
        target={servicesAsked ? 'infra-service-health' : hostStatus ? 'infra-host-inventory' : null} scroll={!back || repeat > 0} tabs={[
          { id: 'servers', name: 'Servers', failed: unread(hostTriage), hiddenTarget: 'infra-host-inventory', asked: !servicesAsked && (downService || hp.find || hp.type || hp.sort) && JSON.stringify([hp, repeat]), children: <>
            {downService && <ServicesDown key={downService} service={downService} feed={svcHealth} />}
            <ServerList panelId="infra-host-inventory" hp={hp} status={hostStatus} triage={hostTriage} services={svcHealth} metrics={hostMetrics} hosts={hosts} maintenance={maintOk && maintEnabled} via={mergeVia([hostTriage.via, dataVia(data.via, 'hosts')])}
              links={<><a href="#assets">Discovered devices</a><a href="#infra?focus=service-status">Service health</a></>} />
            <p className="text-copy"><Discovered feed={discovery} /></p>
          </> },
          { id: 'health', name: 'Health', failed: servicesUnread(svcHealth) || unread(jobs) || unread(onprem) || unread(dfp) || (hostsStatus === 'error' ? NOT_READ : staleText(data) ?? staleText(hostMetrics) ?? staleText(dnsHealth) ?? ((metricsUnread(hostMetrics) || unread(dnsHealth)) && PART_READ)), panels: [health, statusPanel, jobsPanel, apps, proxies] },
        ]} />
    </div>
  )
}

// Over numbers that a failed refresh left as they were (lib/staleRead.js).
function Stale({ text }) {
  return text ? <p role="status" data-stale="" className="text-copy mb-2">{text}.</p> : null
}

// ---------- tab status ----------

// A failed read stays visible when another tab is selected.
const NOT_READ = "Couldn't read it"
const PART_READ = "Couldn't read all of it"
const settled = (feed) => !feed.loading || !!feed.data
const unread = (feed) => (settled(feed) && (!!feed.error || !feed.data || feed.data.status === 'error') ? NOT_READ : null)
const metricsUnread = (feed) => settled(feed) && (!!feed.error || feed.data?.availability !== 'ok')
function servicesUnread(feed) {
  if (!settled(feed)) return null
  const rows = Array.isArray(feed.data) ? feed.data : []
  if (!rows.length) return feed.error || !feed.data ? NOT_READ : null
  if (rows.every((b) => b.availability === 'error')) return NOT_READ
  return staleText(feed) ?? (rows.some((b) => b.availability !== 'ok') ? PART_READ : null)
}

// An unfinished read differs from both a failed read and an empty inventory.
function Discovered({ feed }) {
  const { data, error, loading } = feed
  const stale = staleText(feed)
  const count = loading && !data ? 'checking'
    : error || data?.availability === 'error' || typeof data?.total !== 'number' ? 'not known' : data.total.toLocaleString()
  return <><a data-inline-control="" className="text-link underline underline-offset-2" href="#assets">Discovered devices</a>: {count}{stale && `. ${stale}`}.</>
}

// ---------- services that are down (Overview's landing) ----------

const SERVICE_DOWN_COLUMNS = [
  { key: 'host', label: 'Host', render: (v, r) => v ? itemCell('server')(v, r) : 'No host listed' },
  { key: 'ip', label: 'IP', mono: true },
  { key: 'name', label: 'Service', grow: true },
  { key: 'state', label: 'State', badge: true, render: (v) => renderStatus(v || 'unknown') },
]

// What the list can honestly say. Only a complete read may say none are down.
function servicesDownLine(service, feed) {
  if (feed.loading && !feed.data) return { state: 'loading', line: `Checking ${service} services…` }
  const bucket = Array.isArray(feed.data) ? feed.data.find((b) => b.name === service) : null
  if (!Array.isArray(feed.data) || bucket?.availability === 'error') {
    return { state: 'failed', line: `${service} services could not be loaded, so it is not known which are down.` }
  }
  if (!bucket) return { state: 'failed', line: `There is no service group called ${service}.` }
  const rows = bucket.not_running
  const cut = bucket.availability !== 'ok'
  if (!Array.isArray(rows)) {
    return { state: 'failed', line: `The ${service} service list could not be ${cut ? 'fully checked' : 'read'}, so it is not known which are down.` }
  }
  const more = cut ? ' The service list was cut off, so there may be more.' : ''
  if (!rows.length) {
    return { state: 'empty', rows, line: cut ? `${service} services could not be fully checked. None of those read are down, but the list was cut off.` : `No ${service} services are down.` }
  }
  return { state: 'ok', rows, line: `Showing ${rows.length.toLocaleString()} ${service} ${rows.length === 1 ? 'service that is' : 'services that are'} down.${more}` }
}

function ServicesDown({ service, feed }) {
  const ref = useRef(null)
  const headingId = useId()
  const view = servicesDownLine(service, feed)
  const rows = view.rows ?? []
  const settled = view.state !== 'loading'

  // Once per landing, when the answer is in. The 30-second refresh must not
  // pull the page back here while someone is reading further down.
  const landed = useRef(false)
  useEffect(() => {
    if (!settled || landed.current) return
    landed.current = true
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ref.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    ref.current?.focus({ preventScroll: true })
  }, [settled])

  return (
    <section ref={ref} tabIndex={-1} aria-labelledby={headingId} data-services-down={service} className={`bg-card border border-card-border rounded-surface p-3 mb-4 scroll-mt-[72px] outline-none ${FOCUS_RING}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="text-copy font-semibold text-txt min-w-0"><span role="status">{view.line}{feed.error && feed.data && view.state !== 'failed' ? ' The last check failed; showing the list from before.' : ''}</span></h2>
        <button type="button" onClick={() => { location.hash = 'infra' }} className={`text-copy font-medium text-link px-2 py-1 rounded-control cursor-pointer outline-none ${FOCUS_RING}`}>
          Show all
        </button>
      </div>
      {view.state === 'loading' && <div className="mt-2"><Skeleton h={120} /></div>}
      {view.state === 'ok' && (
        <div className="mt-2.5">
          <DataTable rows={rows} columns={SERVICE_DOWN_COLUMNS} maxHeight={420} rowCap={500} stickyHeader rowKey={(r, i) => `${r.name}|${i}`} />
        </div>
      )}
    </section>
  )
}

// ---------- host status ----------

function HostStatus({ stale, hosts, totalHosts, hostsStatus, loading, panelId, hostMetrics, dnsHealth }) {
  const loaded = hosts.length
  const total = totalHosts ?? loaded
  const partial = totalHosts != null && totalHosts !== loaded
  // A state nobody is in is left out: "Unknown 0%" would claim a measurement.
  const chartData = hostBuckets(hosts).filter(row => row.value > 0)

  return (
    <Card span={2} panelId={panelId} title="Host Status">
      <Stale text={stale} />
      {loading ? (
        // An unfinished read is neither "no hosts" nor a dead feed.
        <ChartLoading type="splitBar" />
      ) : hostsStatus === 'error' && loaded === 0 ? (
        // Checked BEFORE the zero test: a dead read has no total, and printing
        // the empty state for it claims an estate with no hosts in it.
        <FeedUnavailable label="Couldn't load Host Status" reason={COULD_NOT_READ} />
      ) : total === 0 ? (
        <Empty>No hosts found</Empty>
      ) : (
        <div className="flex flex-col gap-4">
          <Chart
            type="splitBar"
            label="Host Status"
            data={chartData}
            unit="hosts"
          />
          {partial && (
            <div className="text-dim text-note leading-tight">
              breakdown of {loaded.toLocaleString()} loaded of {total.toLocaleString()} total
            </div>
          )}
        </div>
      )}
      <HostLoad hostMetrics={hostMetrics} dnsHealth={dnsHealth} />
    </Card>
  )
}

// Per-host load under the status bar: CPU and memory from /api/host-metrics (the
// latest reading Infoblox holds for each host), and DNS answer time and
// timeouts from /api/csp/dns-health when it reports them per host. A host
// with no reading for a metric says "not checked", never 0%.
const pct = (v) => (typeof v === 'number' ? `${Math.round(v)}%` : null)
const NOT_CHECKED_CELL = <span className="text-muted">{NOT_CHECKED}</span>

const DNS_HOST_METRICS = [
  ['answer_time', 'Answer time', 'answer time'],
  ['timeouts', 'Timeouts', 'timeouts'],
]

function HostLoad({ hostMetrics, dnsHealth }) {
  if (!hostMetrics || (hostMetrics.loading && !hostMetrics.data)) return <Skeleton h={60} />
  const failed = (!!hostMetrics.error && !hostMetrics.data) || hostMetrics.data?.availability !== 'ok'
  // Per metric: a metric with host rows gets a column; one Infoblox reports
  // only for the whole account keeps its all-hosts line below the table.
  const { perHost, accountWide } = splitPerHost(dnsHealth, DNS_HOST_METRICS.map(([k]) => k))
  // Every host with any reading: CPU/memory hosts plus hosts that only sent DNS.
  const rows = hostLoadRows(failed ? [] : hostMetrics.data.metrics, dnsHosts(dnsHealth, perHost))
  const columns = [
    { key: 'host_name', label: 'Host', grow: true, render: itemCell('server') },
    { key: 'cpu', label: 'CPU', mono: true, render: (v) => pct(v) ?? NOT_CHECKED_CELL },
    { key: 'memory', label: 'Memory', mono: true, render: (v) => pct(v) ?? NOT_CHECKED_CELL },
    ...DNS_HOST_METRICS.filter(([k]) => perHost.includes(k)).map(([k, label]) => ({
      key: k, label, mono: true, priority: 'low', render: (_, r) => hostMetricText(dnsHealth, k, [r.host, r.host_name]),
    })),
  ]
  // Only readings that arrived are listed; the ones that failed are named
  // once, in words, with a way to ask again, rather than printed as
  // "not checked" (GUI audit B2).
  const wide = DNS_HOST_METRICS.filter(([k]) => accountWide.includes(k) && healthMetric(dnsHealth, k).state !== 'error')
  const lost = DNS_HOST_METRICS.filter(([k]) => accountWide.includes(k) && healthMetric(dnsHealth, k).state === 'error')
  return (
    <div className="mt-3 pt-3 border-t border-line" data-host-load="">
      {/* A failed read is said once, in words; "not checked" read as though
          nobody looked (GUI audit B2). */}
      {/* The same line, size and Try again as a part-failed panel on DNS
          and Network (GUI audit R3-B2). */}
      {failed
        ? (
          <p role="status" data-panel-failed="" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-copy">
            <span className="font-semibold text-crit">CPU and memory couldn&apos;t be read from Infoblox.</span>
            <Button onClick={hostMetrics.refetch} label="Try again" />
          </p>
        )
        : <div className="text-note text-muted mb-1">CPU and memory, latest reading</div>}
      <Stale text={staleText(hostMetrics) && `CPU and memory: ${staleText(hostMetrics)}`} />
      <Stale text={staleText(dnsHealth) && `DNS: ${staleText(dnsHealth)}`} />
      {rows.length > 0 ? (
        <DataTable rows={rows} columns={columns} maxHeight={220} rowKey={(r) => r.host} />
      ) : (
        !failed && <div className="text-note text-muted">No host sent a reading</div>
      )}
      {/* Infoblox reports these per host only on some tenants; on the demo
          tenant every reading is for the whole account (csp.go CSPDNSHealth). */}
      {wide.length > 0 && (
        <div className="text-note text-muted mt-2" data-host-dns="">
          DNS for all hosts together, last 24 hours:{' '}
          {wide.map(([k, , words], i) => (
            <span key={k}>{i > 0 && ', '}{words} <b>{healthMetric(dnsHealth, k).text}</b></span>
          ))}
          . Infoblox does not report {wide.length > 1 ? 'these' : 'this'} per host here.
        </div>
      )}
      {lost.length > 0 && (
        <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-copy mt-2" data-host-dns-failed="">
          <span className="font-semibold text-crit">DNS {lost.map(([, , words]) => words).join(' and ')} couldn&apos;t be read from Infoblox.</span>
          <Button onClick={dnsHealth.refetch} label="Try again" />
        </p>
      )}
    </div>
  )
}

// Status badge. Same pill as DataTable's own `badge` renderer for every status
// it knows; an unknown one is deliberately not one of those colours — neutral
// grey and italic, so it never reads as the green of a healthy host, and it
// carries why in its tooltip.
function renderStatus(v) {
  if (statusBucket(v) === 'unknown') {
    return (
      <span
        className="inline-block rounded-full px-2.5 py-0.5 text-note font-medium italic"
        style={{ background: 'var(--pill-neutral-bg)', color: 'var(--pill-neutral-fg)' }}
        title="Infoblox reported no status for this host"
      >
        unknown
      </span>
    )
  }
  // Waiting to be set up is a normal step, so it is not the amber of a fault.
  const st = (!isWaiting(v) && statusPill(v)) || { bg: 'var(--pill-neutral-bg)', fg: 'var(--pill-neutral-fg)' }
  // The same words as the Host Status legend and the headline numbers, not
  // Infoblox's raw "ok" or "offline" (lib/plainWords.js hostStatusWord).
  const word = hostStatusWord(v)
  return (
    <span className="inline-block rounded-full px-2.5 py-0.5 text-note font-medium" style={{ background: st.bg, color: st.fg }}>
      {word || v || '—'}
    </span>
  )
}

// ---------- service health (hub/health) ----------

// Three buckets — DNS, DHCP, Security — rolled up from the deployed services.
// go/internal/dashboard/hub.go builds them and distinguishes four states, and
// all four have to survive the trip to the screen or the panel is worse than
// nothing:
//
//   ok/warn/crit  a measured severity, from the worst member's composite_status
//   unknown       the service list was truncated at its row cap, so this
//                 bucket's services MAY exist past the cap. Not "0 deployed" —
//                 nobody counted to zero.
//   availability  "error" on the whole list means the feed is dead, which must
//                 never render as three healthy buckets
//
// The Go side already refuses to fabricate a healthy rollup; this is the half
// that refuses to draw one.
function ServiceHealth({ panelId, feed }) {
  const theme = useThemeColors()
  const rows = Array.isArray(feed.data) ? feed.data : []
  // Every bucket carries its own availability, and the whole feed is dead only
  // when all of them say so — which is exactly how the Go side marks a failed
  // detail_services read. A transport failure has no body at all.
  const dead = !feed.loading && ((!!feed.error && !feed.data) || (rows.length > 0 && rows.every((b) => b.availability === 'error')))

  const pill = (status) => {
    if (status === 'ok') return { background: theme.pillOkBg, color: theme.pillOkFg }
    if (status === 'warn') return { background: theme.pillWarnBg, color: theme.pillWarnFg }
    if (status === 'crit' || status === 'error') return { background: theme.pillCritBg, color: theme.pillCritFg }
    // "unknown" and anything a future Go change adds. A neutral badge is the
    // only honest rendering of a state this file does not recognise; colouring
    // it green by falling through would be the bug this panel exists to avoid.
    return { background: theme.pillNeutralBg, color: theme.pillNeutralFg }
  }


  const body = (
    <>
      <Stale text={staleText(feed)} />
      {feed.loading ? (
        <Skeleton h={160} />
      ) : dead ? (
        <FeedUnavailable label="Couldn't load Service Health" reason={failReason(feed)} />
      ) : rows.length === 0 ? (
        <Empty>No services found</Empty>
      ) : (
        <div className="flex flex-col gap-2 mt-1">
          {rows.map((b) => (
            <div key={b.name} className="flex items-center justify-between gap-2 py-1.5">
              <span className="text-copy font-medium text-txt">{b.name}</span>
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-note text-muted truncate" title={b.reason || undefined}>{b.meta}</span>
                <span className="inline-block rounded-full px-2.5 py-0.5 text-note font-medium whitespace-nowrap" style={pill(b.status)}>
                  {plainStatus(b.statusLabel)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
  return (
      <Card panelId={panelId} span={2} title="Service Health" note="deployed services">{body}</Card>
  )
}
