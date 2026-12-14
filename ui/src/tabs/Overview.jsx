import { hostBuckets, subnetBands } from '../lib/inventoryCharts.js'
import { dnsQueryRows, dnsVolumeRows, threatDays, trafficTotal } from '../lib/trafficCharts.js'
import { fmtShortDay } from '../lib/chartFormat.js'
import { dataVia } from '../lib/via.js'
import AboutPage from '../components/AboutPage.jsx'
import StatusDot from '../components/ax/StatusDot.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { healthMetric } from '../lib/dnsHealth.js'
import { Card, CardGrid, Empty, FeedUnavailable, Skeleton, useChartTheme } from '../components/ui.jsx'
import Chart, { ChartLoading } from '../components/Chart.jsx'
import { chartType } from '../charts/chartList.js'
import { DataTable } from '../components/DataTable.jsx'
import { useSavedChartPanels } from '../components/useSavedChartPanels.jsx'
import Tip from '../components/Tip.jsx'
import Briefing from './overview/Briefing.jsx'
import { FoldMark } from './overview/Evidence.jsx'
import KeyNumbers from './overview/KeyNumbers.jsx'
import LicenceUse from './overview/LicenceUse.jsx'
import { useLastGood } from './overview/useLastGood.js'
import { boardFrom, HEALTH_LINE, shown, tiles, verdict } from './overview/board.js'
import { dnsTrend, openProblems, uncheckedServices, vsWords, worst } from './overview/model.js'
import './Overview.css'
import { formatDay, formatTime } from '../lib/dates.js'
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

const fmt = (v, d = 0) => (typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: d }) : '—')
const n0 = (v) => (typeof v === 'number' ? v.toLocaleString() : '—')
const seenDay = (t) => new Date(t * 1000).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
const TONE_WORD = { crit: 'Critical', warn: 'Warning', note: 'Note', ok: 'Healthy', neutral: 'Unknown' }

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

  const events = useLastGood(sec)
  // The time the inventory payload arrived, not the time of this render: a
  // render caused by another feed must not make old inventory look fresh.
  const fetchedAt = useMemo(() => (data.data ? new Date() : null), [data.data])
  return boardFrom({ data, sec, inc, health, sitelists, dns, dnsHealth, licenses, audit, events, fetchedAt })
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
    let sev = worst(today ? open : open.map((r) => ({ sev: r.raisedSev ?? r.sev })))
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
