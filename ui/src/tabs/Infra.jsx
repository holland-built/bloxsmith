import { hostBuckets } from '../lib/inventoryCharts.js'
import Button from '../components/ax/Button.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import AboutPage from '../components/AboutPage.jsx'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { itemCell } from '../components/itemCell.jsx'
import { COULD_NOT_READ, countOf, failReason, hostStatusWord } from '../lib/plainWords.js'
import { SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { dataVia, mergeVia } from '../lib/via.js'
import { dnsHosts, healthMetric, hostLoadRows, hostMetricText, NOT_CHECKED, splitPerHost } from '../lib/dnsHealth.js'
import { sliceState } from '../lib/data.js'
import { Card, CardGrid, Empty, FeedUnavailable, FIELD_CLS, FOCUS_RING, Skeleton, useGridLayout } from '../components/ui.jsx'
import Chart, { ChartLoading } from '../components/Chart.jsx'
import { DataTable, FeedCard, statusBadgeColor } from '../components/DataTable.jsx'
import { useThemeColors } from '../lib/theme.jsx'
import { useHashParams } from '../lib/hash.js'
import { jumpToPanel } from '../lib/jumpToPanel.js'
import { HeadlineStrip, PageTitle } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import { alarmTone } from '../lib/measured.js'
import { statusBucket } from '../lib/statusBucket.js'
import { isWaiting } from '../lib/statusBucket.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { useSavedChartPanels } from '../components/useSavedChartPanels.jsx'
import HostConfigViewer from '../components/HostConfigViewer.jsx'
import HostTriage from '../components/HostTriage.jsx'
import { formatWhen } from '../lib/dates.js'
// Overview.css: the pill the Updated label wears (ov-pill, ov-live).
import './Overview.css'
// Network.css: the list that fills its panel (net-list) and the folded panels (net-fold).
import './Network.css'
import { Fold, KeepPlace } from '../components/PanelFolds.jsx'
import { staleText } from '../lib/staleRead.js'
import { hostWord } from '../lib/hostTriage.js'
import { setView, useView } from '../lib/view.js'
import Select from '../components/ax/Select.jsx'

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
  // Status. A minute apart: these are averages, and host-metrics is not cached.
  const hostMetrics = useApi('/api/host-metrics', { poll: 60000 })
  const dnsHealth = useApi('/api/csp/dns-health', { poll: 60000 })

  const theme = useThemeColors()
  const hp = useHashParams()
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
  const advanced = useView() === 'advanced'
  // Kept here, so switching between Novice and Advanced keeps them.
  const hostFind = useState('')
  const hostKind = useState('')
  const hostsShown = useState(false)
  const hostsLanded = useRef(null)

  // #infra?focus=service-status. ServiceHealth goes to itself.
  const servicesAsked = hp.focus === 'service-status'
  const servicesShown = useState(false)
  const servicesLanded = useRef(null)

  const items = [...headlines(hosts, totalHosts, hostsStatus), discoveryTile(discovery)]
  // Every panel once, in either view: on the page in Advanced, behind its name in Novice.
  const list = <HostTriage key="infra-host-triage" panelId="infra-host-triage" triage={hostTriage} services={svcHealth} metrics={hostMetrics} dns={dnsHealth} hp={hp} advanced={advanced} />
  const statusPanel = <HostStatus key="infra-host-status" panelId="infra-host-status" stale={staleText(data)} via={mergeVia([dataVia(data.via, 'hosts'), hostMetrics.via, dnsHealth.via])} hosts={hosts} totalHosts={totalHosts} hostsStatus={hostsStatus} loading={dataLoading} hostMetrics={hostMetrics} dnsHealth={dnsHealth} />
  const inventory = <HostTable key="infra-host-inventory" panelId="infra-host-inventory" via={dataVia(data.via, 'hosts')} stale={staleText(data)} hosts={hosts} status={hostStatus} totalHosts={totalHosts} hostsStatus={hostsStatus} loading={dataLoading} find={hostFind} only={hostKind} shown={hostsShown} landedOn={hostsLanded} />
  const health = <ServiceHealth key="infra-service-health" panelId="infra-service-health" feed={svcHealth} asked={servicesAsked && hp} shown={servicesShown} landedOn={servicesLanded} />
  // Host Health listed the same machines as Host Inventory, with a Version
  // column the feed leaves empty, so it was merged away.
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
        { key: 'name', label: 'Name' },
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
    <KeepPlace view={advanced} list=".host-triage">
    <div className="w-full px-6 py-5">
      <div className="ov-look mb-1">
        <div className="ov-head">
          <span className="flex items-center gap-2">
            <PageTitle>Servers and services</PageTitle>
            {/* Only when maintenance is ON. With it off this used to be a green
                "Operational" pill, and all it knew was that maintenance was off:
                it said so beside four offline hosts out of ten. Whether the estate
                is healthy is what the tiles below measure. */}
            {maintOk && maintEnabled && (
              <span
                className="text-note font-medium px-2 py-0.5 rounded-full"
                style={{ background: theme.pillWarnBg, color: theme.pillWarnFg }}
              >
                Maintenance ON
              </span>
            )}
          </span>
          <UpdatedPill api={data} tip="When the host inventory last arrived. It refreshes every 30 seconds." />
        </div>
      </div>
      <AboutPage page="Servers and services" />
      {/* In Novice the host counts are beside Host Inventory's name, on the list they count. */}
      {advanced && <HeadlineStrip label="Headline numbers" items={items} />}
      {advanced && (staleText(data) || staleText(discovery)) && (
        <p role="status" data-headlines-stale="" className="text-copy mb-[var(--sp-grid-gap)]">
          {[staleText(data) && `Hosts: ${staleText(data)}.`, staleText(discovery) && `Discovered assets: ${staleText(discovery)}.`].filter(Boolean).join(' ')}
        </p>
      )}
      {downService && <ServicesDown key={downService} service={downService} feed={svcHealth} />}
      {/* One grid in both views, so the list is the same list after a switch: the
          same host open, the same place, and nothing read again.
          The panelIds sit on the call sites, not only on the Card each wrapper
          returns: CardGrid reads panelId off its OWN direct children to apply a
          saved order, and a wrapper that keeps the id inside is invisible to
          that read. Each wrapper forwards it to its Card unchanged. */}
      <CardGrid layoutKey="infra" plain={!advanced}>
        {list}
        {advanced && statusPanel}
        {advanced && inventory}
        {advanced && health}
        {advanced && apps}
        {advanced && jobsPanel}
        {advanced && proxies}
        {advanced && savedCharts}
      </CardGrid>
      {!advanced && (
        <div className="net-folds">
          <Fold name="Service Health" failed={servicesUnread(svcHealth)} asked={servicesAsked && hp}>{health}</Fold>
          <Fold name="Jobs" failed={unread(jobs)}>{jobsPanel}</Fold>
          <Fold name="Host Inventory" failed={hostsStatus === 'error' ? NOT_READ : staleText(data)} note={countsLine(items, hosts, hostsStatus)} asked={hostStatus && hp}>{inventory}</Fold>
          <Fold name="Host Status" failed={hostsStatus === 'error' ? NOT_READ : staleText(data) ?? staleText(hostMetrics) ?? staleText(dnsHealth) ?? ((metricsUnread(hostMetrics) || unread(dnsHealth)) && PART_READ)}>{statusPanel}</Fold>
          <Fold name="Host Apps" failed={unread(onprem)}>{apps}</Fold>
          <Fold name="DNS forwarding proxies" failed={unread(dfp)}>{proxies}</Fold>
          {savedCharts.map((c) => <Fold key={c.key} name={c.props.chart.title}>{c}</Fold>)}
          <p className="net-more">
            <Discovered tile={items.at(-1)} stale={staleText(discovery)} />{' '}
            To see every panel at once, filter the hosts by reason, or move, resize or hide a panel,{' '}
            <button type="button" className="text-link underline underline-offset-2" onClick={() => setView('advanced')}>switch to Advanced</button>.
          </p>
        </div>
      )}
    </div>
    </KeepPlace>
  )
}

