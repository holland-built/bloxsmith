import { dnsQueryRows, dnsVolumeRows } from '../lib/trafficCharts.js'
import { parseHour } from '../lib/dates.js'
import Button from '../components/ax/Button.jsx'
import AboutPage from '../components/AboutPage.jsx'
import { Component, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { itemCell } from '../components/itemCell.jsx'
import { isNoPermission, noPermissionText, useApi } from '../lib/api.js'
import { dataVia, mergeVia } from '../lib/via.js'
import { useData } from '../lib/data.js'
import { Card, CardGrid, Empty, FeedUnavailable, FIELD_CLS, hiddenPanelGroup, Skeleton, useChartTheme } from '../components/ui.jsx'
import Chart, { ChartLoading } from '../components/Chart.jsx'
import { DataTable } from '../components/DataTable.jsx'
import { dnssecPanelLabel, fmtShortDay } from '../lib/chartFormat.js'
import { useHashParams } from '../lib/hash.js'
import { SERVICE_GROUPS, useOwnedServices } from '../lib/services.js'
import { useSavedChartPanels } from '../components/useSavedChartPanels.jsx'
import { cacheTime, COULD_NOT_READ, countOf, failReason, issueWord } from '../lib/plainWords.js'
import { cutNote, failureRows, failureShare, hasIssues, recordsHref, restLine, sharedZones, ttlChecked, ttlValue, zoneCounts, zoneRows } from '../lib/dnsRows.js'
import { useAccountFeed, useKeptRow, useLastGood, useOnAccountChange } from '../lib/useKept.js'
import { setView, useView } from '../lib/view.js'
import EvidenceList from '../components/EvidenceList.jsx'
import ItemLink from '../components/ItemLink.jsx'
import { Actions, DetailList } from '../components/ItemPage.jsx'
import { countPlus, cutAt, dnsSigningWords, plusIf, readNote } from '../lib/cappedLists.js'
import { PROBLEM_SEV, SEV_WORD } from '../lib/severity.js'
import { changeText, reading, vsYesterday } from '../lib/dnsCompare.js'
import { healthMetric } from '../lib/dnsHealth.js'
import { FAILURE_WINDOWS, failuresUrl, failuresView, NOT_CHECKED, readWindow, saveWindow } from '../lib/dnsFailures.js'
import Tip from '../components/Tip.jsx'
import { jumpToPanel } from '../lib/jumpToPanel.js'
import './Overview.css'
import './Dns.css'
import { formatTime, formatWhen } from '../lib/dates.js'
import { HeadlineStrip, PageTitle } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import Select from '../components/ax/Select.jsx'

// THE DNS PAGE IN THE OVERVIEW'S LOOK (2026-11-10).
//
// The owner picked the dashboard-design skill's look for Overview on
// 2026-11-09, and this page now wears the same: a title with an "Updated"
// pill, one card of headline numbers whose words are a label, a number and a
// unit, and every explanation in a tip that opens on hover, focus or tap.
//
// A review found the page's real problem was order, not looks: 64 zones with
// issues sat among 1,445 sorted A to Z. So the zone count with issues is a
// headline that opens the issues-only list, the zone table puts zones with
// issues first, and the Zone Counts panel says which kinds of issue they are.
//
// FAILED LOOKUPS FIRST (2026-12-13). The page opens on the names that failed
// most, then the zones, each as the shared list beside its details. Panel ids
// are unchanged, so a saved layout keeps its own order. In Novice the other
// panels wait behind their names.

// ---------- main ----------

// The only /api/data slice this tab shows. See Audit.jsx for why the list is
// declared rather than inferred: the accessors refuse to answer for anything
// not named here, so an unrequested slice can never be rendered as empty or as
// broken. (zones pulls dnsViews server-side to resolve view names; that is the
// server's dependency closure, not something this tab reads.)
const SLICES = ['zones']
const ZONE_ISSUE_COLOR = `var(--color-${PROBLEM_SEV.zoneIssues}-on-pick, var(--color-${PROBLEM_SEV.zoneIssues}, var(--color-muted)))`

// "Compare views" loads only when it is opened.
const ZoneCompare = lazy(() => import('../components/ZoneCompare.jsx'))
const ZoneCopyWizard = lazy(() => import('../components/ZoneCopyWizard.jsx'))

// CSPDNSServices asks Infoblox for `_limit: 200` (go/internal/dashboard/csp.go),
// so a list of exactly that many may have been cut there.
const SERVICES_LIMIT = 200

const fmtQps = (v) => (v >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1))
const clock = (h) => {
  const d = parseHour(h)
  return isNaN(d) ? String(h) : formatTime(d)
}

// The signing counts, read once so the headline and the DNSSEC panel cannot
// disagree. Only zones with public names (ending in a real TLD such as .com)
// need signing; reverse zones and names like .local or .lab do not (owner,
// 2026-11-09). public_name comes from the server (publicname.go).
function signing(dnssec) {
  const rows = dnssec.data?.rows ?? []
  // CSPDnssec returns status:"error" at HTTP 200 on an upstream failure — the
  // fetch itself never errors, so `dnssec.error` alone never catches this.
  const failed = (!!dnssec.error && !dnssec.data) || dnssec.data?.status === 'error'
  const publicRows = rows.filter((r) => r.public_name)
  return {
    rows,
    failed,
    publicRows,
    signed: publicRows.filter((r) => r.dnssec_status === 'SIGNED').length,
    unsigned: publicRows.filter((r) => r.dnssec_status === 'UNSIGNED').length,
    internal: rows.length - publicRows.length,
  }
}

// The headline numbers. A feed that is down or still loading is a dash or
// "Loading…", never zero; a failed poll's kept rows do not count (useData
// keeps its last payload on error, so its slice status stays 'ok'). Zones that
// publish no TTL were never checked, so the zone tile names the population it
// covers. Colour only where something needs a look.
function headlines({ qps, services, zones, zonesStatus, zonesFailed, zonesLoading, zonesCut, dnssec }) {
  const qpsOk = !qps.loading && (!qps.error || !!qps.data) && qps.data?.status !== 'error'
  const rows = qpsOk ? qps.data?.rows ?? [] : []
  // A missing latest reading is a dash, never 0.
  const last = rows.length ? reading(rows[rows.length - 1].avg_value) : null
  const cmp = vsYesterday(rows)
  const qpsTip = last != null
    ? `Average for the hour from ${clock(rows[rows.length - 1].hour)}, so far. ${cmp ? `Same time yesterday (${clock(cmp.wasHour)}): ${fmtQps(cmp.was)} a second.` : 'No reading from this time yesterday to compare with.'}`
    : null

  const zonesOk = !zonesFailed && (zonesStatus === 'ok' || zonesStatus === 'empty')
  const checked = zonesOk ? zones.filter(ttlChecked).length : 0
  const unchecked = zonesOk ? zones.length - checked : 0
  const withIssues = zonesOk ? zones.filter(hasIssues).length : null
  const zoneWord = zonesLoading ? ['Checking', 'none'] : !zonesOk ? ['', 'none']
    : withIssues > 0 ? [SEV_WORD[PROBLEM_SEV.zoneIssues], PROBLEM_SEV.zoneIssues] : unchecked > 0 || zonesCut ? ['Partly checked', 'none'] : zones.length ? ['Healthy', 'ok'] : ['', 'none']

  const sg = signing(dnssec)
  const sgOk = !dnssec.loading && !dnssec.error && !sg.failed
  // Null when the whole zone list was read; else how many zones were.
  const sgCut = cutAt(dnssec.data)
  const sgText = dnsSigningWords(dnssec.data, { unsigned: sg.unsigned, publicCount: sg.publicRows.length })
  const sgWord = dnssec.loading ? ['Checking', 'none'] : !sgOk ? ['', 'none']
    : sg.unsigned > 0 ? [SEV_WORD.warn, 'warn'] : sgCut !== null ? ['Partly checked', 'none'] : sg.publicRows.length ? ['Healthy', 'ok'] : ['', 'none']

  const svc = services.data?.rows
  const svcOk = !services.loading && (!services.error || !!services.data) && services.data?.status !== 'error' && Array.isArray(svc)
  const svcCapped = svcOk && svc.length >= SERVICES_LIMIT

  return [
    {
      key: 'queries', label: 'DNS queries', panelId: 'dns-query-rate',
      value: last != null ? fmtQps(last) : null, loading: qps.loading, unit: 'a second',
      sub: cmp ? `${changeText(cmp)} vs yesterday` : '',
      tip: qpsTip,
    },
    {
      key: 'zones', label: 'Zones', panelId: 'dns-zones', href: withIssues > 0 ? '#dns?issues=1' : null,
      value: withIssues == null ? null : withIssues.toLocaleString(), loading: zonesLoading, unit: 'with issues',
      word: zoneWord[0], sev: zoneWord[1],
      sub: zonesOk ? `${unchecked > 0 ? `of ${checked.toLocaleString()} checked` : `of ${zones.length.toLocaleString()}`}${zonesCut ? ', may be more' : ''}` : '',
      part: zonesOk && zonesCut ? `in the first ${zonesCut.toLocaleString()}, may be more` : '',
      tip: zonesOk ? `Zones whose cache times need fixing.${unchecked > 0 ? ` ${unchecked.toLocaleString()} publish no cache time and were not checked.` : ''}${zonesCut ? ` ${cutNote(zonesCut)}` : ''}${withIssues > 0 ? ' Opens the list of them.' : ''}` : null,
    },
    {
      key: 'signing', label: 'Zone signing', panelId: 'dns-dnssec-health',
      value: sgOk ? sgText.value : null, loading: dnssec.loading, unit: 'not signed',
      word: sgWord[0], sev: sgWord[1],
      sub: sgOk ? sgText.sub : '',
      tip: sgOk ? `Zones with public names, such as .com, that are not signed against tampering. Internal zones (reverse, .local, .lab) need no signing and are not counted.${sgText.note ? ` ${sgText.note}` : ''}` : null,
    },
    {
      key: 'services', label: 'DNS services', panelId: 'dns-services',
      value: svcOk ? `${svc.length.toLocaleString()}${svcCapped ? '+' : ''}` : null, loading: services.loading, unit: '',
      sub: '',
      tip: svcOk ? `DNS services on this tenant.${svcCapped ? ` The list stops at ${SERVICES_LIMIT}.` : ''} Infoblox gives no up or down state, so this is a count, not a health check.` : null,
    },
  ]
}

