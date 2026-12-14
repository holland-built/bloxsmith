import { hostBuckets, subnetBands } from '../lib/inventoryCharts.js'
import { dnsQueryRows, dnsVolumeRows, threatDays, trafficTotal } from '../lib/trafficCharts.js'
import { reading as dnsReading } from '../lib/dnsCompare.js'
import { fmtShortDay } from '../lib/chartFormat.js'
import { sliceState } from '../lib/data.js'
import { dataVia, mergeVia } from '../lib/via.js'
import AboutPage from '../components/AboutPage.jsx'
import StatusDot from '../components/ax/StatusDot.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { inboxRows } from '../lib/inboxRows.js'
import { SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { healthMetric } from '../lib/dnsHealth.js'
import { Card, CardGrid, Empty, FeedUnavailable, Skeleton, useChartTheme } from '../components/ui.jsx'
import Chart, { ChartLoading } from '../components/Chart.jsx'
import { chartType } from '../charts/chartList.js'
import { DataTable } from '../components/DataTable.jsx'
import { countedOf, sampleSince } from '../lib/sampleCount.js'
import { statusBucket } from '../lib/statusBucket.js'
import { useSavedChartPanels } from '../components/useSavedChartPanels.jsx'
import Tip from '../components/Tip.jsx'
import Briefing from './overview/Briefing.jsx'
import { FoldMark } from './overview/Evidence.jsx'
import KeyNumbers from './overview/KeyNumbers.jsx'
import LicenceUse from './overview/LicenceUse.jsx'
import { DNS_FAILED_REVIEW, dnsTrend, nearlyFullCount, openProblems, sourceState, uncheckedServices, vsWords, worst } from './overview/model.js'
import './Overview.css'
import { formatDay, formatTime } from '../lib/dates.js'
import { noun } from '../lib/plainWords.js'
import { SEV_WORD } from '../lib/severity.js'
import { useUpdate } from '../lib/updateState.js'
import { useView } from '../lib/view.js'

// What needs action leads, beside the evidence for the picked line; the day's
// facts and the services follow, then the panels, the key numbers first.

// Draws its children once the box is within 400px of the screen, or once the
// browser is idle after the first draw, whichever comes first, with ChartLoading
// of the same height until then. Chart loads its drawings lazily, so the
// briefing can render before the chart library is ready.
// It still loads on every visit, just after the page has drawn: a placeholder
// that waited for a scroll would sit there saying "Loading…" about something
// that is not loading, which is what readers and the page checks would hear.
// Without IntersectionObserver it draws at once.
function WhenNear({ h, children }) {
  const ref = useRef(null)
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (near) return undefined
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setNear(true)
    }, { rootMargin: '400px 0px' })
    io.observe(ref.current)
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(() => setNear(true), { timeout: 2000 })
      : setTimeout(() => setNear(true), 1000)
    return () => {
      io.disconnect()
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle)
      else clearTimeout(idle)
    }
  }, [near])
  return near ? children : <div ref={ref} style={{ height: h }}><ChartLoading type="timeBars" /></div>
}

const DAY_S = 86400
const n0 = (v) => (typeof v === 'number' ? v.toLocaleString() : '—')
const seenDay = (t) => new Date(t * 1000).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
const TONE_WORD = { crit: 'Critical', warn: 'Warning', note: 'Note', ok: 'Healthy', neutral: 'Unknown' }

// Which board row an issue from lib/inboxRows.js belongs to, by key.
// An incident about subnets goes to IPAM whatever its key, so the IPAM tile
// and row agree. Anything that matches none of them goes to "Other", so a new
// kind of incident is shown somewhere instead of silently dropped.
const ROW_OF = [['dns', 'DNS'], ['dhcp', 'DHCP'], ['subnet', 'IPAM'], ['hosts', 'Hosts'], ['security', 'Security']]
const rowOf = (r) => (r.entity === 'subnet' ? 'IPAM' : (ROW_OF.find(([p]) => String(r.key).startsWith(p)) ?? [null, 'Other'])[1])

export default function Overview() {
  const savedCharts = useSavedChartPanels('overview')
  const licenses = useApi('/api/csp/license-alerts', { poll: 30000 })
  const dns = useApi('/api/csp/dns-qps', { poll: 30000 })
  // Answer time and success share over the last 24 hours, shown under the DNS
  // chart. Read once a minute: a day's average barely moves in 30 seconds.
  const health = useApi('/api/csp/dns-health', { poll: 60000, waitForRefetch: true })
  // The whole last 24 hours counted on the server, not the newest 500 rows.
  const audit = useApi('/api/csp-audit-count', { poll: 60000, coldMs: SLOW_COLD_TIMEOUT_MS })
  const board = useBoard(dns, health, licenses, audit)
  const threats = useApi('/api/csp/threats', { poll: 30000 })
  const analytics = useApi('/api/dns-analytics', { poll: 30000 })

  return (
    <div className="w-full px-6 py-5">
      <Briefing board={board} services={tiles(board)} licenses={licenses} audit={audit} updated={<Updated board={board} />} details={<ServiceBoard board={board} services={tiles(board)} />} />
      <Panels>
        <CardGrid layoutKey="overview">
          <KeyNumbers panelId="overview-key-numbers" board={board} services={tiles(board)} dns={dns} threats={threats} />
          <DnsHero panelId="dns-hero" dns={dns} health={health} />
          <OverviewHosts panelId="overview-hosts" inventory={board.inventory} />
          <OverviewSubnets panelId="overview-subnets" inventory={board.inventory} />
          <ThreatLookups panelId="overview-threat-lookups" threats={threats} />
          <DnsDays panelId="overview-dns-days" analytics={analytics} />
          <ServiceHistory panelId="overview-services" board={board} />
          <LicenseInventory panelId="license-inventory" licenses={licenses} />
          <LicenceUse panelId="licence-use" />
          {savedCharts}
        </CardGrid>
      </Panels>
      <AboutPage page="Overview" />
    </div>
  )
}