// Over numbers that a failed refresh left as they were (lib/staleRead.js).
function Stale({ text }) {
  return text ? <p role="status" data-stale="" className="text-copy mb-2">{text}.</p> : null
}

// ---------- folded panels ----------

// What a closed panel's name says when its read failed, so a fold never hides a
// failure behind a name that looks fine.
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

// The host headline numbers as words.
function countsLine(items, hosts, hostsStatus) {
  if (hostsStatus !== 'ok' && hostsStatus !== 'empty') return null
  const [all, down, review, unknown] = items
  const of = down.label.includes('loaded') ? ' of those loaded' : ''
  const waiting = hosts.filter((h) => isWaiting(h.status)).length
  return `${all.value ?? 'Unknown number of'} ${all.value === '1' ? 'host' : 'hosts'} · ${down.value} not online · ${review.value} Review${waiting ? ` · ${waiting.toLocaleString()} waiting to be set up` : ''} · ${unknown.value} unknown${of}`
}

// The fifth headline number, and the page that lists those devices.
function Discovered({ tile, stale }) {
  return <><a className="text-link underline underline-offset-2" href={tile.href}>{tile.label}</a>: {tile.value ?? (tile.loading ? 'checking' : 'not known')}{stale && `. ${stale}`}.</>
}

// ---------- services that are down (Overview's landing) ----------