// The shared strip, as on Infra and Assets (GUI audit B9). Each tile's
// verdict word ("Review", "Unavailable") leads its note line, so the word that
// used to sit at the tile's top right still shows beside the colour.
function stripItems(numbers) {
  return numbers.map((t) => ({
    tile: t.key,
    label: t.label,
    panelId: t.panelId,
    href: t.href || undefined,
    jumpTo: t.href ? t.panelId : undefined,
    value: t.value,
    loading: t.loading,
    unit: t.value != null && t.unit ? t.unit : undefined,
    tone: t.value != null && t.value !== '0' && (t.sev === 'warn' || t.sev === 'crit') ? t.sev : undefined,
    tip: t.tip || undefined,
    note: t.word || t.sub ? (
      <>
        {t.word ? <span className={`ov-verdict ${t.sev}`}>{t.word}</span> : null}
        {t.word && t.sub ? ' · ' : null}
        {t.sub}
      </>
    ) : undefined,
  }))
}

// When a reading arrived, as "Today, 11:02 PM".
const whenRead = (at) => (at.toDateString() === new Date().toDateString() ? `Today, ${formatTime(at)}` : formatWhen(at))
const oldLine = (at) => (at ? `Couldn't refresh. These numbers are from ${whenRead(at).replace('Today', 'today')}.` : "Couldn't refresh. These numbers are from an earlier read.")

// A panel that still shows an earlier read says so.
const OldLine = ({ at }) => <p role="status" data-panel-old="" className="mt-1 text-note text-muted">{oldLine(at)}</p>

// The headline numbers as one line, for Novice, where the strip is not drawn.
function HeadlineLine({ items }) {
  return (
    <p className="dns-line" data-dns-summary="">
      {items.map(({ key, label, value, unit, part, loading, href }, i) => {
        const words = `${label}: ${loading ? 'checking' : value == null ? 'not known' : [value, unit, part].filter(Boolean).join(' ')}`
        return <span key={key}>{i > 0 && ' · '}{href ? <a className="text-link underline underline-offset-2" href={href}>{words}</a> : words}</span>
      })}
    </p>
  )
}

// What is above the list comes and goes with the view, and the zones move to
// another place in the page. This keeps the row being looked at, or on a phone
// the open detail, where it is on the screen. At the top of the page, the top stays.
const onScreen = (el) => { const box = el.getBoundingClientRect(); return box.height > 0 && box.bottom > 0 && box.top < window.innerHeight }
const listOf = (el) => el.closest('[data-evidence]')?.dataset.evidence
class KeepPlace extends Component {
  getSnapshotBeforeUpdate(was) {
    if (was.view === this.props.view || window.scrollY === 0) return null
    const rows = [...document.querySelectorAll('.dns-list [data-ev-row]')].filter(onScreen)
    const details = [...document.querySelectorAll('.dns-list .ev-detail')].filter(onScreen)
    // The list a row was last opened in comes first.
    const mine = (el) => listOf(el) === window.history.state?.evidence
    const current = (el) => el.hasAttribute('aria-current')
    const el = rows.find((r) => current(r) && mine(r)) ?? details.find(mine) ?? rows.find(current) ?? rows[0] ?? details[0]
    if (!el) return null
    const part = el.dataset.evRow === undefined ? '.ev-detail' : `[data-ev-row="${CSS.escape(el.dataset.evRow)}"]`
    return { el, again: `[data-evidence="${CSS.escape(listOf(el))}"] ${part}`, top: el.getBoundingClientRect().top }
  }

  componentDidUpdate(_props, _state, place) {
    const el = place && (place.el.isConnected ? place.el : document.querySelector(place.again))
    if (el) window.scrollBy({ top: el.getBoundingClientRect().top - place.top, behavior: 'instant' })
  }

  render() { return this.props.children }
}

// One panel behind its name. `asked` is what points at this panel (a filter in
// the address, or a copy that is open): it opens by itself, and again for the
// next one after somebody closed it. Once drawn, the panel stays, so closing
// the name loses nothing typed in it.
function Fold({ name, asked, failed, children }) {
  const [state, setState] = useState({ open: !!asked, drawn: !!asked, asked })
  if (asked !== state.asked) setState({ open: !!asked || state.open, drawn: !!asked || state.drawn, asked })
  return (
    <details className="dns-fold" data-dns-fold={name} open={state.open} onToggle={(e) => { const open = e.currentTarget.open; setState((s) => ({ ...s, open, drawn: s.drawn || open })) }}>
      <summary>{name}{failed && <span className="dns-fold-failed">Couldn&apos;t read it</span>}</summary>
      {state.drawn && <CardGrid>{children}</CardGrid>}
    </details>
  )
}

const feedFailed = (api) => !api.loading && ((!!api.error && !api.data) || api.data?.status === 'error' || api.data?.availability === 'error')

// Where Compare views and Copy or move are drawn: inside the zones panel. They
// live in an element of their own that moves with it, so switching the view or
// refreshing in the middle of a copy neither restarts it nor hides its result.
function ToolSlot({ host }) {
  const ref = useRef(null)
  useLayoutEffect(() => { ref.current.appendChild(host) }, [host])
  return <div className="dns-tool" ref={ref} />
}

// The zones list marks the browser's history with its name when a row is opened.
const zonesKey = (issuesOnly) => `dns-zones:${issuesOnly}`
const readingZone = (issuesOnly) => window.history.state?.evidence === zonesKey(issuesOnly) && window.history.state.evidenceRow != null