// The panels are always on the page in Advanced. Novice keeps them behind one
// name, closed on arrival. They are drawn either way, so opening them or
// switching asks Infoblox for nothing, and panels on screen stay there.
function Panels({ children }) {
  const advanced = useView() === 'advanced'
  const [open, setOpen] = useState(advanced)
  if (advanced && !open) setOpen(true)
  return (
    <section className="ov-charts" aria-labelledby="ov-charts-title">
      <h2 id="ov-charts-title">
        {advanced ? 'Panels' : <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="ov-panels">Charts, licenses and saved panels<FoldMark /></button>}
      </h2>
      <div id="ov-panels" hidden={!open}>{children}</div>
    </section>
  )
}

// ---------- the board's data ----------

// The threat events to show. The server answers 200 with availability "error"
// when Infoblox refuses them, and that keeps the last good reading, as a failed
// request does. A good reading never outlives its account.
function useLastGood(feed) {
  const good = useRef(null)
  const [dropped, setDropped] = useState(null)
  if (feed.data?.availability === 'ok') good.current = feed.data
  else if (feed.data?.availability !== 'error') good.current = null
  useEffect(() => {
    const drop = () => setDropped(good.current)
    window.addEventListener('bx:tenant-changed', drop)
    return () => window.removeEventListener('bx:tenant-changed', drop)
  }, [])
  if (feed.data?.availability === 'ok') return feed.data
  return good.current === dropped ? null : good.current
}