const SERVICE_DOWN_COLUMNS = [
  { key: 'host', label: 'Host', render: (v) => v || 'No host listed' },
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

// ---------- headline numbers ----------

// The counts across the top, each a jump to its panel, bucketed the same way
// as the table and the donut (statusBucket). Counted over the hosts loaded;
// when that is not all of them the label says so. A dead or loading feed is a
// dash, never zero.
function headlines(hosts, totalHosts, hostsStatus) {
  const ok = hostsStatus === 'ok' || hostsStatus === 'empty'
  const b = { active: 0, degraded: 0, offline: 0, unknown: 0, other: 0 }
  if (ok) for (const h of hosts) b[statusBucket(h.status)]++
  const loaded = ok && (typeof totalHosts !== 'number' || hosts.length < totalHosts) ? ` (of ${hosts.length.toLocaleString()} loaded)` : ''
  const n = (k) => (ok ? b[k] : null)
  const v = (k) => (ok ? b[k].toLocaleString() : null)
  return [
    { panelId: 'infra-host-inventory', label: 'Hosts', value: ok && typeof totalHosts === 'number' ? totalHosts.toLocaleString() : null },
    { panelId: 'infra-host-status', label: `Not online${loaded}`, value: v('offline'), tone: alarmTone(n('offline'), 'crit') },
    { panelId: 'infra-host-status', label: `Review${loaded}`, value: v('degraded'), tone: alarmTone(n('degraded'), 'warn') },
    { panelId: 'infra-host-status', label: `Unknown${loaded}`, value: v('unknown') },
  ]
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
    { key: 'host_name', label: 'Host', grow: true },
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

// ---------- asset discovery tile ----------

// One number, so a tile rather than a wide card. Same branch order as the card
// it replaced: an unfinished read is not a dead feed, and a dead feed is not a
// tenant with nothing discovered. It opens the Assets page, where the list is.
function discoveryTile(feed) {
  const { data, error, loading } = feed
  const pending = loading && !data
  const dead = !pending && (error || data?.availability === 'error')
  const ok = !pending && !dead && typeof data?.total === 'number'
  return {
    label: 'Discovered assets',
    href: '#assets',
    value: ok ? data.total.toLocaleString() : null,
    loading: pending,
  }
}

// ---------- host inventory table ----------

// Severity rank for status sort: offline first, then degraded, then unknown,
// then active, then other. Unknown sorts ABOVE healthy because "we could not
// tell" is a thing to go and check, and BELOW degraded because it is not a
// confirmed fault.
const SEV_ORDER = { offline: 0, degraded: 1, unknown: 2, active: 3, other: 4 }
function sevRank(s) {
  return SEV_ORDER[statusBucket(s)] ?? 4
}


// Status badge. Same pill as DataTable's own `badge` renderer for every status
// it knows; an unknown one is deliberately not one of those colours — neutral
// grey and italic, so it never reads as the green of a healthy host, and it
// carries why in its tooltip.
function renderStatus(v, said) {
  if (statusBucket(v) === 'unknown') {
    return (
      <span
        className="inline-block rounded-full px-2.5 py-0.5 text-note font-medium italic"
        style={{ background: 'var(--pill-neutral-bg)', color: 'var(--pill-neutral-fg)' }}
        title="Infoblox reported no status for this host"
      >
        {said ?? 'unknown'}
      </span>
    )
  }
  // Waiting to be set up is a normal step, so it is not the amber of a fault.
  const st = (!isWaiting(v) && statusPill(v)) || { bg: 'var(--pill-neutral-bg)', fg: 'var(--pill-neutral-fg)' }
  // The same words as the Host Status legend and the headline numbers, not
  // Infoblox's raw "ok" or "offline" (lib/plainWords.js hostStatusWord).
  const word = said ?? hostStatusWord(v)
  return (
    <span className="inline-block rounded-full px-2.5 py-0.5 text-note font-medium" style={{ background: st.bg, color: st.fg }}>
      {word || v || '—'}
    </span>
  )
}

// Octet-aware IP compare.
function ipCompare(a, b) {
  const av = String(a || '').split('.').map(Number)
  const bv = String(b || '').split('.').map(Number)
  for (let i = 0; i < 4; i++) {
    if ((av[i] || 0) !== (bv[i] || 0)) return (av[i] || 0) - (bv[i] || 0)
  }
  return 0
}

const HOST_COLUMNS = [
  { key: 'name', label: 'Name', sortable: true, keep: true },
  { key: 'ip', label: 'IP', mono: true, sortable: true, comparator: (a, b) => ipCompare(a.ip, b.ip), render: itemCell('address', undefined, { mono: true }) },
  // badge stays set so the column keeps its badge width measurement; render
  // takes precedence over it for the actual cell.
  { key: 'word', label: 'Status', badge: true, sortable: true, render: (word, h) => renderStatus(h.status, word), comparator: (a, b) => sevRank(a.status) - sevRank(b.status) },
  { key: 'type', label: 'Type', priority: 'low', render: (v) => hostType(v) },
]

// Infoblox's own word for a host's kind, in everyday words where it has one
// (GUI audit B10: "onprem").
const HOST_TYPE_WORD = { onprem: 'On site' }
const hostType = (t) => HOST_TYPE_WORD[t] ?? t

function HostTable({ stale, hosts, status, totalHosts, hostsStatus, loading, panelId, find, only, shown, landedOn }) {
  const theme = useThemeColors()
  const [filter, setFilter] = find
  const [type, setType] = only
  const [configHost, setConfigHost] = useState(null)
  // A row opens the host's settings only when the feed carries its OPH ID,
  // which is what the settings read is keyed on.
  const canOpen = useMemo(() => hosts.some((h) => /^[0-9a-f]{32}$/i.test(h.ophid || '')), [hosts])

  const statusFilter = status === 'error' ? 'offline' : status

  const types = useMemo(() => [...new Set(hosts.map((h) => h.type).filter(Boolean))].sort(), [hosts])

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return hosts.filter((h) => {
      // 'not-online' (every host that is not online or active) is what Daily's
      // "Hosts Not Online" linked to until 2026-11-10; it now links to
      // 'offline'. Kept so old links still work.
      if (statusFilter === 'not-online') {
        if (statusBucket(h.status) === 'active') return false
      } else if (statusFilter && statusBucket(h.status) !== statusFilter) return false
      if (type && h.type !== type) return false
      if (!q) return true
      return [h.name, h.ip, h.status, h.type].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
      // The word on screen, so the column is measured for what it shows.
    }).map((h) => ({ ...h, word: hostWord(h.status) }))
  }, [hosts, filter, type, statusFilter])

  const feedDead = hostsStatus === 'error' && hosts.length === 0
  const total = totalHosts ?? hosts.length

  // A filtered address lands on this table, once per filter, when its answer
  // is in. The refresh must not pull the page back here.
  // A saved layout can hide this panel, and it arrives after the first render,
  // so the landing is redone if the answer changes. Once a filter has opened
  // the hosts, they stay for this visit, so Show all really shows all of them.
  // Nothing here writes to the saved layout.
  const grid = useGridLayout()
  const panelHidden = !!grid?.hidden?.includes(panelId)
  const [keepShown, setKeepShown] = shown
  useEffect(() => {
    if (!panelHidden) setKeepShown(false)
    else if (statusFilter) setKeepShown(true)
  }, [panelHidden, statusFilter, setKeepShown])
  const offPage = panelHidden && (!!statusFilter || keepShown)
  const landingRef = useRef(null)
  useEffect(() => {
    if (!statusFilter) { landedOn.current = null; return }
    const spot = `${statusFilter}|${offPage}`
    if (loading || landedOn.current === spot) return
    landedOn.current = spot
    if (!offPage) { jumpToPanel(panelId); return }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    landingRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    landingRef.current?.focus({ preventScroll: true })
  }, [statusFilter, offPage, loading, panelId, landedOn])
  const statusWord = statusFilter === 'offline' ? 'not online' : String(statusFilter).replace('-', ' ')
  const partialHosts = totalHosts != null && totalHosts !== hosts.length
  const filterLine = feedDead
    ? `Hosts could not be loaded, so it is not known which are ${statusWord}.`
    : filtered.length === 0
      ? `No ${partialHosts ? 'loaded ' : ''}hosts are ${statusWord}.`
      : `Showing ${filtered.length.toLocaleString()} ${filtered.length === 1 ? 'host' : 'hosts'} ${statusWord}${partialHosts ? ` of ${hosts.length.toLocaleString()} loaded` : ''}.`
  // A dead read knows no counts. "0 hosts" is a claim about the estate; "—" is
  // the truth, which is that nothing came back to count.
  const countLabel = feedDead
    ? '— hosts'
    : filtered.length === hosts.length
      ? (totalHosts != null && totalHosts !== hosts.length
          ? `${hosts.length.toLocaleString()} loaded of ${total.toLocaleString()} hosts`
          : countOf(hosts.length, 'host'))
      : `${filtered.length.toLocaleString()} of ${hosts.length.toLocaleString()} loaded (${total.toLocaleString()} total)`

  const controls = (
    <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          <span className="text-note text-muted">{countLabel}</span>
          <TextInput {...MACHINE_TEXT}
            aria-label="Search name or IP"
            placeholder="Search name, IP…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className={`${FIELD_CLS} w-[170px] max-w-full`}
          />
          <Select
            aria-label="Filter by type"
            value={type}
            onChange={(e) => setType(e.target.value)}
            className={`${FIELD_CLS} max-w-full`}
          >
            <option value="">All types</option>
            {types.map((t) => (
              <option key={t} value={t}>{hostType(t)}</option>
            ))}
          </Select>
        </div>
  )
  const body = (
    <>
      <Stale text={stale} />
      {statusFilter && !loading && (
        <div className="flex flex-wrap items-center justify-between gap-2 mt-1" data-host-filter-line="">
          <span role="status" className="text-copy text-txt min-w-0">{filterLine}</span>
          <button type="button" onClick={() => { location.hash = 'infra' }} className={`text-copy font-medium text-link px-2 py-1 rounded-control cursor-pointer outline-none ${FOCUS_RING}`}>
            Show all
          </button>
        </div>
      )}
      {loading ? (
        <Skeleton h={220} />
      ) : feedDead ? (
        <FeedUnavailable label="Couldn't load Host Inventory" reason={COULD_NOT_READ} />
      ) : hosts.length === 0 ? (
        <Empty>No hosts found</Empty>
      ) : filtered.length === 0 ? (
        <Empty>no hosts match</Empty>
      ) : (
        <div className="mt-2.5">
          <DataTable
            rows={filtered}
            columns={HOST_COLUMNS}
            maxHeight={420}
            rowCap={150}
            stickyHeader
            rowKey={(h, i) => `${h.name}|${h.ip}|${i}`}
            onRowClick={canOpen ? (h) => { if (h.ophid) setConfigHost(h) } : undefined}
          />
        </div>
      )}
      {configHost && <HostConfigViewer host={configHost} onClose={() => setConfigHost(null)} />}
    </>
  )

  // The hidden Card stays mounted beside this: it renders nothing, and it is
  // what keeps the panel's name on the grid's bring-it-back strip.
  return (
    <>
      {offPage && (
        <section ref={landingRef} tabIndex={-1} aria-label="Host Inventory, filtered" data-hosts-landing="" className={`col-span-full bg-card border border-card-border rounded-surface p-[var(--sp-card-pad)] scroll-mt-[72px] outline-none ${FOCUS_RING}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-copy font-semibold text-txt">Host Inventory</h2>
            {controls}
          </div>
          {body}
        </section>
      )}
      <Card
        span={4}
        panelId={panelId}
        // Same shape as Dns.jsx's zone table: the heading turns into a React node
        // while a status filter is on, so the popup's row for this panel flipped
        // between "Host Inventory" and the raw "infra-host-inventory" depending
        // on how the tab had been drilled into.
        panelName="Host Inventory"
        title={
          statusFilter ? (
            <span className="inline-flex items-center gap-2">
              Host Inventory
              {/* A <span onClick> with no role, no tabIndex and no key handler:
                  the only way to clear the status filter was a mouse. A real
                  <button> is the whole fix — it brings the role, the tab stop and
                  Enter/Space with it, and the ✕ stops being the accessible name. */}
              <button
                type="button"
                onClick={() => { location.hash = 'infra' }}
                // NOT aria-label. The panel chrome's About/Hide/Move buttons are
                // aria-labelledby the panel TITLE, and this button is inside it,
                // so an aria-label here is hoisted into all three of their
                // accessible names: measured, "Hide Host Inventory" became "Hide
                // Host Inventory Clear the offline status filter". The visible
                // text is the name instead, and `title` carries the verb.
                title="Clear this filter"
                className={`text-note font-medium px-2 py-0.5 rounded-full cursor-pointer outline-none ${FOCUS_RING}`}
                style={{ background: theme.pillNeutralBg, color: theme.pillNeutralFg }}
              >
                status: {statusFilter.replace('-', ' ')} <span aria-hidden="true">✕</span>
              </button>
            </span>
          ) : 'Host Inventory'
        }
        right={controls}
      >
        {body}
      </Card>
    </>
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
function ServiceHealth({ panelId, feed, asked, shown, landedOn }) {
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

  // A link to this panel lands here once, when the answer is in, so a refresh
  // never pulls the page back. A panel a saved layout hid is shown for this
  // visit, as Host Inventory is; nothing here writes to the saved layout.
  const panelHidden = !!useGridLayout()?.hidden?.includes(panelId)
  const [keepShown, setKeepShown] = shown
  useEffect(() => {
    if (!panelHidden) setKeepShown(false)
    else if (asked) setKeepShown(true)
  }, [panelHidden, asked, setKeepShown])
  const offPage = panelHidden && (!!asked || keepShown)
  const landingRef = useRef(null)
  const ready = settled(feed)
  useEffect(() => {
    if (!asked || !ready) return
    const was = landedOn.current
    if (was?.asked === asked && was.offPage === offPage) return
    landedOn.current = { asked, offPage }
    if (!offPage) { jumpToPanel(panelId); return }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    landingRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    landingRef.current?.focus({ preventScroll: true })
  }, [asked, ready, offPage, panelId, landedOn])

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
    <>
      {offPage && (
        <section ref={landingRef} tabIndex={-1} aria-label="Service Health" data-services-landing="" className={`col-span-full bg-card border border-card-border rounded-surface p-[var(--sp-card-pad)] scroll-mt-[72px] outline-none ${FOCUS_RING}`}>
          <h2 className="text-copy font-semibold text-txt">Service Health</h2>
          {body}
        </section>
      )}
      <Card panelId={panelId} span={2} title="Service Health" note="deployed services">{body}</Card>
    </>
  )
}