export default function Dns() {
  // Charts added from Build a chart; they join the grid as ordinary panels.
  const savedCharts = useSavedChartPanels('dns')
  const qps = useAccountFeed(useApi('/api/csp/dns-qps', { poll: 30000 }))
  // A day's averages, so once a minute is plenty.
  const health = useAccountFeed(useApi('/api/csp/dns-health', { poll: 60000 }))
  const services = useAccountFeed(useApi('/api/csp/dns-services', { poll: 30000 }))
  // Re-enabled 2026-07-22: MCP calls now carry a bounded 12s deadline (mcp.go post()),
  // so a stalled feed errors out instead of hanging goroutines / starving the upstream.
  const analytics = useAccountFeed(useApi('/api/dns-analytics', { poll: 30000 }))
  const data = useAccountFeed(useData(SLICES, { poll: 30000 }))
  const dnssec = useAccountFeed(useApi('/api/csp/dnssec', { poll: 30000 }))
  const rpz = useAccountFeed(useApi('/api/csp/rpz', { poll: 30000 }))
  const dtcLbdn = useAccountFeed(useApi('/api/csp/dtc-lbdn', { poll: 30000 }))

  const hp = useHashParams()
  // One shared read of /api/service-inventory per page load — see Security.jsx:
  // deliberately not useApi(), so it never joins the 30s poll above.
  const owned = useOwnedServices()
  const zones = data.rows('zones')
  // 'ok' | 'empty' | 'error' — 'error' also when the payload arrived without
  // the zones slice, because that read did not deliver.
  const zonesStatus = data.status('zones')
  const advanced = useView() === 'advanced'
  const issuesOnly = hp.issues || ''

  // A later read that fails keeps the zones being read, and says when they are from.
  // `cut` is how many zones were read when the read stopped at its limit: then
  // nobody knows whether there are more.
  const zonesFailed = !data.loading && (!!data.error || zonesStatus === 'error')
  const zonesCut = data.data?._cut?.zones ?? null
  const held = useLastGood({ zones, cut: zonesCut }, !data.loading && !zonesFailed, { readAt: data.readAtRef.current })
  const signingFailed = !dnssec.loading && (!!dnssec.error || dnssec.data?.status === 'error')
  const signed = useLastGood(dnssec.data, !dnssec.loading && !signingFailed, { readAt: dnssec.readAtRef.current })

  // The zone each tool was opened from; {} when it was opened for any zone.
  // Opening Compare views leaves a copy open, so its result is not lost.
  const [comparing, setComparing] = useState(null)
  const [copying, setCopying] = useState(null)
  const [copyRun, setCopyRun] = useState({ busy: false, done: false })
  const copyBusy = copyRun.busy
  const [host] = useState(() => document.createElement('div'))
  // Both tools were opened for one account, and hold its zones and destinations.
  // A copy that is running, or whose result is on screen, stays until it is closed.
  const [switched, setSwitched] = useState(false)
  useOnAccountChange(() => {
    setComparing(null)
    if (copying && (copyRun.busy || copyRun.done)) setSwitched(true)
    else setCopying(null)
  })
  const openCopy = (z) => { setSwitched(false); setCopying(z) }

  // Pressing a link to the filter that is already on changes nothing in the
  // address, so it is counted here: the zones open and come into view again.
  const [again, setAgain] = useState(0)
  const onClickCapture = (e) => {
    const link = e.target.closest?.('a[href^="#dns?issues="]')
    if (link && link.getAttribute('href') === window.location.hash) setAgain((n) => n + 1)
  }
  const openKind = (kind) => {
    const to = `#dns?issues=${encodeURIComponent(kind)}`
    if (window.location.hash === to) setAgain((n) => n + 1)
    else window.location.hash = to
  }

  // Switching between Novice and Advanced draws the zones again in another
  // place. That is not an arrival: the page and the focus stay, and in Novice the
  // zones open when a zone was being read.
  const landing = issuesOnly ? `${issuesOnly}|${again}` : null
  const jumpedFor = useRef(landing && window.history.state?.evidence === zonesKey(issuesOnly) ? landing : null)
  const [drawn, setDrawn] = useState(() => ({ advanced, again: false, reading: readingZone(issuesOnly) }))
  if (drawn.advanced !== advanced) setDrawn({ advanced, again: true, reading: readingZone(issuesOnly) })

  const numbers = headlines({ qps, services, zones, zonesStatus, zonesFailed: !!data.error, zonesLoading: data.loading, zonesCut, dnssec })
  // Every panel once. The same elements in both views: on the page in Advanced,
  // behind their names in Novice.
  const rate = <QpsHero key="dns-query-rate" panelId="dns-query-rate" qps={qps} />
  const answers = <DnsAnswers key="dns-answers" panelId="dns-answers" health={health} />
  const servicesPanel = <DnsServices key="dns-services" panelId="dns-services" services={services} />
  // The id sits on the call site, not on the Cards inside: ZoneKpis returns a
  // different Card for loading / dead feed / data, and all three are the same
  // panel. One literal id, forwarded to whichever Card renders — see
  // panelHelp.test.js on the wrapper pattern.
  const problems = <ZoneKpis key="dns-zone-kpis" panelId="dns-zone-kpis" via={dataVia(data.via, 'zones')} held={held} failed={zonesFailed} loading={data.loading} onOpen={openKind} />
  const volume = <QueryVolume7d key="dns-query-volume-7d" panelId="dns-query-volume-7d" analytics={analytics} />
  const zoneList = (
    <ZoneTable key="dns-zones" panelId="dns-zones" via={mergeVia([dataVia(data.via, 'zones'), dnssec.via])} held={held} failed={zonesFailed} issuesOnly={issuesOnly} landing={landing} jumpedFor={jumpedFor} redrawn={drawn.again} loading={data.loading} readError={data.error} dnssec={dnssec} signed={signed} signingFailed={signingFailed} advanced={advanced}
      comparing={comparing} setComparing={setComparing} copying={copying} setCopying={openCopy} copyBusy={copyBusy} host={host} onRetry={data.refetch} />
  )
  const signingPanel = <DnssecHealth key="dns-dnssec-health" panelId="dns-dnssec-health" dnssec={dnssec} signed={signed} failed={signingFailed} />
  const blocklists = <RpzPanel key="dns-rpz" panelId="dns-rpz" rpz={rpz} />
  const balanced = <DtcLbdnPanel key="dns-dtc-lbdn" panelId="dns-dtc-lbdn" dtcLbdn={dtcLbdn} />

  return (
    <KeepPlace view={advanced}>
    <div className="w-full px-6 py-5 ov-look dns-page" onClickCapture={onClickCapture}>
      <div className="ov-head">
        <PageTitle>DNS</PageTitle>
        {/* When the zones payload arrived, not the time of this render. */}
        <UpdatedPill api={data} tip="Every number here is fetched again every 30 seconds." />
      </div>
      <AboutPage page="DNS" />
      {advanced && <HeadlineStrip label="Headline numbers" items={stripItems(numbers)} />}
      {/* One grid in both views, so the list is the same list after a switch.
          Every direct child of a grid with a layoutKey carries its own panelId:
          CardGrid applies the saved order to its React children by reading
          `props.panelId` off them, while it reads the live order off the DOM. A
          wrapper whose id only exists on the <Card> inside it is visible to the
          second and invisible to the first, and the panel jumps to the end on
          reload. Each wrapper below forwards the id to its Card. */}
      <CardGrid layoutKey="dns" plain={!advanced}>
        {/* Two separate runs, one group key: these panels need a deployed DNS
            service. The zone panels read zone CONFIG, which exists whether or
            not one is deployed, so they are not mapped. */}
        {hiddenPanelGroup({
          ...SERVICE_GROUPS.dns,
          state: owned,
          children: [<FailedLookups key="dns-failed-lookups" panelId="dns-failed-lookups" advanced={advanced} />],
        })}
        {advanced && zoneList}
        {advanced && hiddenPanelGroup({ ...SERVICE_GROUPS.dns, state: owned, children: [rate, answers, servicesPanel] })}
        {advanced && problems}
        {advanced && signingPanel}
        {advanced && volume}
        {advanced && blocklists}
        {advanced && balanced}
        {advanced && savedCharts}
      </CardGrid>
      {!advanced && (
        <div className="dns-folds">
          <HeadlineLine items={numbers} />
          {hiddenPanelGroup({
            ...SERVICE_GROUPS.dns,
            state: owned,
            children: [
              <Fold key="answers" name="DNS Answers — 24h" failed={feedFailed(health)}>{answers}</Fold>,
              <Fold key="services" name="DNS Services" failed={feedFailed(services)}>{servicesPanel}</Fold>,
              <Fold key="rate" name="DNS Query Rate — 24h" failed={feedFailed(qps)}>{rate}</Fold>,
            ],
          })}
          <Fold name="Zone problems" failed={!data.loading && zonesStatus === 'error'}>{problems}</Fold>
          <Fold name="DNS Zones" failed={!data.loading && zonesStatus === 'error'} asked={(issuesOnly || copying || comparing || drawn.reading) && [issuesOnly, again, !!copying, !!comparing].join('|')}>{zoneList}</Fold>
          <Fold name="Query Volume — 7d" failed={feedFailed(analytics)}>{volume}</Fold>
          <Fold name="Zone signing" failed={feedFailed(dnssec)}>{signingPanel}</Fold>
          <Fold name="Blocklist zones" failed={feedFailed(rpz)}>{blocklists}</Fold>
          <Fold name="Load-balanced names" failed={feedFailed(dtcLbdn)}>{balanced}</Fold>
          {savedCharts.map((c) => <Fold key={c.key} name={c.props.chart.title}>{c}</Fold>)}
          <p className="dns-line">
            To see every panel at once, move, resize or hide one, or sort a list,{' '}
            <button type="button" className="text-link underline underline-offset-2" onClick={() => setView('advanced')}>switch to Advanced</button>.
          </p>
        </div>
      )}
      {createPortal(
        <>
          {copying && <Suspense fallback={<Skeleton h={250} />}>
            <ZoneCopyWizard key={copying.id || 'choose'} zones={held.value.zones} initialZone={copying} switched={switched} onClose={() => openCopy(null)} onRunChange={setCopyRun} />
          </Suspense>}
          {comparing && <Suspense fallback={<Skeleton h={80} />}>
            <ZoneCompare key={comparing.id || 'choose'} zones={held.value.zones} start={comparing.id} onClose={() => setComparing(null)} />
          </Suspense>}
        </>, host)}
    </div>
    </KeepPlace>
  )
}