function useBoard(dns, dnsHealth, licenses, audit) {
  // The other half of the pair described in ConnStatus.jsx: the header's
  // status dot polls this same url, and whichever asks second adopts the
  // first's result instead of fetching 294KB again.
  const data = useApi('/api/data', { poll: 30000, adoptIfFresherThan: 2000, waitForRefetch: true })
  // Each is retried from its own line in the list, which waits for the answer.
  const sec = useApi('/api/hub/security', { poll: 30000, waitForRefetch: true })
  const inc = useApi('/api/incidents', { poll: 60000, waitForRefetch: true })
  const health = useApi('/api/hub/health', { poll: 30000, waitForRefetch: true })
  const sitelists = useApi('/api/lists/proposals', { poll: 3600000, waitForRefetch: true })

  const totals = data.data?._totals ?? {}
  const meta = data.data?._meta ?? {}
  // A failed /api/data has no payload at all, so every slice would read as
  // [] — "you have none" over a dead backend. Requested but missing is an
  // error, never an empty estate (the rule lib/data.js gives the other tabs).
  const feedDown = !data.loading && (data.data == null)
  const sliceOk = (name) => !data.loading && !feedDown && meta[name] !== 'error'
  const hosts = data.data?.hosts ?? []
  const subnets = data.data?.subnets ?? []
  const leases = data.data?.leases ?? []

  const events = useLastGood(sec)
  const secOk = !sec.loading && !!events
  const secCounts = secOk ? { critical: events.counts?.critical ?? 0, high: events.counts?.high ?? 0, note: events.truncated ? `in the latest ${n0(countedOf(events))} events` : events.complete === true ? 'last hour' : '' } : null
  const incOk = !inc.loading && (!inc.error || !!inc.data) && Array.isArray(inc.data?.incidents)
  const incidents = incOk ? inc.data.incidents : []
  const firstSeen = Object.fromEntries(incidents.map((i) => [i.key || i.category, i.first_detected_at]))
  const now = Date.now() / 1000
  const issues = inboxRows({ hosts: sliceOk('hosts') ? hosts : undefined, incidents, signals: inc.data?.signals, sec: secCounts, sitelists: sitelists.data?.proposals }).map((r) => {
    const t = firstSeen[r.key]
    return { ...r, seen: typeof t === 'number' ? t : null, fresh: typeof t === 'number' && now - t < DAY_S }
  })
  // A subnet incident counts from its own cut-off (70% for the app's own
  // signal), while the IPAM tile counts 90% or more. Both numbers go on the
  // line itself, so the two never read as a contradiction (GUI audit A4).
  if (typeof totals.subnetsCrit === 'number') {
    for (const full of issues.filter((r) => r.key === 'subnet-utilization' || r.entity === 'subnet')) {
      const at90 = totals.subnetsCrit ? `${n0(totals.subnetsCrit)} ${totals.subnetsCrit === 1 ? 'is' : 'are'} 90% full or more` : 'none at 90% yet'
      full.title = `${full.title}; ${at90}`
    }
  }

  const svcRows = health.loading || (health.error && !health.data) || !Array.isArray(health.data) ? [] : health.data
  const svc = Object.fromEntries(svcRows.map((s) => [s.name, s]))
  const svcState = (name) => (health.loading ? { loading: true } : health.error && !health.data ? { failed: true } : svc[name] ?? null)

  const rows = dns.data?.rows ?? []
  const dnsOk = !dns.loading && (!dns.error || !!dns.data) && dns.data?.status !== 'error'
  const qps = dnsOk && rows.length ? dnsReading(rows[rows.length - 1].avg_value) : null
  const offline = sliceOk('hosts') ? hosts.filter((h) => statusBucket(h.status) === 'offline').length : null
  const activeLeases = sliceOk('leases') ? leases.filter((l) => l.state === 'active').length : null
  const crit = sliceOk('subnets') && typeof totals.subnetsCrit === 'number' ? totals.subnetsCrit : null
  const secBad = secOk ? (events.counts?.critical ?? 0) + (events.counts?.high ?? 0) : null
  const since = secOk ? sampleSince(events) : null

  // Each measure carries the scope it was counted over, and a feed that failed
  // says so instead of showing a number or a dash that reads as zero.
  const m = (ok, loading, text) => (loading ? 'Loading…' : ok ? text : 'Not checked')
  // A source that answered with only part of the picture. Its rows are real,
  // but anything it did not reach could be down, so it can never support
  // "healthy". Only the server's own "ok" counts as a full read.
  const notFull = (s) => !!s && !s.loading && !s.failed && s.availability !== 'ok'
  const hostsPartial = sliceOk('hosts') && typeof totals.hosts === 'number' && hosts.length < totals.hosts
  const hostsShort = hostsPartial || (sliceOk('hosts') && typeof totals.hosts !== 'number')
  const issuesFor = (name) => issues.filter((r) => rowOf(r) === name)
  const board = [
    { name: 'DNS', href: '#dns', state: svcState('DNS'), partial: notFull(svcState('DNS')), trend: dnsOk ? rows : null, n: qps, failShare: failedShare(dnsHealth),
      measure: m(dnsOk, dns.loading, `${qps === null ? '—' : qps >= 100 ? Math.round(qps).toLocaleString() : qps.toFixed(1)} queries/s`), scope: dnsOk ? 'hourly average, last hour' : '' },
    { name: 'DHCP', href: '#network?focus=leases', state: svcState('DHCP'), partial: notFull(svcState('DHCP')), n: activeLeases, of: sliceOk('leases') ? leases.length : null,
      measure: m(sliceOk('leases'), data.loading, `${n0(activeLeases)} active ${noun(activeLeases, 'lease')}`), scope: sliceOk('leases') ? `of ${n0(leases.length)} ${noun(leases.length, 'lease')} loaded` : '' },
    { name: 'IPAM', href: '#network?minUtil=90&links=1', state: null, partial: totals.degraded === true, n: crit, nearlyFull: nearlyFullCount(subnets), of: typeof totals.subnets === 'number' ? totals.subnets : null,
      measure: m(crit !== null, data.loading, `${n0(crit)} of ${n0(totals.subnets)} ${noun(totals.subnets, 'network')} 90% full or more`),
      scope: crit !== null && typeof totals.subnetsWarn === 'number' ? `${n0(totals.subnetsWarn - crit)} more at 70–89% · all networks` : '' },
    { name: 'Hosts', href: '#infra?status=offline', state: null, partial: hostsShort, n: offline, of: sliceOk('hosts') ? hosts.length : null,
      measure: m(offline !== null, data.loading, `${n0(offline)} of ${n0(hosts.length)} not online`),
      scope: offline !== null ? (typeof totals.hosts === 'number' && hosts.length >= totals.hosts ? 'all hosts' : `${n0(hosts.length)} loaded of ${n0(totals.hosts)}`) : '' },
    { name: 'Security', href: '#security', state: svcState('Security'), partial: notFull(svcState('Security')) || (secOk && events.truncated === true), n: secBad,
      measure: m(secOk, sec.loading, `${n0(secBad)} critical or high events`),
      scope: secOk && events.truncated ? `in the latest ${n0(countedOf(events))} events${since ? `, since ${since}` : ''}` : secOk ? (events.complete === true ? 'last hour' : 'whole window') : '' },
  ].map((b) => ({ ...b, issues: issuesFor(b.name) }))
  const other = issuesFor('Other')
  if (other.length) board.push({ name: 'Other', href: '#incidents', state: null, measure: '', scope: '', issues: other })

  // The time the inventory payload arrived, not the time of this render: a
  // render caused by another feed must not make old inventory look fresh.
  const fetchedAt = useMemo(() => (data.data ? new Date() : null), [data.data])
  // The same for the threat events, which can be read while the Security service check is not.
  // A live time, because an identical reply draws nothing new but was still a read.
  const security = { readAtRef: secOk ? sec.readAtRef : null, failed: !sec.loading && !secOk, stale: secOk && (!!sec.error || events !== sec.data), retry: () => sec.refetch() }
  // The server's own mark: it answered with an earlier copy, however new the reply is.
  const older = totals.stale === true
  const coverage = [
    data.loading && !data.data && 'Checking inventory…',
    feedDown && 'The inventory could not be read',
    fetchedAt && (older ? 'Inventory is an earlier copy' : `Inventory fetched ${formatTime(fetchedAt)}`),
    typeof totals.subnets === 'number' && `networks: ${n0(subnets.length)} of ${n0(totals.subnets)} loaded`,
    typeof totals.hosts === 'number' && `hosts: ${n0(hosts.length)} of ${n0(totals.hosts)} loaded`,
    svcRows.some((s) => s.availability === 'partial') && 'services: partial list (500-row limit)',
    totals.degraded && 'some whole-network counts could not be fetched this cycle',
  ].filter(Boolean).join(' · ')

  // "none" is only said when the feeds that would have reported an issue
  // answered. Otherwise the row says its issues were not checked.
  // 'loading' while the feed is still on its way, so a slow first load never
  // reads as a failure.
  const checked = (loading, ok) => (loading ? 'loading' : ok)
  // signals_degraded: a feed the incidents are built from failed, so an empty
  // list proves nothing. The incidents it did find are still shown.
  const incChecked = checked(inc.loading, incOk && inc.data.signals_degraded !== true)
  // Events kept from before a failed check still count what they found, but they
  // cannot say nothing is wrong now.
  const issuesChecked = { DNS: incChecked, DHCP: incChecked, IPAM: incChecked, Hosts: checked(data.loading, sliceOk('hosts')), Security: checked(sec.loading, secOk && !security.stale), Other: incChecked }
  // A clear Security row over a truncated sample is only clear for that sample.
  // Likewise a clear Hosts row over part of the hosts is only clear for those.
  const noneLabel = {
    Security: secOk && events.truncated ? `none in the latest ${n0(countedOf(events))} events` : null,
    Hosts: hostsPartial ? `none among the ${n0(hosts.length)} loaded` : null,
  }
  // Whether the briefing may say no issue is new: every source answered, in
  // full. A partial service list or a sampled feed could be hiding one.
  const reading = health.loading || sitelists.loading || Object.values(issuesChecked).includes('loading')
  const stale = older || [data, sec, inc, health, sitelists, dns, dnsHealth, licenses, audit].some((feed) => !!feed.error && !!feed.data && !feed.loading)
  // The pill's time is when the inventory arrived, so it can only date a failure of the inventory itself.
  const inventoryStale = older || (!!data.error && !!data.data && !data.loading)
  // Every read the list of problems is worked out from, by the name a person
  // would give it, and what is missing without it.
  const slices = ['hosts', 'subnets', 'leases'].filter((name) => data.data && sliceState(data.data, name).status === 'error')
  const badHealth = !Array.isArray(health.data) || (health.data.length > 0 && health.data.every((s) => s.availability === 'error'))
  const servfail = healthMetric(dnsHealth, 'servfail')
  // No failure share is fine where no lookups are made. Beside arriving
  // queries, or when those could not be read, something is missing.
  const noShare = servfail.state === 'empty'
  const quietDns = dnsOk && !rows.some((r) => dnsReading(r.avg_value) > 0)
  const sources = [
    { id: 'inventory', title: 'Inventory', feed: data, bad: slices.length === 3, stale: older, older,
      without: 'Hosts, networks and leases cannot be checked. Bloxsmith tries again every 30 seconds.',
      partial: slices.length > 0 && slices, kept: data.data ? `${n0(hosts.length)} ${noun(hosts.length, 'host')} and ${n0(subnets.length)} ${noun(subnets.length, 'network')}` : '' },
    { id: 'security', title: 'Security', feed: sec, bad: !secOk, reason: sec.data?.availability === 'error' ? sec.data.reason : '', stale: security.stale, partial: secOk && events.complete === false,
      without: 'Security events are not checked.' },
    { id: 'health', title: 'Service health', feed: health, bad: badHealth, reason: badHealth ? health.data?.[0]?.reason : '',
      without: 'Whether the DNS, DHCP and Security services are running is not known.', kept: svcRows.map((s) => `${s.name} ${s.statusLabel || s.status || 'unknown'}`).join(', ') },
    { id: 'incidents', title: 'Incidents', feed: inc, bad: !Array.isArray(inc.data?.incidents), without: 'DNS, DHCP and network problems may be missing from this list.',
      partial: (inc.data?.signals_degraded === true || inc.data?.signals_truncated === true) && ['some of its readings'], kept: `${n0(incidents.length)} ${noun(incidents.length, 'incident')}` },
    { id: 'lists', title: 'Website list changes', feed: sitelists, bad: !Array.isArray(sitelists.data?.proposals), without: 'A change waiting for your approval may be missing.',
      kept: `${n0(sitelists.data?.proposals?.length)} waiting` },
    { id: 'lookups', title: 'DNS answers', feed: dnsHealth, bad: servfail.state === 'error', without: 'The share of failed lookups is not known.',
      kept: servfail.state === 'ok' ? `${servfail.text} failed` : '', none: noShare,
      partial: noShare && !dns.loading && !quietDns && ['the share of failed lookups'] },
  ].map((s) => ({ ...s, state: s.none && dns.loading ? 'loading' : sourceState(s) }))
  const allRead = (!health.error || !!health.data) && (!sitelists.error || !!sitelists.data) && [...HAS_HEALTH].every((name) => svc[name]?.availability === 'ok')
    && Object.values(issuesChecked).every((c) => c === true) && !board.some((b) => b.partial)
  return { board, older, coverage, issuesChecked, sources, data: data.data, events, proposals: sitelists.data?.proposals,
    lookups: HEALTH_LINE.map(([key, label]) => [label, shown(healthMetric(dnsHealth, key))]), noneLabel, feedDown, fetchedAt, security, allRead, reading, stale: stale || security.stale, inventoryStale,
    // Every read the service states and issues are worked out from.
    via: mergeVia([health.via, inc.via, sec.via, dnsHealth.via, dataVia(data.via, 'hosts', 'subnets')]),
    healthStale: !!health.error && !!health.data && !health.loading,
    inventory: { via: data.via, hosts, subnets, zones: sliceState(data.data, 'zones').rows, totals, readAtRef: data.readAtRef, loading: data.loading, stale: inventoryStale, older,
      hostsStatus: sliceState(data.data, 'hosts').status, subnetsStatus: sliceState(data.data, 'subnets').status },
  }
}

// ---------- service verdicts and board ----------
// DNS, DHCP and Security have their own health check. IPAM and Hosts do not, so
// for those two the inventory and the incidents feed are the whole answer.
const HAS_HEALTH = new Set(['DNS', 'DHCP', 'Security'])
const fmt = (v, d = 0) => (typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: d }) : '—')

// The share of DNS lookups that failed outright (SERVFAIL) over 24 hours,
// from /api/csp/dns-health, or null when it was not read. At or above
// DNS_FAILED_REVIEW percent the DNS tile says Review.
function failedShare(feed) {
  const m = healthMetric(feed, 'servfail')
  return m.state === 'ok' ? m.value : null
}

// A service's state in one word. "Healthy" only when every feed that would
// have reported a problem answered; a failed, missing or unknown check is
// "Not checked", never good news.
function verdict(b, checked) {
  if (!b) return { word: 'Not checked', sev: 'none' }
  if (b.measure === 'Loading…' || checked === 'loading' || b.state?.loading) return { word: 'Checking', sev: 'none' }
  const w = worst(b.issues)
  const st = b.state?.status
  if (w === 'crit' || st === 'crit') return { word: SEV_WORD.crit, sev: 'crit' }
  if (w === 'warn' || st === 'warn') return { word: SEV_WORD.warn, sev: 'warn' }
  // Subnets 90% full are worth a look even before an incident is raised, so
  // the tile never says Healthy beside a count of them.
  if (b.name === 'IPAM' && (b.n > 0 || b.nearlyFull)) return { word: SEV_WORD.warn, sev: 'warn' }
  // Likewise DNS when a real share of lookups failed outright, whatever the
  // service check says (Codex review of GUI audit R3-A1: 100% failed still
  // read Healthy). "Name not found" is left out: it is normal.
  if (b.name === 'DNS' && b.failShare >= DNS_FAILED_REVIEW) return { word: SEV_WORD.warn, sev: 'warn' }
  // IPAM and Hosts have only the inventory to go by.
  if (b.measure === 'Not checked' && !HAS_HEALTH.has(b.name)) return { word: 'Not checked', sev: 'none' }
  if (checked !== true || b.state?.failed) return { word: 'Not checked', sev: 'none' }
  if (HAS_HEALTH.has(b.name) && st !== 'ok') return { word: 'Not checked', sev: 'none' }
  if (b.partial) return { word: 'Partly checked', sev: 'none' }
  return { word: 'Healthy', sev: 'ok' }
}