// ---------- hero ----------

function QpsHero({ panelId, qps }) {
  const rows = qps.data?.rows ?? []
  const status = qps.data?.status
  const chartData = dnsQueryRows(rows)
  // The big number is the latest reading as sent: a missing one is a dash,
  // never a fabricated zero in either the headline or chart.
  const current = rows.length ? reading(rows[rows.length - 1].avg_value) : null
  // Against the same time yesterday, never the first hour on the chart: that
  // set a quiet night against a busy afternoon. Grey either way: more DNS
  // traffic is not good or bad news on its own.
  const cmp = vsYesterday(rows)

  return (
    <Card
      panelId={panelId}
      span={4}
      title="DNS Query Rate — 24h"
      right={<span className="flex items-center gap-1.5 text-note text-muted">queries per second{qps.error && qps.data && !qps.loading && status !== 'error' ? ' · last check failed, showing data from before' : ''}</span>}
    >
      {qps.loading ? (
        <ChartLoading type="timeBars" />
      ) : (qps.error && !qps.data) || status === 'error' ? (
        <FeedUnavailable label="Couldn't load DNS Query Rate" reason={failReason(qps)} />
      ) : chartData.length === 0 ? (
        <Empty>No DNS query rate readings for this period</Empty>
      ) : (
        <>
          <div className="flex items-baseline gap-3 my-2">
            <span className="text-figure font-semibold tracking-tight">{current == null ? '—' : current.toLocaleString(undefined, { maximumFractionDigits: 1 })}</span>
            {cmp && (
              <Tip
                className="text-note text-muted"
                data-qps-change=""
                tip={`${clock(cmp.nowHour)} today, so far: ${fmtQps(cmp.now)} a second. ${clock(cmp.wasHour)} yesterday: ${fmtQps(cmp.was)} a second.`}
              >
                {changeText(cmp)} vs yesterday
              </Tip>
            )}
          </div>
          {/* The big number above this chart already rounds to one decimal;
              the hover used to disagree with it by ten digits (`value :
              274.715`). Same series, same rounding, and the unit said out
              loud — the point labels are already clock times ("03:00 PM"),
              which fmtShortDay hands back untouched. */}
          <Chart
            type="timeBars"
            label="DNS Query Rate — 24h"
            data={chartData}
            unit="queries per second"
          />
        </>
      )}
    </Card>
  )
}

// ---------- answers ----------

// How DNS answered over the last 24 hours: how long an answer took, split by
// where it came from, and what share were cache hits, server failures or
// names that do not exist. Each number stands on its own: a metric whose read
// failed says "not checked" and the rest are still shown (lib/dnsHealth.js).
const ANSWER_TIMES = [
  ['answer_time', 'All answers', 'The average time to answer any lookup.'],
  ['answer_time_own', 'From your own zones', 'Lookups your servers answered from zones they hold themselves.'],
  ['answer_time_upstream', 'Asked elsewhere', 'Lookups your servers had to pass on to other DNS servers on the internet.'],
]
const ANSWER_SHARES = [
  ['cache_hit', 'Answered from cache', 'The share of lookups answered from a recent answer the server kept (its cache), without asking anyone again.'],
  ['servfail', 'Failed', 'The share of lookups the server could not answer at all (SERVFAIL).'],
  ['nxdomain', 'Name not found', 'The share of lookups for a name that does not exist (NXDOMAIN). Often typing errors or old settings.'],
  ['timeouts', 'Timeouts', 'How many times a second your servers gave up waiting for another DNS server to reply.'],
]

function DnsAnswers({ panelId, health }) {
  const dead = !health.loading && ((!!health.error && !health.data) || health.data?.status === 'error')
  const stat = ([key, label, tip]) => {
    const m = healthMetric(health, key)
    return (
      <div key={key} data-dns-health-metric={key} data-state={m.state}>
        <dt><Tip tip={tip}>{label}</Tip></dt>
        <dd className={m.state === 'ok' ? undefined : 'text-muted'} style={m.state === 'ok' ? undefined : { fontSize: 'var(--text-copy)', fontWeight: 400 }}>{m.text}</dd>
      </div>
    )
  }
  return (
    <Card panelId={panelId} span={2} title="DNS Answers — 24h">
      {health.loading && !health.data ? (
        <Skeleton h={180} />
      ) : dead ? (
        <FeedUnavailable label="Couldn't load DNS Answers" reason={failReason(health)} />
      ) : (
        <>
          <div className="text-note text-muted pt-1">Average time to answer</div>
          <dl className="dns-stats">{ANSWER_TIMES.map(stat)}</dl>
          <div className="text-note text-muted">How lookups ended</div>
          <dl className="dns-stats">{ANSWER_SHARES.map(stat)}</dl>
        </>
      )}
    </Card>
  )
}

// ---------- failed lookups ----------

// Failed lookups over a window the viewer picks: the total, split by
// response code, and the names that failed most (lib/dnsFailures.js). The
// server picks which records to read by how far back the window goes, and the
// line under the table says which. A read that failed says "not checked".
// "Refused (REFUSED)" -> "Refused" on screen, with the DNS code kept in the
// tip for anyone who needs it (GUI audit B10).
const CODE_RE = / \(([A-Z]+)\)$/
const codeLabel = (label) => String(label).replace(CODE_RE, '')
function codeTip(c) {
  const code = String(c.label).match(CODE_RE)?.[1]
  return code ? `${c.tip} DNS calls this ${code}.` : c.tip
}

const isWhole = (v) => v.state === 'ok' && ![v.total, ...v.codes].some((n) => n.text === NOT_CHECKED) && v.namesText !== NOT_CHECKED