// The same service verdicts feed the briefing, headline strip and history.
function tiles(board) {
  return ['DNS', 'DHCP', 'IPAM', 'Hosts', 'Security'].map(name => {
    const b = board.board.find(row => row.name === name)
    const checked = board.issuesChecked[name]
    return { name, b, checked, v: verdict(b, checked) }
  })
}

// Fourteen days would need a daily history Bloxsmith does not keep. What it
// does know is the day each open issue was first seen, so a day is coloured
// only when an issue open now was already open then; every other past day is
// an outline ("no record"), never a green day. Today also takes the service's
// own state, and is green only when the row is Healthy.
// A day's severity in words, so a tile never relies on its colour alone.
const DAY_WORD = { warn: 'Review, ', crit: 'Needs action, ', ok: 'OK, ', none: 'No record, ' }

function Strip({ issues, state, v, days = 10 }) {
  const now = Date.now() / 1000
  // Local midnights by calendar date, so a daylight-saving change never
  // skips or doubles a day.
  const midnight = (back) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime() / 1000 }
  const cells = Array.from({ length: days }, (_, i) => {
    const start = midnight(days - 1 - i)
    const end = midnight(days - 2 - i)
    const today = i === days - 1
    const open = issues.filter((r) => (r.seen ?? now) < end)
    let sev = worst(open)
    if (sev === 'note') sev = null
    if (today) sev = v.sev === 'none' ? sev : v.sev
    return { start, sev, n: open.length, today }
  })
  return (
    <div className="ov-strip">
      {cells.map((c) => (
        <Tip key={c.start} className={`ov-day ${c.sev ?? 'none'}`}
          tip={c.sev == null ? `${seenDay(c.start)}: nothing on record` : `${DAY_WORD[c.sev] ?? ''}${seenDay(c.start)}: ${c.n ? `${c.n} open` : 'nothing open'}${c.today && state?.meta ? ` · ${state.meta}` : ''}`}>
          <span className="sr-only">{DAY_WORD[c.sev ?? 'none']}{seenDay(c.start)}</span>
        </Tip>
      ))}
    </div>
  )
}

// An issue as a pill: its title on screen; severity, age and detail in the tip.
// A standing issue (first seen more than a day ago) is drawn hollow, so old
// debt does not shout like a new outage. "Ask AI" shows on the row under the
// pointer or with focus, always on touch screens (owner, 2026-11-09), and so
// does "Open".
function Issue({ r }) {
  const tip = `${TONE_WORD[r.sev]}${r.fresh ? ', new' : ''}: ${r.title}${r.sub ? ` — ${r.sub}` : ''} · ${r.seen ? `open since ${seenDay(r.seen)}` : 'first seen not tracked'}`
  return (
    <li data-inbox-row={r.key} className="ov-issue">
      {/* The pill is not a link, so tapping it opens its tip instead of
          leaving the page. "Open" beside it goes to where it is fixed. */}
      <Tip tip={tip} className={`ov-flag ${r.sev}${r.fresh || r.health ? '' : ' standing'}`}>
        <span aria-hidden="true" className={`ov-dot ${r.sev}`} />
        {r.title}
      </Tip>
      <a href={r.href} aria-label={`Open: ${r.title}`} className="ov-act ov-ask">Open</a>
      {r.ask && <a href={`#ai?q=${encodeURIComponent(r.ask)}`} aria-label={`Ask the AI: ${r.ask}`} className="ov-act ov-ask">Ask AI</a>}
    </li>
  )
}

function IssueList({ b, checked, none }) {
  const open = openProblems(b)
  if (open.length) return <ul className="ov-issues">{open.map((r) => <Issue key={r.key} r={r} />)}</ul>
  return <span className="ov-muted">{checked === 'loading' ? 'Checking…' : checked ? none || 'No open issues' : 'Not checked'}</span>
}

// The board can be folded to one line of counts, so the charts below come up
// to the top (owner, 2026-11-09). The choice is kept in this browser only.
const BOARD_KEY = 'bloxsmith.overview.boardHidden'

/** True or false once somebody has chosen; null until then. */
function readHidden() {
  try {
    const saved = localStorage.getItem(BOARD_KEY)
    return saved === null ? null : saved === '1'
  } catch {
    return null
  }
}

// "DNS 1 warning, 1 note · IPAM 1 critical", or "no open issues". It never
// claims "no open issues" while a feed is still loading or failed to load,
// the same rule the open board follows.
function boardSummary(rows, checked, unchecked) {
  const parts = rows
    .map((b) => {
      const n = (sev) => openProblems(b).filter((r) => r.sev === sev).length
      const words = [['crit', 'critical'], ['warn', 'warning'], ['note', 'note']]
        .filter(([sev]) => n(sev))
        .map(([sev, w]) => `${n(sev)} ${w}${n(sev) > 1 && sev !== 'crit' ? 's' : ''}`)
      return words.length ? `${b.name} ${words.join(', ')}` : null
    })
    .filter(Boolean)
  const states = rows.map((b) => checked[b.name])
  const tail = states.some((c) => !c) || unchecked.length ? 'some items not checked' : states.includes('loading') ? 'still checking' : null
  if (!parts.length) return tail ? `none found yet, ${tail}` : 'no open issues'
  return tail ? `${parts.join(' · ')} · ${tail}` : parts.join(' · ')
}