// Why lookups failed, for every name in the period together. Infoblox counts
// reasons and names separately, so no reason is ever put beside one name.
function Reasons({ v, period, checked }) {
  const total = v.total.value
  return (
    <div className="dns-reasons" data-failed-reasons="">
      <h3>Reasons for all names, {period.toLowerCase()}</h3>
      <dl>
        <div data-failed-total="" data-state={total == null ? 'unknown' : 'ok'}>
          <dt>Failed lookups</dt>
          <dd>{v.total.text}</dd>
        </div>
        {v.codes.map((c) => (
          <div key={c.key} data-failed-code={c.key}>
            <dt><Tip tip={codeTip(c)}>{codeLabel(c.label)}</Tip></dt>
            <dd>{c.text}</dd>
            {/* No bar for a count that is not known or can't be part of the total. */}
            {failureShare(c.value, total) && <i aria-hidden="true" style={{ '--w': `${(c.value / total) * 100}%` }} />}
          </div>
        ))}
      </dl>
      {v.source && <p data-failed-source="">{v.source}</p>}
      {checked && <p data-failed-checked="">Last checked: {whenRead(checked)}</p>}
    </div>
  )
}

const FAILED_SORTS = [
  { key: 'count', label: 'Failures', desc: 'most first', asc: 'fewest first', first: 'desc' },
  { key: 'name', label: 'Name', asc: 'A to Z', desc: 'Z to A' },
]
const MOST_FAILED = { key: 'count', dir: 'desc' }
const NO_SORTS = []

function FailedLookups({ panelId, advanced }) {
  const [win, setWin] = useState(readWindow)
  // Totals over hours or days, so once a minute is plenty.
  const feed = useAccountFeed(useApi(failuresUrl(win), { poll: 60000 }))
  const now = failuresView(feed, win)
  const whole = isWhole(now)
  // A refresh that fails, in whole or in part, leaves the last whole reading of
  // this same period on screen.
  const { value: v, old, at } = useLastGood(now, whole, { scope: win, readAt: feed.readAtRef.current })
  const denied = isNoPermission(feed.error)
  const period = FAILURE_WINDOWS.find((w) => w.value === win).label
  const pick = (w) => {
    setWin(w)
    saveWindow(w)
  }
  const ok = v.state === 'ok'
  const total = ok ? v.total.value : null
  const notFound = ok ? v.codes.find((c) => c.key === 'nxdomain') : null
  const read = useMemo(() => failureRows(ok ? v.names : null, total, { share: advanced }), [ok, v.names, total, advanced])
  const [rows, onShown, left] = useKeptRow(read, { scope: win })
  const late = old || (!!feed.error && !!feed.data)
  const problem = !whole && now.state !== 'loading' || late
  const rest = ok ? restLine(v.names, total) : null

  return (
    // No title of its own: the list's name is the heading, as in the picked
    // design, and panelName is what Arrange panels calls it.
    <Card panelId={panelId} span={6} className="dns-list" panelName="Failed Lookups">
      <EvidenceList
        key={feed.account}
        stateKey="dns-failed"
        label="Failed lookups"
        aside={left ? null : read.length >= 10 ? 'Top 10 names' : countOf(read.length, 'name')}
        rows={rows}
        loading={v.state === 'loading'}
        sorts={advanced ? FAILED_SORTS : NO_SORTS}
        firstSort={MOST_FAILED}
        alwaysFind={advanced}
        findLabel="Filter names"
        hold={ok}
        onShown={onShown}
        emptyText={ok ? <span data-failed-names="unknown">{v.namesText}</span> : 'The names that failed are not known.'}
        summary={(
          <>
            <span className="dns-tools">
              <Select aria-label="Time window" className={FIELD_CLS} value={win} onChange={(e) => pick(e.target.value)}>
                {FAILURE_WINDOWS.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
              </Select>
            </span>
            {ok && <span className="dns-sum" data-failed-summary="">{total == null ? `Failed lookups: ${v.total.text}` : `${v.total.text} failed`} · {notFound.value == null ? `“Name not found”: ${notFound.text}` : `${notFound.text} said “Name not found”`}</span>}
            {ok && <span className="block mt-1">Reasons cover all names. Each name has a count only.</span>}
          </>
        )}
        notices={(
          <>
            {/* Any read failed: say so once, with a way to ask again. When only
                some failed, each of those says "not checked" on its own; when
                the whole read failed there are no numbers to show (GUI audit B2). */}
            {problem && (
              <p role="status" data-panel-failed="" className="dns-notice flex flex-wrap items-center gap-x-2 gap-y-1 text-copy">
                {/* FetchError's look, at body size (GUI audit R3-B2). */}
                <span className="font-semibold text-crit">{late ? `${oldLine(at)}${denied ? ` ${noPermissionText(feed.error)}` : ''}` : denied ? noPermissionText(feed.error) : v.state === 'error' ? "Couldn't read these numbers from Infoblox." : "Couldn't read some of these numbers from Infoblox."}</span>
                {!denied && <Button onClick={feed.refetch} label="Try again" />}
              </p>
            )}
            {ok && v.note && <p className="dns-notice text-copy text-muted" data-failed-note="">{v.note}</p>}
            {left && <p className="dns-notice" role="status" data-row-left="">{left.title} is no longer among the names that failed most. It stays here, with its earlier count, until you pick another.</p>}
            {ok && rows.length === 0 && <div className="dns-notice"><Reasons v={v} period={period} checked={at} /></div>}
          </>
        )}
        footer={rest && <p className="dns-rest" data-failed-rest="">{rest}</p>}
        renderDetail={rows.length === 0 ? undefined : (row) => (
          <>
            <p className="dns-one" data-failed-name="">
              <b>{row.number} failed lookups{row.left ? ' when last listed' : ''}, {period.toLowerCase()}.</b> Infoblox gives no reason for a single name.
            </p>
            <Reasons v={v} period={period} checked={at} />
          </>
        )}
      />
    </Card>
  )
}

// ---------- zone kpis ----------
//
// The headline already says how many zones have issues and out of how many,
// so this panel no longer repeats those numbers. It says which kinds of issue
// they are, largest first, each opening the zones that have it; then how the
// zones split into forward and reverse, and how many were never checked.

function ZoneKpis({ panelId, held, failed, loading, onOpen }) {
  const { COLORS } = useChartTheme()
  // A load in flight is not a verdict. Without this the panel would print
  // confident zeros (before) or a feed-unavailable notice (now that an
  // unarrived slice reads as 'error') for a read that simply has not finished.
  if (loading) {
    return (
      <Card panelId={panelId} span={2} title="Zone problems" className="flex flex-col justify-between">
        <Skeleton h={200} />
      </Card>
    )
  }
  // Every line here reads the same `zones` feed — a dead read means none of
  // these counts are known, not that they're all zero.
  const { zones, cut } = held.value
  if (failed && !held.old) {
    return (
      <Card panelId={panelId} span={2} title="Zone problems">
        <FeedUnavailable label="Couldn't load Zone problems" reason={COULD_NOT_READ} />
      </Card>
    )
  }

  const { kinds, unchecked, reverse, forward, anomalies, nothing } = zoneCounts(zones, cut)
  const top = kinds[0]?.[1] || 1

  return (
    // All three branches of this component are the SAME panel and carry the
    // same title: they are the loading, the dead-feed and the data views of
    // one tile, so the popup must call it one thing whichever is on screen.
    // It had no heading until GUI audit B11, so a failed read left it blank.
    <Card panelId={panelId} span={2} title="Zone problems" className="flex flex-col">
      <div className="text-note text-muted pt-1 pb-2">Issues by kind</div>
      {kinds.length ? (
        <ul className="dns-kinds" aria-label="Zone issues by kind">
          {kinds.map(([k, n]) => (
            <li key={k}>
              <button type="button" className="dns-kind" onClick={() => onOpen(k)} aria-label={`${issueWord(k)}: ${countOf(n, 'zone')}. Show them.`}>
                <span className="dns-kind-name">{issueWord(k)}</span>
                <span className="dns-kind-n" style={{ '--c': COLORS[PROBLEM_SEV.zoneIssues], '--c-pick': ZONE_ISSUE_COLOR }}>{n.toLocaleString()}</span>
                <i className="dns-kind-bar" aria-hidden="true" style={{ '--w': `${(n / top) * 100}%`, '--c': COLORS[PROBLEM_SEV.zoneIssues] }} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="text-copy text-muted py-2">{nothing}</div>
      )}
      <dl className="dns-split mt-auto">
        <div><dt>Forward</dt><dd>{forward.toLocaleString()}</dd></div>
        <div><dt>Reverse</dt><dd>{reverse.toLocaleString()}</dd></div>
        <div><dt>Unusual settings</dt><dd style={anomalies > 0 ? { color: COLORS.warn } : undefined}>{anomalies.toLocaleString()}</dd></div>
        {unchecked > 0 && <div><dt>Not checked</dt><dd>{unchecked.toLocaleString()}</dd></div>}
      </dl>
      {cut && <p className="mt-1 text-note text-dim">{cutNote(cut)}</p>}
      {held.old && <OldLine at={held.at} />}
    </Card>
  )
}

// ---------- dns services ----------

function DnsServices({ panelId, services }) {
  const rows = services.data?.rows ?? []
  const status = services.data?.status

  const columns = [
    { key: 'name', label: 'Name' },
    { key: 'comment', label: 'Comment', grow: true },
    // Which server group the service runs on. Infoblox sends only the
    // group's id (csp.go normDNSServices), so the id is what there is to show.
    { key: 'pool_id', label: 'Server group', mono: true },
  ]

  return (
    <Card panelId={panelId} span={2} title="DNS Services" right={<span className="text-note text-muted">{rows.length ? countOf(rows.length, 'service') : ''}{services.error && services.data && !services.loading && status !== 'error' ? ' · last check failed, showing data from before' : ''}</span>}>
      {services.loading ? (
        <Skeleton h={180} />
      ) : (services.error && !services.data) || status === 'error' ? (
        <FeedUnavailable label="Couldn't load DNS Services" reason={failReason(services)} />
      ) : rows.length === 0 ? (
        <Empty>No DNS services found</Empty>
      ) : (
        <DataTable rows={rows} columns={columns} maxHeight={320} rowKey={(r, i) => `${r.id ?? ''}|${i}`} />
      )}
    </Card>
  )
}

// ---------- query volume 7d (known-broken feed) ----------

function QueryVolume7d({ panelId, analytics }) {
  // dns-analytics can legitimately return zero rows for a tenant with no query
  // activity — that must render as empty, not as a dead feed. Only a fetch
  // error or an explicit availability:"error" from the backend (a dead
  // cubejs) counts as broken; a genuinely empty "ok" fetch does not.
  const volume = analytics.data?.volume ?? []
  const broken = (!!analytics.error && !analytics.data) || analytics.data?.availability === 'error'
  // `r.hour ?? i` was reading a field these rows have never carried. Verified
  // against the live feed on 2026-08-07: each row is
  // {timestamp, "timestamp.day", total_query_count} — no `hour` anywhere, so
  // every label fell through to the array index and this chart spent its life
  // labelling seven days of traffic 0,1,2,3,4,5,6 on the axis AND in the hover.
  // `hour` stays in the chain because the qps feed does use that name and this
  // panel is the one that would inherit it if the two were ever merged.
  const chartData = dnsVolumeRows(volume)

  return (
    <Card panelId={panelId} span={3} title="Query Volume — 7d">
      {analytics.loading ? (
        <ChartLoading type="timeBars" />
      ) : broken ? (
        // "no data" in the body with "feed unavailable" in small grey beside
        // the title was the wrong way round: the empty-looking half was the
        // one people read.
        <FeedUnavailable label="Couldn't load Query Volume" reason={failReason(analytics)} />
      ) : (
        /* The label is now the day itself, so both the axis and the hover
           have to spell it — an ISO timestamp on the axis would just be a
           different kind of unreadable than the index it replaced. */
        <Chart
          type="timeBars"
          label="Query Volume — 7d"
          data={chartData}
          unit="queries"
          tickFormat={fmtShortDay}
        />
      )}
    </Card>
  )
}

// ---------- zone table ----------

const ZONE_SORTS = [
  { key: 'issues', label: 'Issues', desc: 'most first', asc: 'fewest first', first: 'desc' },
  { key: 'name', label: 'Zone', asc: 'A to Z', desc: 'Z to A' },
  { key: 'view', label: 'DNS view', asc: 'A to Z', desc: 'Z to A' },
  { key: 'cloud', label: 'Cloud', asc: 'A to Z', desc: 'Z to A' },
  { key: 'records', label: 'Records', desc: 'most first', asc: 'fewest first', first: 'desc' },
  { key: 'ttl', label: 'Cache time', asc: 'shortest first', desc: 'longest first' },
]
const ISSUES_FIRST = { key: 'issues', dir: 'desc' }

// One zone: what is known about it and what can be done. Every link carries the
// zone's own id, so the same name in another view is never opened instead.
// A zone that is not in the zone read any more offers nothing to do.
function ZoneDetail({ row, gone, checked, shared, copyBusy, onCopy, onCompare }) {
  const z = row.raw
  const ttl = ttlValue(z.ttl)
  const neg = ttlValue(z.neg_ttl)
  return (
    <div className="dns-zone">
      <DetailList rows={[
        ['DNS view', z.view],
        ['Issues', hasIssues(z) ? <span key="i" style={{ color: ZONE_ISSUE_COLOR }}>{z.issues.map(issueWord).join(', ')}</span> : z.anomaly ? 'Unusual settings' : ttlChecked(z) ? 'None' : 'Not checked: it publishes no cache time'],
        ['Cache time', ttl === null ? null : cacheTime(ttl)],
        ['Remembers “not found” for', neg === null ? null : cacheTime(neg)],
        ...(row.number ? [['Records', row.number]] : []),
        ...(z.cloud ? [['Cloud', <span key="c" title={z.cloud_detail || undefined}>{z.cloud}</span>]] : []),
        ['Last checked', checked ? whenRead(checked) : null],
      ]} />
      {!gone && <><Actions key={row.id} kind="zone" q={z.fqdn} id={z.id}>
        {z.id && <a className="text-copy text-link underline underline-offset-2" href={recordsHref(z)}>Edit its records</a>}
        <ItemLink kind="zone" value={z.fqdn} id={z.id} view={z.view} className="text-copy underline">Open {z.fqdn}</ItemLink>
      </Actions>
      <div className="item-actions">
        <button type="button" className="text-copy text-link underline underline-offset-2" disabled={copyBusy} onClick={() => onCopy(z)}>Copy or move this zone</button>
        {shared && <button type="button" className="text-copy text-link underline underline-offset-2" onClick={() => onCompare(z)}>Compare its views</button>}
      </div></>}
    </div>
  )
}

function ZoneTable({ panelId, held, failed, issuesOnly, landing, jumpedFor, redrawn, loading, readError, dnssec, signed, signingFailed, advanced, comparing, setComparing, copying, setCopying, copyBusy, host, onRetry }) {
  const { zones, cut } = held.value
  // `issues=1` lists every zone with an issue; `issues=<kind>` (from Zone
  // problems) lists the zones with that one kind.
  // `issues=dnssec` lists public zones that are not signed, from the signing
  // feed, because only that feed marks which names are public.
  const notSigned = issuesOnly === 'dnssec'
  const kind = issuesOnly && issuesOnly !== '1' && !notSigned ? issuesOnly : null

  const base = useMemo(() => {
    if (notSigned) {
      const byId = new Map(zones.map((z) => [z.id, z]))
      return signing({ data: signed.value }).publicRows
        .filter((r) => r.dnssec_status === 'UNSIGNED')
        .map((r) => ({ ...r, ...byId.get(r.id) }))
    }
    return issuesOnly ? zones.filter((z) => hasIssues(z) && (!kind || z.issues.includes(kind))) : zones
  }, [zones, issuesOnly, kind, notSigned, signed.value])
  const shared = useMemo(() => sharedZones(zones), [zones])
  const read = useMemo(() => zoneRows(base, { notSigned }).map((r) => (
    advanced && r.raw.cloud ? { ...r, extra: <span title={r.raw.cloud_detail || undefined}>{r.raw.cloud}</span> } : r)), [base, notSigned, advanced])
  const [rows, onShown, left] = useKeptRow(read, { scope: issuesOnly })

  // Arriving on a filtered address: the list in view once its feed has loaded.
  // Once per address, so neither a 30s poll nor a switch of the view moves the
  // page. Coming back to it with Back, the list finds its own place.
  const listLoading = notSigned ? dnssec.loading : loading
  const stateKey = zonesKey(issuesOnly)
  // Only the list this panel was drawn again with stays put, not the next filter's.
  const [stay, setStay] = useState(redrawn ? issuesOnly : null)
  if (stay !== null && stay !== issuesOnly) setStay(null)
  useEffect(() => {
    if (!landing) { jumpedFor.current = null; return }
    if (listLoading || jumpedFor.current === landing) return
    jumpedFor.current = landing
    jumpToPanel(panelId)
  }, [landing, listLoading, panelId, jumpedFor])

  const failedNow = notSigned ? signingFailed : failed
  const landingWhat = notSigned ? 'public zones not signed' : kind ? `zones with this problem: ${issueWord(kind)}` : 'zones with DNS timing problems'
  // Nothing on screen and the last read failed: not known, never "none".
  const listFailed = read.length === 0 && failedNow
  const uncheckedCount = notSigned ? 0 : zones.length - zones.filter(ttlChecked).length
  const n = read.length
  const landingLine = listLoading ? `Checking ${landingWhat}…`
    : listFailed ? `Could not load zones, so the ${landingWhat} are not known.`
    : n === 0 ? `${cut && !notSigned ? `Found no ${landingWhat} in the first ${cut.toLocaleString()} zones` : `No ${landingWhat}`}.${uncheckedCount ? ` ${countOf(uncheckedCount, 'zone')} could not be checked.` : ''}`
    : `Showing ${n.toLocaleString()} ${n === 1 ? landingWhat.replace('zones', 'zone') : landingWhat}.${uncheckedCount && !kind ? ` ${countOf(uncheckedCount, 'zone')} could not be checked.` : ''}${failedNow ? ' The latest read failed, so this list may be out of date.' : ''}`
  // The unsigned list comes from the signing feed, which can be cut short.
  const landingNote = listLoading || listFailed ? '' : notSigned ? readNote(signed.value, 'zones') : cutNote(cut)
  const at = notSigned ? signed.at : held.at

  const showAll = () => {
    window.location.hash = 'dns'
    // The button goes away with the filter; the panel takes the focus.
    const panel = document.querySelector(`[data-panel-id="${panelId}"]`)
    panel?.setAttribute('tabindex', '-1')
    panel?.focus({ preventScroll: true })
  }
  // A tool opens above the list, which can be well above the zone it is for.
  const toTool = () => setTimeout(() => jumpToPanel(panelId), 0)
  const copy = (z) => { setComparing(null); setCopying(z) }
  const why = notSigned ? failReason(dnssec) : readError || COULD_NOT_READ
  const retry = notSigned ? dnssec.refetch : onRetry

  const summary = (
    <>
      {issuesOnly && (
        <span role="status" data-landing-filter className="dns-landing">
          <span>{landingLine}{landingNote && ` ${landingNote}`}</span>{' '}
          <button type="button" className="text-link underline whitespace-nowrap px-1 py-1.5" onClick={showAll}>Show all</button>
        </span>
      )}
      {!issuesOnly && cut && <span className="block mt-1">{cutNote(cut)}</span>}
      <span className="dns-links">
        {/* Offered only when some zone name is in two or more views. */}
        {shared.size > 0 && (
          <button type="button" aria-expanded={!!comparing} onClick={() => setComparing(comparing ? null : {})}
            title="The same zone name in two views: see which records differ">
            Compare views
          </button>
        )}
        <button type="button" aria-expanded={!!copying} onClick={() => { if (copying) setCopying(null); else copy({}) }}
          disabled={copyBusy || (!copying && (listLoading || listFailed || !zones.length))}>
          Copy or move
        </button>
        <a href="#protected-names">Check risky names</a>
      </span>
    </>
  )
  const nothing = listLoading && !read.length ? <Skeleton h={250} />
    : listFailed ? <FeedUnavailable label="Couldn't load DNS zones" reason={why} onRetry={retry} />
    : !rows.length ? <Empty>{zones.length ? 'no zones match' : 'No DNS zones found'}</Empty> : null

  return (
    <Card panelId={panelId} span={6} className="dns-list" panelName="DNS Zones">
      <ToolSlot host={host} />
      {nothing ? (
        <div className="ev" data-solo="">
          <section className="ev-list">
            {/* A list that failed or has not arrived has no count: a dash, not 0 (B2). */}
            <div className="ev-head"><div className="ev-title"><h2>DNS zones</h2><span className="ev-count">{countOf(listLoading || listFailed ? null : 0, 'zone')}</span></div><div className="ev-summary">{summary}</div></div>
            <div className="ev-pad">{nothing}</div>
          </section>
        </div>
      ) : (
        <EvidenceList
          key={issuesOnly}
          stateKey={stateKey}
          label="DNS zones"
          summary={summary}
          rows={rows}
          sorts={advanced ? ZONE_SORTS.filter((s) => rows.some((r) => r.sort[s.key] != null && r.sort[s.key] !== '')) : NO_SORTS}
          firstSort={ISSUES_FIRST}
          more={cut && !notSigned ? 'maybe' : false}
          arriving={stay === null}
          groupLabel="All DNS views"
          alwaysFind
          findLabel="Filter zones"
          stale={failedNow ? <>{oldLine(at)} {isNoPermission(why) ? noPermissionText(why) : <button type="button" className="text-link underline underline-offset-2" onClick={retry}>Try again</button>}</> : null}
          notices={left && <p className="dns-notice" role="status" data-row-left="">{left.title} is no longer in this list. It stays here until you pick another.</p>}
          hold
          onShown={onShown}
          renderDetail={(row) => <ZoneDetail row={row} gone={row.left && !zones.some((z) => z.id === row.raw.id)} checked={at} shared={shared.has(row.raw.id)} copyBusy={copyBusy}
            onCopy={(z) => { copy(z); toTool() }} onCompare={(z) => { setComparing(z); toTool() }} />}
        />
      )}
    </Card>
  )
}

// ---------- dnssec health ----------

const DNSSEC_CAP = 150

function DnssecHealth({ panelId, dnssec, signed: last, failed: failedNow }) {
  const { COLORS } = useChartTheme()
  // The same counts as the Signing headline, from the same helper.
  // The last ones that could be read stay when a refresh fails.
  const data = last.value
  const { rows, publicRows, signed: signedCount, unsigned: unsignedCount, internal: internalCount } = signing({ data })
  const failed = failedNow && !last.old
  const cut = cutAt(data)
  const signedShare = publicRows.length ? (signedCount / publicRows.length) * 100 : null

  // This panel used to say "worst 150" over `unsigned.slice(0, DNSSEC_CAP)` of
  // whatever order the upstream happened to return. Checked the live payload on
  // 2026-08-07: a row carries fqdn, view, id, dnssec_status and
  // dnssec_signing_policy, and nothing else. There is no severity, no age, no
  // record count — nothing that ranks one unsigned zone above another, so
  // "worst" was a claim the data cannot make and the cut was also non-repeatable
  // between reloads. Sorting A–Z cannot invent severity, but it does make the
  // 150 you see the same 150 every time, and the header now says which 150 they
  // are. If the upstream ever adds a real severity field, sort by that instead
  // and the header should say so.
  const unsigned = publicRows
    .filter((r) => r.dnssec_status === 'UNSIGNED')
    .sort((a, b) => String(a.fqdn ?? '').localeCompare(String(b.fqdn ?? '')))
  const shown = unsigned.slice(0, DNSSEC_CAP)

  const tableRows = shown.map((r, i) => ({
    id: r.id,
    fqdn: r.fqdn,
    view: r.view,
    dnssec_status: r.dnssec_status,
    dnssec_signing_policy: r.dnssec_signing_policy || '—',
    _k: `${r.fqdn ?? ''}|${i}`,
  }))

  const columns = [
    { key: 'fqdn', label: 'Zone', mono: true, grow: true, render: itemCell('zone', (r) => ({ id: r.id }), { mono: true }) },
    { key: 'view', label: 'View', mono: true, maxCh: 22 }, // measured: opaque resource path overflows the card; cap it
    { key: 'dnssec_signing_policy', label: 'Signing rule' },
  ]

  return (
    <Card
      panelId={panelId}
      span={2}
      title="Zone signing"
      right={
        <span className="text-note text-muted">{dnssecPanelLabel(unsigned.length, DNSSEC_CAP)}{cut !== null && unsigned.length > 0 ? ' in the zones read' : ''}</span>
      }
    >
      {dnssec.loading ? (
        <Skeleton h={280} />
      ) : failed ? (
        <FeedUnavailable label="Couldn't load Zone signing" reason={failReason(dnssec)} />
      ) : rows.length === 0 ? (
        <Empty>No zone signing information</Empty>
      ) : (
        <>
          {/* Not signed leads, in amber when there are any: it is the one
              that needs a look. Signed is never green: a count of signed
              zones is not good news when most public ones are not. */}
          <dl className="dns-stats">
            <div>
              <dt>Not signed</dt>
              <dd style={unsignedCount > 0 ? { color: COLORS.warn } : undefined}>{plusIf(data, unsignedCount)}</dd>
            </div>
            <div>
              <dt>Signed</dt>
              <dd>{plusIf(data, signedCount)}</dd>
            </div>
            {signedShare != null && (
              <div>
                <dt><Tip tip={`Of the ${publicRows.length.toLocaleString()} zones with public names${cut !== null ? ' that were read' : ''}.`}>{cut !== null ? 'Signed share of those read' : 'Signed share'}</Tip></dt>
                <dd>{signedShare.toFixed(1)}%</dd>
              </div>
            )}
            <div>
              <dt><Tip tip="Reverse zones and names such as .local or .lab, which need no signing.">Internal</Tip></dt>
              <dd className="text-muted">{plusIf(data, internalCount)}</dd>
            </div>
          </dl>
          {publicRows.length === 0 ? (
            <Empty>{cut !== null ? 'no zones with public names in the part read' : 'no zones with public names'}</Empty>
          ) : unsigned.length === 0 ? (
            <Empty>{cut !== null ? 'no unsigned public zones in the part read' : 'all zones with public names are signed'}</Empty>
          ) : (
            <DataTable rows={tableRows} columns={columns} maxHeight={260} rowCap={DNSSEC_CAP} rowKey={(r) => r._k} />
          )}
          {cut !== null && (
            <p data-signing-partial="" className="mt-1 text-note text-dim">
              {readNote(data, 'zones')} An unsigned zone may be missing from this list.
            </p>
          )}
          {last.old && <OldLine at={last.at} />}
        </>
      )}
    </Card>
  )
}

// ---------- rpz policy zones ----------

// Infoblox sends these in capitals ("HIGH", "NONE"). Shown as words, in
// sentence case; an override Infoblox names in DNS terms says what it does
// (GUI audit B10).
const sentence = (v) => (v ? String(v).charAt(0).toUpperCase() + String(v).slice(1).toLowerCase() : '—')
// Where a blocklist comes from, as Infoblox names it in `type`.
const RPZ_SOURCE = {
  local: 'Your own list',
  feed: 'Threat feed',
  fireeye: 'FireEye feed',
}

const RPZ_OVERRIDE = {
  NONE: 'As each entry says',
  NXDOMAIN: 'Answers "name not found"',
  NODATA: 'Answers "no records"',
  PASSTHRU: 'Lets it through',
  DROP: 'Drops the lookup',
  TCP_ONLY: 'Asks again over TCP',
}

function RpzPanel({ panelId, rpz }) {
  const rows = rpz.data?.rows ?? []
  const total = rpz.data?.count ?? rows.length
  // Same errRows() contract as DnssecHealth — status:"error" at HTTP 200.
  const status = rpz.data?.status

  const tableRows = rows.map((r, i) => ({
    fqdn: r.fqdn,
    severity: sentence(r.severity),
    policy_override: RPZ_OVERRIDE[String(r.policy_override ?? '').toUpperCase()] ?? sentence(r.policy_override),
    type: RPZ_SOURCE[String(r.type ?? '').toLowerCase()] ?? (r.type ? sentence(r.type) : '—'),
    disabled: r.disabled ? 'Disabled' : 'Enabled',
    _k: `${r.fqdn ?? ''}|${i}`,
  }))

  const columns = [
    { key: 'fqdn', label: 'Zone', mono: true, grow: true },
    { key: 'severity', label: 'Severity' },
    // What the server does with a blocked name, and where the list comes
    // from, in words (GUI audit B10: "Override None", "Type local").
    { key: 'policy_override', label: 'Action' },
    { key: 'type', label: 'Source' },
    { key: 'disabled', label: 'Status' },
  ]

  return (
    <Card panelId={panelId} span={3} title="Blocklist zones" right={<span className="text-note text-muted">{rows.length ? countOf(countPlus(rpz.data, total), 'zone') : ''}{rpz.error && rpz.data && !rpz.loading && status !== 'error' ? ' · last check failed, showing data from before' : ''}</span>}>
      {rpz.loading ? (
        <Skeleton h={200} />
      ) : (rpz.error && !rpz.data) || status === 'error' ? (
        <FeedUnavailable label="Couldn't load Blocklist zones" reason={failReason(rpz)} />
      ) : rows.length === 0 ? (
        <Empty>No blocklist zones</Empty>
      ) : (
        <DataTable rows={tableRows} columns={columns} maxHeight={260} rowKey={(r) => r._k} />
      )}
    </Card>
  )
}

// ---------- dtc load-balanced names ----------

function DtcLbdnPanel({ panelId, dtcLbdn }) {
  const rows = dtcLbdn.data?.rows ?? []
  const total = dtcLbdn.data?.count ?? rows.length
  // Same errRows() contract as DnssecHealth/RpzPanel — status:"error" at HTTP 200.
  const status = dtcLbdn.data?.status

  const tableRows = rows.map((r, i) => ({
    name: r.name,
    dtc_policy: r.dtc_policy || '—',
    precedence: r.precedence,
    ttl: cacheTime(r.ttl),
    disabled: r.disabled ? 'Disabled' : 'Enabled',
    _k: `${r.name ?? ''}|${i}`,
  }))

  const columns = [
    { key: 'name', label: 'Name', mono: true, grow: true, render: itemCell('address', undefined, { mono: true }) },
    { key: 'dtc_policy', label: 'Policy' },
    // "Priority", not Infoblox's "Precedence" (GUI audit B10).
    { key: 'precedence', label: 'Priority', align: 'right', mono: true },
    { key: 'ttl', label: 'Cache time', mono: true, align: 'right' },
    { key: 'disabled', label: 'Status' },
  ]

  return (
    <Card panelId={panelId} span={3} title="Load-balanced names" right={<span className="text-note text-muted">{rows.length ? countOf(countPlus(dtcLbdn.data, total), 'name') : ''}{dtcLbdn.error && dtcLbdn.data && !dtcLbdn.loading && status !== 'error' ? ' · last check failed, showing data from before' : ''}</span>}>
      {dtcLbdn.loading ? (
        <Skeleton h={200} />
      ) : (dtcLbdn.error && !dtcLbdn.data) || status === 'error' ? (
        <FeedUnavailable label="Couldn't load Load-balanced names" reason={failReason(dtcLbdn)} />
      ) : rows.length === 0 ? (
        <Empty>No load-balanced names</Empty>
      ) : (
        <DataTable rows={tableRows} columns={columns} maxHeight={260} rowKey={(r) => r._k} />
      )}
    </Card>
  )
}