function ServiceBoard({ board, services }) {
  const view = useView()
  // Set when the page opens: switching view never changes a page already open.
  const [hidden, setHidden] = useState(() => readHidden() ?? view === 'novice')
  const toggle = () => {
    const next = !hidden
    setHidden(next)
    try {
      localStorage.setItem(BOARD_KEY, next ? '1' : '0')
    } catch {
      // Storage off: the choice lasts until the page reloads.
    }
  }
  return (
    <section className="br-fold" aria-labelledby="ov-board">
      <h2 id="ov-board"><button type="button" onClick={toggle} aria-expanded={!hidden} aria-controls="ov-board-table">Service details<FoldMark /></button></h2>
      {hidden && <p className="br-fold-line" data-board-summary="">{boardSummary(board.board, board.issuesChecked, uncheckedServices(services))}</p>}
      <div id="ov-board-table" hidden={hidden} role="region" aria-label="Service board" tabIndex={0} className="ov-board-box">
        <table role="table" className="ov-board" data-board="">
          <thead role="rowgroup" className="ov-board-head">
            <tr role="row"><th role="columnheader" scope="col"><span className="sr-only">Service</span></th><th role="columnheader" scope="col"><span className="sr-only">Open issues</span></th></tr>
          </thead>
          <tbody role="rowgroup">
            {board.board.map((b) => {
              return (
                <tr role="row" key={b.name} data-board-row={b.name}>
                  <th role="rowheader" scope="row"><a href={b.href}>{b.name}</a></th>
                  <td role="cell" className="ov-mid"><IssueList b={b} checked={board.issuesChecked[b.name]} none={board.noneLabel[b.name]} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// "Updated 11:02 PM" from when the inventory arrived, not when the page drew.
// Its tip is the coverage line: what was loaded, and what could not be.
function appVersionLabel(info, installedVersion, checkError) {
  const current = String(info?.current || installedVersion || '').replace(/^v/, '')
  const latest = String(info?.latest || '').replace(/^v/, '')
  if (!current) return 'Version unknown'
  if (current.startsWith('dev-')) return `Version ${current} (development build)`
  if (checkError || info?.error) return `Version ${current} (latest unchecked)`
  if (info?.checkDisabled) return `Version ${current} (update check off)`
  if (info?.available && latest) return `Version ${current} (update ${latest} available)`
  if (latest === current) return `Version ${current} (latest)`
  if (latest) return `Version ${current} (latest release ${latest})`
  return `Version ${current}`
}

function Updated({ board }) {
  const { info, checkError, checkPending } = useUpdate()
  const { data: appStatus } = useApi('/api/vault/status', { poll: 30000, adoptIfFresherThan: 2000, live: true })
  const label = board.feedDown ? 'Information is unavailable' : board.older ? 'Showing an earlier copy' : board.stale ? (board.inventoryStale && board.fetchedAt ? `Couldn't refresh · ${formatTime(board.fetchedAt)}` : "Couldn't refresh") : board.fetchedAt ? `Updated ${formatTime(board.fetchedAt)}` : 'Checking…'
  const versionLabel = appVersionLabel(info, appStatus?.version, checkError || !navigator.onLine || checkPending)
  return (
    <Tip tip={board.coverage || null} className="ov-pill" data-coverage="" data-updated="">
      <StatusDot state={board.feedDown || board.stale ? 'down' : board.fetchedAt ? '' : 'wait'} />{label}
      {versionLabel && <span data-app-version="">{versionLabel}</span>}
    </Tip>
  )
}

// ---------- license inventory ----------

// Coarsens a day count into a glanceable label: whole days under ~2 years,
// otherwise months (under ~5 years) or whole years beyond that.
function formatRemaining(days) {
  if (days == null) return '—'
  const abs = Math.abs(days)
  const sign = days < 0 ? 'ago' : ''
  if (abs < 730) return `${abs.toLocaleString()}d${sign ? ' ' + sign : ''}`
  if (abs < 1825) return `~${Math.round(abs / 30.44)}mo${sign ? ' ' + sign : ''}`
  return `~${Math.round(abs / 365.25)}y${sign ? ' ' + sign : ''}`
}

function LicenseInventory({ licenses, panelId }) {
  const { COLORS } = useChartTheme()
  const rows = licenses.data?.licenses ?? []
  // Same rule as licenseSummary: a failed refresh keeps the last good list.
  const unavailable = (!!licenses.error && !licenses.data) || licenses.data?.status === 'error'

  const columns = [
    { key: 'name', label: 'Name', grow: true },
    { key: 'sku', label: 'SKU', mono: true, grow: true, priority: 'low' },
    {
      key: 'state',
      label: 'State',
      priority: 'low',
      render: (state, r) => (
        <span className="flex items-center gap-1.5">
          <span>{state || '—'}</span>
          {r._evaluation && (
            <span className="inline-block rounded-full px-2 py-0.5 text-note font-medium bg-fill-quiet text-muted">Eval</span>
          )}
        </span>
      ),
    },
    { key: 'expiry', label: 'Expiry', priority: 'low' },
    {
      key: 'remaining',
      label: 'Time left',
      align: 'right',
      sortable: true,
      // Unknown expiry sorts as +Infinity, never -Infinity: ascending order means
      // "most imminent first", so -Infinity would park unparseable rows at the top
      // as if they were the most urgent thing on the panel.
      sortAccessor: (r) => (r._days == null ? Infinity : r._days),
      render: (_v, r) => (
        <span style={r._days != null && r._days < 30 ? { color: COLORS.crit } : r._days != null && r._days < 90 ? { color: COLORS.warn } : undefined} className={r._days == null ? 'tabular-nums text-muted' : 'tabular-nums'}>
          {formatRemaining(r._days)}
        </span>
      ),
    },
    {
      key: 'quantity',
      // "QTY" not "Quantity": the auto-sizer measures header text in the cell
      // font, so it under-measures uppercase letter-spaced headers whose cells
      // are short ("1,000"). "QUANTITY" clipped to "QUAN…" even at full width.
      // Known gap — tests/table-sizing.spec.ts only asserts on body cells, so
      // it does not catch clipped headers.
      label: 'Qty',
      priority: 'low',
      align: 'right',
      render: (q) => <span className="text-muted tabular-nums">{typeof q === 'number' ? q.toLocaleString() : '—'}</span>,
    },
  ]

  const now = Date.now()
  const tableRows = rows.map((l, i) => {
    let expiry = '—'
    let days = null
    if (l.expiry) {
      const d = new Date(l.expiry)
      if (!isNaN(d)) {
        expiry = formatDay(d)
        days = Math.round((d.getTime() - now) / 86400000)
      } else {
        expiry = l.expiry
      }
    }
    return {
      name: l.name || '—',
      sku: l.sku || '—',
      state: l.state || '—',
      expiry,
      remaining: formatRemaining(days),
      quantity: typeof l.quantity === 'number' ? l.quantity : Number(l.quantity) || 0,
      _evaluation: !!l.evaluation,
      _days: days,
      _key: l.id ?? i,
    }
  })

  return (
    <Card
      panelId={panelId}
      // Four columns leave room for License use beside the inventory.
      // Keep the short Qty header readable with the six inventory columns.
      span={4}
      className={!licenses.loading && !unavailable && rows.length === 0 ? 'ov-short' : ''}
      title="License inventory"
      right={unavailable ? null : <span className="text-note text-muted tabular-nums">{rows.length.toLocaleString()} licenses{licenses.error ? ' · last check failed, showing the list from before' : ''}</span>}
    >
      {licenses.loading ? (
        <Skeleton h={220} />
      ) : unavailable ? (
        <FeedUnavailable label="Couldn't load License information" />
      ) : rows.length === 0 ? (
        <Empty>No licenses found</Empty>
      ) : (
        <DataTable
          rows={tableRows}
          columns={columns}
          rowKey={(r) => r._key}
          maxHeight={280}
          rowCap={50}
        />
      )}
    </Card>
  )
}

// ---------- hero ----------

// Average answer time and the share of lookups answered without an error,
// over the last 24 hours, with the "name not found" and failed shares beside
// it, so a success share well under 100% shows where the rest went (GUI audit
// R3-A1: 62% beside "Healthy" read as 4 in 10 lookups failing). Infoblox
// sends all three (csp.go dnsHealthMetrics); the labels are the DNS page's.
// Each says "Not checked" on its own when its read failed (lib/dnsHealth.js),
// so one dead metric never hides the others.
const HEALTH_LINE = [
  ['answer_time', 'Average answer time'],
  ['success', 'Answered without an error'],
  ['nxdomain', 'Name not found'],
  ['servfail', 'Failed'],
]
// "Not checked", capitalised, the one phrase every Status page uses for a
// figure that did not load (GUI audit R3-A3).
const shown = (m) => (m.state === 'error' ? 'Not checked' : m.text)
function DnsHealthLine({ health }) {
  return (
    <div className="mb-2 gap-x-3 flex flex-wrap gap-y-1 text-note" data-dns-health="">
      {HEALTH_LINE.map(([key, label]) => (
        <span key={key}><span className="text-muted">{label}</span> <b>{shown(healthMetric(health, key))}</b></span>
      ))}
      <span className="text-muted">last 24 hours</span>
    </div>
  )
}

// The answer figures have their own feed, so a dead query rate does not hide them.
function DnsHero({ dns, health, panelId }) {
  const rows = dns.data?.rows ?? []
  const status = dns.data?.status
  const chartData = dnsQueryRows(rows)
  const current = chartData.at(-1)?.value
  const first = chartData[0]?.value
  const delta = first && current != null ? ((current - first) / first) * 100 : null
  const flat = delta != null && Math.abs(delta) < 0.05
  const measured = chartData.filter(row => row.value !== null)
  const high = measured.reduce((best, row) => !best || row.value > best.value ? row : best, null)
  const low = measured.reduce((best, row) => !best || row.value < best.value ? row : best, null)
  // Say how far back the first point is, read from the rows themselves, not
  // "first hour". Muted either way: more DNS traffic is not good or bad news.
  const vs = vsWords(dnsTrend(dns).hours)

  return (
    <Card
      panelId={panelId}
      span={2}
      panelName="DNS queries, last 24 hours"
      title={<span role="button" tabIndex={0} onClick={() => { location.hash = 'dns' }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); location.hash = 'dns' } }} className="cursor-pointer hover:opacity-80 transition-opacity">DNS queries, last 24 hours</span>}
      right={<span className="text-copy text-muted">a second</span>}
    >
      {dns.loading ? (
        <ChartLoading type="timeBars" />
      ) : (dns.error && !dns.data) || status === 'error' ? (
        <>
          <DnsHealthLine health={health} />
          <FeedUnavailable label="Couldn't load DNS query rate information" />
        </>
      ) : chartData.length === 0 ? (
        <>
          <DnsHealthLine health={health} />
          <Empty>No DNS query rate readings for this period</Empty>
        </>
      ) : (
        <>
          <div className="ov-chart-row">
            {high && <span>High {fmt(high.value, 1)} <span className="text-muted">at {high.name}</span></span>}
            {low && <span>Low {fmt(low.value, 1)} <span className="text-muted">at {low.name}</span></span>}
          </div>
          <div className="text-note text-muted mb-2">
            {delta != null && <span>{flat ? '— flat' : `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)}%`} {vs}</span>}
            {dns.error && dns.data && <span> · last check failed, showing data from before</span>}
            {measured.length < chartData.length && <span> · some hourly readings are missing</span>}
          </div>
          <DnsHealthLine health={health} />
          {/* The headline above this chart already rounds the same series to
              one decimal; the tooltip used to answer `value : 346.1144444444444`
              for the very same point. One decimal, and the unit spelled out. */}
          <WhenNear h={chartType('timeBars').size}>
            <Chart
              type="timeBars"
              label="DNS queries, last 24 hours"
              data={chartData}
              unit="queries per second"
            />
          </WhenNear>
        </>
      )}
    </Card>
  )
}


function OverviewHosts({ panelId, inventory }) {
  const { hosts, totals, hostsStatus, loading, stale } = inventory
  const counts = hostBuckets(hosts)
  const partial = typeof totals.hosts !== 'number' || hosts.length < totals.hosts || hostsStatus === 'error'
  return (
    <Card panelId={panelId} via={dataVia(inventory.via, 'hosts')} span={2} title="Hosts" right={!loading && hosts.length > 0 ? <span className="text-copy text-muted">{n0(hosts.length)} {partial ? 'read' : 'in all'}</span> : null}>
      {loading ? <ChartLoading type="stateRows" /> : hostsStatus === 'error' && hosts.length === 0 ? (
        <FeedUnavailable label="Couldn't load Host Status" />
      ) : hosts.length === 0 ? <Empty>{totals.hosts > 0 ? 'No hosts read yet' : 'No hosts found'}</Empty> : (
        <>
          {/* A state nobody is in is left out: "Unknown 0%" would claim a measurement. */}
          <Chart type="stateRows" label="Hosts" data={counts.filter(row => row.value > 0)} unit="hosts" />
          {partial && <p className="text-note text-muted mt-2">{n0(hosts.length)} of {n0(totals.hosts)} hosts read{hostsStatus === 'error' ? ' · partly read' : ''}</p>}
          {stale && <p className="text-note text-muted mt-2">Last check failed, showing data from before</p>}
        </>
      )}
    </Card>
  )
}

function OverviewSubnets({ panelId, inventory }) {
  const { subnets, totals, subnetsStatus, loading, stale } = inventory
  const { counts, measured, unmeasured } = subnetBands(subnets)
  return (
    <Card panelId={panelId} via={dataVia(inventory.via, 'subnets')} span={2} title="Networks" right={!loading && subnetsStatus !== 'error' ? <span className="text-copy text-muted">{n0(subnets.length)} of {n0(totals.subnets)} read</span> : null}>
      {loading ? <ChartLoading type="stateRows" /> : subnetsStatus === 'error' && subnets.length === 0 ? (
        <FeedUnavailable label="Couldn't load Utilization Distribution" />
      ) : measured === 0 ? <Empty>{subnets.length ? 'Infoblox has not reported how full these networks are.' : 'No networks found'}</Empty> : (
        <>
          <Chart type="stateRows" label="Networks" data={counts.toReversed()} unit="networks" />
          {unmeasured > 0 && <p className="text-note text-muted mt-2">{n0(unmeasured)} networks have no fullness reading</p>}
          {subnetsStatus === 'error' && <p className="text-note text-muted mt-2">Partly read: {n0(subnets.length)} networks</p>}
          {stale && <p className="text-note text-muted mt-2">Last check failed, showing data from before</p>}
        </>
      )}
    </Card>
  )
}

function ThreatLookups({ panelId, threats }) {
  const rows = threats.data?.rows ?? []
  const data = threatDays(rows)
  return (
    <Card panelId={panelId} via={threats.via} span={2} title="Threat lookups" right={<span className="text-copy text-muted">Last 7 days</span>}>
      {threats.loading ? <ChartLoading type="upDownBars" /> : (threats.error && !threats.data) || threats.data?.status === 'error' ? (
        <FeedUnavailable label="Couldn't load Threat list activity" />
      ) : rows.length === 0 ? <Empty>No threat list activity found</Empty> : (
        <>
          <Chart type="upDownBars" label="Threat lookups" data={data} series={[{ key: 'blocked', name: 'Blocked' }, { key: 'allowed', name: 'Allowed' }]} tickFormat={fmtShortDay} unit="lookups" />
          {threats.error && <p className="text-note text-muted mt-2">Last check failed, showing data from before</p>}
        </>
      )}
    </Card>
  )
}

function DnsDays({ panelId, analytics }) {
  const data = dnsVolumeRows(analytics.data?.volume ?? [])
  return (
    <Card panelId={panelId} via={analytics.via} span={2} title="DNS queries by day" right={<span className="text-copy text-muted">Last 7 days</span>}>
      {analytics.loading ? <ChartLoading type="timeBars" /> : (analytics.error && !analytics.data) || analytics.data?.availability === 'error' ? (
        <FeedUnavailable label="Couldn't load Query Volume" />
      ) : data.length === 0 ? <Empty>No DNS query volumes for this period</Empty> : (
        <>
          <div className="ov-chart-row"><span>{trafficTotal(data) === null ? 'Total not available: a day has no reading' : <><b className="ov-chart-mid">{n0(trafficTotal(data))}</b> queries in 7 days</>}</span></div>
          <Chart type="timeBars" label="DNS queries by day" data={data} tickFormat={fmtShortDay} unit="queries" />
          {analytics.error && <p className="text-note text-muted mt-2">Last check failed, showing data from before</p>}
        </>
      )}
    </Card>
  )
}

function ServiceHistory({ panelId, board }) {
  const services = Object.fromEntries(tiles(board).map(tile => [tile.name, tile]))
  const first = new Date()
  first.setDate(first.getDate() - 9)
  return (
    <Card panelId={panelId} via={board.via} span={2} title="Services" right={<span className="text-copy text-muted">Last 10 days</span>}>
      <div className="ov-service-history">
        {board.board.filter(row => row.name !== 'Other').map(row => (
          <div className="ov-service-row" key={row.name}><span>{row.name}</span><Strip issues={openProblems(row)} state={row.state} v={services[row.name]?.v ?? verdict(row, board.issuesChecked[row.name])} /></div>
        ))}
        <div className="ov-service-row"><span /><div className="ov-service-dates"><span>{first.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span><span>Today</span></div></div>
      </div>
      <div className="ov-service-key">{[['crit', 'Needs action'], ['warn', 'Review'], ['ok', 'OK'], ['none', 'No record']].map(([state, word]) => <span key={state}><i className={`ov-day ${state}`} aria-hidden="true" />{word}</span>)}</div>
    </Card>
  )
}
