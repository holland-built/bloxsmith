import { threatDays } from '../lib/trafficCharts.js'
import AboutPage from '../components/AboutPage.jsx'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { itemCell } from '../components/itemCell.jsx'
import { isNoPermission, noPermissionText, useApi } from '../lib/api.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { isWebsite, siteOf, useBlock } from '../lib/websiteBlock.js'
import { PageTitle, ReadOnlyNote } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import { Drawer } from '../components/ax/Dialog.jsx'
import Button from '../components/ax/Button.jsx'
import EvidenceList, { StatusTag } from '../components/EvidenceList.jsx'
import ItemLink from '../components/ItemLink.jsx'
import { DetailList } from '../components/ItemPage.jsx'
import { Fold, KeepPlace } from '../components/PageFolds.jsx'
import { setView, useView } from '../lib/view.js'
import { eventNames, EVENT_SORTS, eventRows, MOST_SERIOUS, NEWEST, nothingLine, riskRank as sevRank, sayList, seriousLeftOut, summaryLine } from '../lib/securityEvents.js'
import { useChartTheme, Card, CardGrid, Empty, hiddenPanelGroup, Skeleton, FeedUnavailable } from '../components/ui.jsx'
import { fmtShortDay } from '../lib/chartFormat.js'
import Chart, { ChartLoading } from '../components/Chart.jsx'
import { DataTable } from '../components/DataTable.jsx'
import { SERVICE_GROUPS, useOwnedServices } from '../lib/services.js'
import { countedOf, isSample, knownTotal, sampleCountLabel, sampleScopeNote, shownNote, totalEventsTile } from '../lib/sampleCount.js'
import { DASH } from '../lib/measured.js'
import { inventoryRow } from '../lib/securityInventory.js'
import { useSavedChartPanels } from '../components/useSavedChartPanels.jsx'
import { SecurityHeadline } from './SecurityHeadline.jsx'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { jumpToPanel } from '../lib/jumpToPanel.js'
import { formatDay, formatTime, formatWhen } from '../lib/dates.js'

// A single frozen empty array, shared by every `?? NO_ROWS` fallback below.
// `?? []` builds a NEW array on every render, so any useMemo depending on that
// value recomputed every render and memoized nothing — oxlint reports it as
// "depends on `rows`, which changes every render". One stable reference makes
// the dependency honest instead of suppressing the warning. When data IS
// present the reference is the fetch hook's own array, which is already stable
// between renders, so the memo now works in both states.
const NO_ROWS = Object.freeze([])

const SEV_ORDER = ['critical', 'high', 'medium', 'low']

function sevColorMap(COLORS) {
  return { critical: COLORS.crit, high: COLORS.sevHigh, medium: COLORS.warn, low: 'var(--color-muted)' }
}

// The last good answer, kept while a later one fails: the server reports a
// failed read as a 200 with availability "error", which would otherwise empty
// the list somebody is reading. Nothing of one Infoblox account is kept for the
// next. `dead`: there is nothing to show. `old`: what shows is an earlier answer.
function useHeld(api) {
  const good = useRef(null)
  const [dropped, setDropped] = useState(null)
  if (api.data && api.data.availability !== 'error') good.current = api.data
  else if (!api.data && !api.error) good.current = null
  useEffect(() => {
    const drop = () => setDropped(good.current)
    window.addEventListener('bx:tenant-changed', drop)
    return () => window.removeEventListener('bx:tenant-changed', drop)
  }, [])
  const held = good.current && (good.current === api.data || good.current !== dropped) ? good.current : null
  const refused = api.data?.availability === 'error'
  return { ...api, data: held ?? api.data, error: api.error ?? (refused ? new Error(api.data.reason || '') : null),
    dead: !api.loading && !held && (refused || !!api.error), old: !api.loading && !!held && (refused || !!api.error) }
}

const whenRead = (at) => (at.toDateString() === new Date().toDateString() ? `today, ${formatTime(at)}` : formatWhen(at))
// A failed panel asks for its own reading again, never the whole page's. While
// the app is already asking by itself, the panel says that instead.
const again = (api) => (api.retrying ? undefined : () => api.refetch())

// What a closed name in Novice says when its panel could not be read.
const NOT_READ = "Couldn't read it"
const failedWord = (api, bad) => (api.loading ? null : bad || (api.error && !api.data) ? NOT_READ : api.error ? 'Older reading' : null)

// ---------- main ----------

export default function Security() {
  // Charts added from Build a chart; they join the grid as ordinary panels.
  const savedCharts = useSavedChartPanels('security')
  const hub = useHeld(useApi('/api/hub/security'))
  const advanced = useView() === 'advanced'
  // Overview's "critical or high" link. The plain read lists only the newest
  // 50 events, so this asks for every counted critical or high event.
  const landing = useHashParams().severity === 'high'
  const landingHub = useHeld(useApi(landing ? '/api/hub/security?severity=high' : null))
  const threats = useApi('/api/csp/threats', { poll: 30000 })
  const lookalikes = useApi('/api/lookalikes')
  // Axur is a separate vendor, deliberately polled far slower than the CSP
  // feeds beside it: the counts cover a 30-day window and move in hours.
  const axur = useApi('/api/axur', { poll: 300000 })
  const insights = useApi('/api/insights')
  const ctem = useApi('/api/csp/ctem-exposure', { poll: 30000 })
  const assetInsights = useApi('/api/csp/asset-insights', { poll: 30000 })
  const exposures = useApi('/api/csp/exposures', { poll: 30000 })
  const assetRisk = useApi('/api/csp/asset-risk', { poll: 30000 })
  const exposedHostnames = useApi('/api/csp/exposed-hostnames', { poll: 30000 })
  const exposedIps = useApi('/api/csp/exposed-ips', { poll: 30000 })
  const ctemAssets = useApi('/api/csp/ctem-assets', { poll: 30000 })
  // The seven-section security rollup. Registered since the Go rewrite and
  // called by nothing until #152. One request, not seven: the Go side fans its
  // upstream reads out concurrently (measured 1.57s -> 0.54s cold), which is
  // what made it affordable on a tab that already holds eleven feeds.
  const hubDomains = useApi('/api/hub/domains', { poll: 60000 })
  const [acks, setAcks] = useState({})
  // Nothing said about one account's events is kept for the next.
  const names = useRef(null)
  names.current ??= eventNames()
  useEffect(() => {
    const drop = () => { names.current = eventNames(); setAcks({}) }
    window.addEventListener('bx:tenant-changed', drop)
    return () => window.removeEventListener('bx:tenant-changed', drop)
  }, [])
  // One shared read of /api/service-inventory per page load — deliberately not
  // useApi(), which would join the 30s poll above for an answer that cannot
  // change while the page is open.
  const owned = useOwnedServices()

  const events = Array.isArray(hub.data?.events) ? hub.data.events : NO_ROWS
  const serious = Array.isArray(landingHub.data?.events) ? landingHub.data.events : NO_ROWS
  const ids = useMemo(() => names.current('plain', events), [events])
  const seriousIds = useMemo(() => names.current('high', serious), [serious])

  // The order reads top to bottom: what is happening now (events, the threat
  // feed, IQ), then outside threats (lookalikes, suppliers), then what is
  // exposed, and last what is configured. Each has the name it goes by in
  // Novice and what that name says when its reading failed.
  const hubFailed = hub.dead ? NOT_READ : hub.old ? 'Older reading' : null
  const surfaceDead = [exposedHostnames, exposedIps].filter((f) => !f.loading && ((f.error && !f.data) || f.data?.availability === 'error')).length
  const others = [
    ['Threat list activity', failedWord(threats, threats.data?.status === 'error'), <ThreatFeed key="security-threat-feed-activity" panelId="security-threat-feed-activity" threats={threats} />],
    ['Threat insights', failedWord(insights, insights.data?.availability === 'error'), <InsightsPanel key="security-soc-insights" panelId="security-soc-insights" insights={insights} />],
    ['Lookalike domains', failedWord(lookalikes, !!lookalikes.data?.unavailable && !lookalikes.data.not_entitled), <LookalikeTable key="security-lookalike-domains" panelId="security-lookalike-domains" lookalikes={lookalikes} />],
    ['Axur supplier risk', failedWord(axur, !!axur.data?.unavailable), <AxurPanel key="security-axur-incidents" panelId="security-axur-incidents" axur={axur} />],
    ['Exposures', failedWord(exposures, exposures.data?.availability === 'error'), <ExposuresPanel key="security-exposures" panelId="security-exposures" exposures={exposures} />],
    ['Device risk', failedWord(assetRisk, assetRisk.data?.status === 'error'), <AssetRiskPanel key="security-asset-risk" panelId="security-asset-risk" assetRisk={assetRisk} />],
    ['Exposure by severity', failedWord(ctem, ctem.data?.status === 'error'), <CtemPanel key="security-ctem-exposure" panelId="security-ctem-exposure" ctem={ctem} />],
    ['Device insights', failedWord(assetInsights, assetInsights.data?.status === 'error'), <AssetInsights key="security-asset-insights" panelId="security-asset-insights" assetInsights={assetInsights} />],
    ['Exposed surface', surfaceDead === 1 ? "Couldn't read all of it" : failedWord(exposedHostnames, surfaceDead === 2) ?? failedWord(exposedIps), <ExposedSurfacePanel key="security-exposed-surface" panelId="security-exposed-surface" hostnames={exposedHostnames} ips={exposedIps} />],
    ['Devices checked for exposure', failedWord(ctemAssets, ctemAssets.data?.status === 'error'), <CtemAssetsPanel key="security-ctem-assets" panelId="security-ctem-assets" ctemAssets={ctemAssets} />],
    ['Security inventory', failedWord(hubDomains, hubDomains.data?.availability === 'error'), <SecurityInventory key="security-inventory" panelId="security-inventory" hub={hubDomains} />],
  ]
  // All three read /api/hub/security -> dns_event, which the forwarding-proxy
  // tier produces. Hidden as one group, and only when the inventory read
  // authoritatively says neither dfp nor orpheus is deployed. Then there is one
  // row in place of the three, in both views.
  const fromHub = hiddenPanelGroup({
    ...SERVICE_GROUPS.threatDefense,
    state: owned,
    children: [
      <TriageInbox key="security-triage-inbox" panelId="security-triage-inbox" hub={landing ? landingHub : hub} events={landing ? serious : events} ids={landing ? seriousIds : ids} landing={landing} advanced={advanced} acks={acks} setAcks={setAcks} />,
      <KpiStack key="security-response-summary" panelId="security-response-summary" hub={hub} events={events} ids={ids} acks={acks} />,
      <SeverityHero key="security-threat-events" panelId="security-threat-events" hub={hub} events={events} />,
    ],
  })
  const trouble = <SharedRead hub={hub} landingHub={landing ? landingHub : null} advanced={advanced} hidden={fromHub.length < 3} />

  return (
    <KeepPlace when={[advanced, hub.dead, hub.old, landingHub.dead, landingHub.old].join()}>
    <div data-layout="record" className="w-full px-6 py-5">
      {/* The headline answers "am I under attack, and what needs action" in
          five numbers, each read from a feed this page already loads and each
          a jump to the panel it came from. Same look as Overview's tiles. In
          Novice the events' own numbers are the line under the list's name. */}
      <div className="ov-look sec-top">
        <div className="ov-head">
          <PageTitle>Security events</PageTitle>
          <UpdatedPill api={{ ...hub, data: hub.dead ? null : hub.data }} tip="When the security summary last arrived. It is read again when the page opens." />
        </div>
        <AboutPage page="Security events" />
        {advanced && <SecurityHeadline hub={hub} lookalikes={lookalikes} exposures={exposures} axur={axur} />}
      </div>
      {trouble}
      {/* Every direct child of a grid with a layoutKey carries its own panelId:
          CardGrid applies the saved order to its React children by reading
          `props.panelId` off them, while it reads the live order off the DOM. A
          wrapper whose id only exists on the <Card> inside it is visible to the
          second and invisible to the first, and the panel jumps to the end on
          reload. Each wrapper below forwards the id to its Card. One grid in
          both views, so the list is the same list after a switch. */}
      <CardGrid layoutKey="security" plain={!advanced}>
        {advanced ? fromHub : fromHub.slice(0, 1)}
        {advanced && others.map(([, , panel]) => panel)}
        {advanced && savedCharts}
      </CardGrid>
      {!advanced && (
        <div className="net-folds">
          {fromHub.length > 1 && <Fold name="Response summary" failed={hubFailed}>{fromHub[1]}</Fold>}
          {fromHub.length > 1 && <Fold name="Threat events by hour" failed={hubFailed}>{fromHub[2]}</Fold>}
          {others.map(([name, failed, panel]) => <Fold key={name} name={name} failed={failed}>{panel}</Fold>)}
          {savedCharts.map((c) => <Fold key={c.key} name={c.props.chart.title}>{c}</Fold>)}
          <p className="net-more">
            To see every panel at once, move, resize or hide one, or sort and filter the list,{' '}
            <button type="button" className="text-link underline underline-offset-2" onClick={() => setView('advanced')}>switch to Advanced</button>.
          </p>
        </div>
      )}
    </div>
    </KeepPlace>
  )
}

// ---------- the shared read ----------

// One read feeds the list, two panels and two headline numbers, and the critical
// or high list (severity=high) is a read of its own. When either fails, this one
// line says what could not be read, and what is older and from when, with the
// only Try again. What is not on the page (`hidden`, or Novice) is not named.
function SharedRead({ hub, landingHub, advanced, hidden }) {
  const refused = (f) => isNoPermission(f.error)
  const failed = [
    { f: landingHub, parts: hidden ? [] : ['Latest requests'] },
    { f: hub, parts: [
      ...(hidden ? [] : [...(landingHub ? [] : ['Latest requests']), 'Response summary', 'Threat events by hour']),
      ...(advanced ? ['the Critical or high and Blocked numbers'] : []),
    ] },
  ].filter(({ f, parts }) => parts.length && (f?.dead || f?.old))
  if (!failed.length) return null
  // Two reads that went the same way are said in one sentence.
  const said = new Map()
  for (const { f, parts } of failed) {
    const how = f.dead ? 'could not be read.' : `could not be refreshed and show ${f.readAtRef.current ? `the reading from ${whenRead(f.readAtRef.current)}` : 'an earlier reading'}.`
    const why = refused(f) ? noPermissionText(f.error) : f.error?.message ?? ''
    const key = JSON.stringify([how, why])
    said.set(key, { how, why, parts: [...(said.get(key)?.parts ?? []), ...parts] })
  }
  const retry = failed.map(({ f }) => f).filter((f) => !refused(f))
  return (
    <div role="status" data-shared-read={failed.some(({ f }) => f.dead) ? 'dead' : 'old'} className="sec-read">
      <div>
        {[...said].map(([key, { how, why, parts }]) => {
          const names = sayList(parts)
          return <p key={key}><b>{names[0].toUpperCase() + names.slice(1)} {how}</b>{why && ` ${/[.!?]$/.test(why) ? why : `${why}.`}`}</p>
        })}
      </div>
      {retry.length > 0 && (retry.some((f) => f.retrying) ? <span className="text-muted">Trying again…</span> : <Button onClick={() => retry.forEach((f) => f.refetch())} label="Try again" />)}
    </div>
  )
}

// In place of a panel's numbers when the shared read failed. The line above has
// the reason and the one Try again.
function NotRead() {
  return <p data-not-read="" className="text-copy text-muted">Not known, because the security events could not be read.</p>
}

// ---------- severity hero ----------

// How many events this hour the page's figures speak for: the rows counted,
// the severity legend, or the total of a window that was read whole, whichever
// is most. The hour chart's heading, Total events and the "showing" notes all
// use it, so one screen says one number (GUI audit R3-C2).
function eventsCovered(d) {
  const legend = SEV_ORDER.reduce((n, s) => n + (Number(d?.counts?.[s]) || 0), 0)
  const whole = isSample(d) ? 0 : knownTotal(d) ?? 0
  return Math.max(countedOf(d), legend, whole)
}

// Did the answer say how many events there were at all? A reply without its
// list or its count says nothing, which is not 0.
const eventsKnown = (d) => Array.isArray(d?.events) || Number.isFinite(d?.counted) || Number.isFinite(d?.total)

function SeverityHero({ panelId, hub, events }) {
  const counts = hub.data?.counts ?? {}
  // hub.error covers the transport path (any non-2xx, or the 12s abort in
  // lib/api.js) — availability:"error" alone only covers the upstream-
  // reported failure, missing the case where the fetch itself never completed.
  const unavailable = hub.data?.availability === 'error' || (!!hub.error && !hub.data)
  const hourly = useMemo(() => {
    const buckets = new Array(24).fill(0)
    let newest = null
    for (const e of events) {
      const t = e.event_time
      if (t == null || t === '') continue
      let ms = typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : new Date(t).getTime()
      if (isNaN(ms)) continue
      buckets[new Date(ms).getHours()]++
      if (newest === null || ms > newest) newest = ms
    }
    return newest !== null ? buckets.map((v, h) => ({ ...(h === new Date(newest).getHours() ? { latest: true } : {}), hour: new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' }), value: v })) : []
  }, [events])
  const legend = SEV_ORDER.reduce((n, s) => n + (Number(counts[s]) || 0), 0)
  const covered = eventsCovered(hub.data)
  const otherSev = covered - legend
  const barsNote = shownNote(hub.data, 'events', covered)
  // The legend or the total can cover more events than the rows listed (an
  // older payload counts over the whole window). The heading then gives that
  // number, so heading, legend, the note under the bars and Total events agree.
  const headCount = !hub.data?.truncated && covered > countedOf(hub.data)
    ? `${covered.toLocaleString()} events`
    : sampleCountLabel(hub.data, 'events')

  return (
    <Card panelId={panelId} span={4} title="Threat events by hour" right={unavailable || !eventsKnown(hub.data) ? null : <span className="text-note text-muted">{headCount}</span>}>
      {hub.loading ? (
        <ChartLoading type="timeBars" />
      ) : unavailable ? (
        <NotRead />
      ) : events.length === 0 ? (
        <Empty>{nothingLine(hub.data)}</Empty>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mb-3">
            {SEV_ORDER.map((s) => (
              <div key={s} className="flex items-center gap-1.5 text-note text-muted">
                <span className="capitalize">{s}</span>
                <b>{Number.isFinite(counts[s]) ? counts[s] : 'not known'}</b>
              </div>
            ))}
            {/* Events with any other severity (info, blank) are in the bars
                but were in no legend entry, so the legend added up to 6 over
                bars holding 50. */}
            {otherSev > 0 && (
              <div className="flex items-center gap-1.5 text-note text-muted">
                <span>Info or no severity</span>
                <b>{otherSev}</b>
              </div>
            )}
          </div>
          {hourly.length === 0 ? (
            <Empty>No event times found, so there is nothing to chart</Empty>
          ) : (
            /* The bar is a count of flagged lookups in that hour of the
               day, so the unit IS "events" — the same word the panel's own
               right-hand count uses. Recharts' default said `value : 0`. */
            <Chart
              type="timeBars"
              label="Threat events by hour"
              data={hourly.map(({ hour, ...row }) => ({ name: hour, ...row }))}
              unit="events"
            />
          )}
          {/* The legend covers every event counted; the bars are drawn from the
              listed rows only, so they say so. A capped read's longer scope
              sentence is said once, under the Triage Inbox. */}
          {barsNote && <div className="text-note text-dim mt-2">{barsNote}</div>}
        </>
      )}
    </Card>
  )
}

// ---------- kpi stack ----------

function KpiStack({ panelId, hub, events, ids, acks }) {
  const { COLORS } = useChartTheme()
  const d = hub.data ?? {}
  const unackedCrit = events.filter((e, i) => !acks[ids[i]] && String(e.severity).toLowerCase() === 'critical').length

  // The fourth tile was `{ label: 'Total Events', value: d.total ?? events.length }`
  // and `d.total` was the server's row count, so on a capped window it printed
  // the page size under the word "Total". Measured live on 2026-08-20: the cap
  // was being hit and this tile read "Total Events 50" for an hour whose real
  // count had never been asked for.
  //
  // The `?? events.length` fallback is gone with it. That is the shape that let
  // the bug survive a rename: a consumer that substitutes the rows in hand for a
  // missing total is printing the sample under the total's label again.
  const totalCell = totalEventsTile(d, 'Total events', 'Events shown')
  const scopeNote = sampleScopeNote(d, 'events')

  const cells = [
    // Red only when there is something to act on; blocked and logged are
    // counts, not problems, so they stay plain.
    // Worked out from the listed rows only, so it says so when they are not
    // every event counted: beside "Critical 1" a bare 0 read as "nothing to
    // review" (GUI audit R3-C2).
    { label: 'Critical, not yet reviewed', value: Array.isArray(d.events) ? unackedCrit : undefined, color: unackedCrit > 0 ? COLORS.crit : undefined, scope: events.length < eventsCovered(d) ? `of the ${events.length.toLocaleString()} listed` : null },
    // The span is said on each figure: Threat feed activity's own Blocked
    // covers 7 days, and side by side the two read as a contradiction
    // (GUI audit R2-C2). /api/hub/security reads the last hour (server/data.go).
    { label: 'Blocked, last hour', value: d.blocked },
    { label: 'Logged, last hour', value: d.logged },
    { label: sentenceCase(totalCell.label), value: eventsKnown(d) ? totalCell.value : undefined },
  ]

  return (
    <Card panelId={panelId} span={2} title="Response summary">
      {hub.loading ? <Skeleton h={200} /> : hub.data?.availability === 'error' || (hub.error && !hub.data) ? (
        <NotRead />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            {cells.map((c) => (
              <div key={c.label}>
                <div className="text-muted text-note">{c.label}{c.scope ? `, ${c.scope}` : ''}</div>
                <div className="text-figure font-semibold tracking-tight my-1" style={{ color: c.color }}>{Number.isFinite(c.value) ? c.value.toLocaleString() : 'Not known'}</div>
              </div>
            ))}
          </div>
          {/* Blocked and Logged cover every event counted. Unacked Critical
              covers only the listed rows, because acknowledgements are per
              listed row, and its label says so. */}
          {scopeNote && <div className="text-note text-dim mt-3">{scopeNote}</div>}
        </>
      )}
    </Card>
  )
}

const WebsiteReview = lazy(() => import('../components/WebsiteReview.jsx'))

// ---------- block action ----------

// Infoblox sends severities and policy actions in capitals ("HIGH", "BLOCK").
// On screen they read as words, like the chips elsewhere (GUI audit R2-C4).
function sentenceCase(v) {
  const t = String(v ?? '')
  return t ? t[0].toUpperCase() + t.slice(1).toLowerCase() : ''
}
const isBlockedAction = (v) => String(v ?? '').toLowerCase() === 'block'

// The event's way into the review (WebsiteReview.jsx), and where its change stands.
// It sends nothing itself. An event without a website, or with an IP, has none.
function BlockCell({ domain, policyBlocked, account, onOpen }) {
  const { COLORS } = useChartTheme()
  const entry = useBlock(domain)
  if (!isWebsite(domain)) return null
  // A change made on an account no longer in use says nothing about this one.
  const here = entry && (!account.id || entry.account === account.id) ? entry : null
  const open = (label, action) => (
    // Quiet on purpose: a plain text action in the event's details, not a
    // boxed button. Shown at rest, with or without a mouse (GUI audit R2-C1).
    <button type="button" className="sec-block" aria-label={`${label} ${domain}`} data-block-site={domain} onClick={() => onOpen(domain, action)}>{label}</button>
  )
  const said = (words, color, button) => (
    <div className="flex items-center gap-1.5"><span className="text-note" style={{ color }}>{words}</span>{button}</div>
  )
  if (here?.state === 'sending') return said('Sending…', undefined, open('Look', here.action))
  if (here?.state === 'done' && here.action === 'block') return said('On the list', COLORS.ok, open('Unblock', 'unblock'))
  if (here?.state === 'unsure') return said('Not confirmed', COLORS.warn, open('Check the list', here.action))
  if (here?.state === 'refused') return said('Not changed', COLORS.crit, open('Try again', here.action))
  // Already blocked by policy: there is nothing to press (GUI audit R2-C1).
  return policyBlocked ? null : open('Block', 'block')
}

// ---------- triage inbox ----------

// "21", or "the first 150 of 400" when fewer were listed than were counted.
function shownOfCount(listed, count) {
  return listed < count ? `the first ${listed.toLocaleString()} of ${count.toLocaleString()}` : count.toLocaleString()
}

function TriageInbox({ panelId, hub, events, ids, landing, advanced, acks, setAcks }) {
  const ro = useReadOnly()
  const [review, setReview] = useState(null) // { site, action }: the open side panel
  // Another button may be there by the time the panel closes. The side panel
  // then leaves the focus on this card, or on nothing.
  const closeReview = () => {
    const site = review?.site
    setReview(null)
    setTimeout(() => {
      if (![document.body, boxRef.current].includes(document.activeElement)) return
      [...document.querySelectorAll('[data-block-site]')].find((b) => b.dataset.blockSite === site)?.focus()
    })
  }
  const [sevFilter, setSevFilter] = useState('all')
  const scopeNote = sampleScopeNote(hub.data, 'events')
  const unavailable = hub.dead

  const toggleAck = (id) => setAcks((prev) => ({ ...prev, [id]: !prev[id] }))

  const rows = useMemo(() => {
    const keep = landing ? (e) => sevRank(e.severity) <= 1 : sevFilter === 'all' ? undefined : (e) => String(e.severity).toLowerCase() === sevFilter
    return eventRows(events, { ids, keep, seen: acks }).map((r) => ({
      ...r,
      note: [r.time, ...(advanced ? [] : [r.risk]), ...(r.apart ? [r.apart] : []), ...(r.seen ? ['Seen'] : [])].join(' · '),
      extra: advanced ? r.risk : null,
      number: <StatusTag status={r.status} />,
    }))
  }, [events, ids, sevFilter, landing, acks, advanced])

  // Once per arrival, after the list has loaded, so a later read never moves
  // the page.
  const jumped = useRef(false)
  useEffect(() => {
    if (!landing) { jumped.current = false; return }
    if (hub.loading || jumped.current) return
    jumped.current = true
    jumpToPanel(panelId)
  }, [landing, hub.loading, panelId])

  // The same two counts Overview adds up, so the two pages say one number.
  const landingCount = (hub.data?.counts?.critical ?? 0) + (hub.data?.counts?.high ?? 0)
  const landingKnown = Array.isArray(hub.data?.events) && ['critical', 'high'].every((k) => Number.isFinite(hub.data?.counts?.[k]))
  const partial = hub.data?.truncated ? ` Only the newest ${countedOf(hub.data).toLocaleString()} events this hour were read.` : ''
  const landingLine = hub.loading ? 'Checking for critical and high events…'
    : unavailable ? 'Could not load security events, so the critical and high events are not known.'
    // An answer without its counts or its list says nothing, which is not "none".
    : rows.length === 0 && !landingKnown ? 'The answer came without its counts, so the critical and high events are not known.'
    : landingCount === 0 && rows.length === 0 ? (hub.data?.truncated
      ? `No critical or high events in the newest ${countedOf(hub.data).toLocaleString()} events. Older events this hour were not checked.`
      : 'No critical or high events in the last hour.')
    : `Showing ${shownOfCount(rows.length, Math.max(landingCount, rows.length))} critical or high ${landingCount === 1 ? 'event' : 'events'}, critical first.${partial}`

  // A filter chosen here starts the list again on its first row, with the find
  // text and the picked row kept. Its button is drawn again, so it takes the
  // focus back.
  const boxRef = useRef(null)
  const pressed = useRef(null)
  const choose = (s) => { pressed.current = s; if (landing) setHashParams('security', {}); setSevFilter(s) }
  useLayoutEffect(() => {
    if (pressed.current === null) return
    const button = boxRef.current?.querySelector(`[data-severity="${pressed.current}"]`)
    pressed.current = null
    button?.focus({ preventScroll: true })
  }, [sevFilter, landing])

  // Sorted in Advanced, then switched to Novice: the order stays, and so does
  // the box that says it.
  const first = landing ? MOST_SERIOUS : NEWEST
  const [sorted, setSorted] = useState(false)
  const onList = useCallback(({ sort }) => {
    setSorted(!!sort && (sort.key !== first.key || sort.dir !== first.dir))
    return window.location.hash
  }, [first])
  // Only the first list of this visit may bring the page back to its row.
  const listed = rows.length > 0
  const arrived = useRef(false)
  const arriving = !arrived.current
  useEffect(() => { if (listed) arrived.current = true }, [listed])

  const leftOut = !landing && !unavailable && seriousLeftOut(hub.data)
  const at = hub.readAtRef.current
  const summary = (
    <>
      {landing ? (
        <span role="status" data-landing-filter className="net-line net-landing">
          <span>{landingLine}</span>{' '}
          <button type="button" className="text-link underline whitespace-nowrap px-1 py-1.5" onClick={() => { setSevFilter('all'); setHashParams('security', {}) }}>Show all</button>
        </span>
      ) : !hub.loading && !unavailable && (
        <>
          <span className="net-line net-landing" data-sec-summary="">{summaryLine(hub.data)}</span>
          <span className="net-line">Blocked requests were stopped. Logged requests went through.</span>
          {/* The counts cover every event read, the list only the newest of them. */}
          {shownNote(hub.data, 'events', eventsCovered(hub.data)) && <span className="net-line" data-sec-shown="">{shownNote(hub.data, 'events', eventsCovered(hub.data))}</span>}
          {leftOut && (
            <span className="net-line" data-sec-left-out="">
              {leftOut.here.toLocaleString()} of the {leftOut.all.toLocaleString()} critical or high events {leftOut.here === 1 ? 'is' : 'are'} in this list.{' '}
              <button type="button" className="text-link underline whitespace-nowrap px-1 py-1.5" onClick={() => setHashParams('security', { severity: 'high' })}>Show all {leftOut.all.toLocaleString()}</button>
            </span>
          )}
          {scopeNote && <span className="net-line">{scopeNote}</span>}
        </>
      )}
      {(advanced || sevFilter !== 'all') && (
        <span role="group" aria-label="Show by severity" className="sec-severity">
          {['all', ...SEV_ORDER].map((s) => {
            const on = !landing && sevFilter === s
            return (
              <button key={s} type="button" data-severity={s} aria-pressed={on} onClick={() => choose(s)}
                className={`min-h-[24px] px-2 py-1 rounded-control text-note capitalize border pick${on ? ' pick-on' : ''}`}
                style={{ borderColor: on ? 'var(--color-accent-mark)' : 'var(--color-border)', color: on ? 'var(--color-link)' : 'var(--color-muted)' }}>
                {s}
              </button>
            )
          })}
        </span>
      )}
    </>
  )
  const empty = landing ? (!landingKnown ? 'Not known' : hub.data?.truncated ? 'None in the events that were read' : 'None in the last hour')
    : events.length > 0 ? `No ${sevFilter} events in the ${events.length.toLocaleString()} listed` : nothingLine(hub.data)

  return (
    // No title of its own: the list's name is the heading, as in the picked
    // design, and panelName is what Arrange panels calls it.
    <Card innerRef={boxRef} panelId={panelId} span={6} className="net-list sec-list" panelName="Events to check">
      {unavailable ? (
        <div className="ev" data-solo="">
          <section className="ev-list">
            <div className="ev-head"><div className="ev-title"><h2>Latest requests</h2></div><div className="ev-summary">{summary}</div></div>
            <div className="ev-pad"><NotRead /></div>
          </section>
        </div>
      ) : (
        <EvidenceList
          key={landing ? 'landing' : sevFilter}
          stateKey={`security:${landing ? 'high' : ''}`}
          label="Latest requests"
          summary={summary}
          rows={rows}
          loading={hub.loading}
          emptyText={empty}
          sorts={advanced || sorted ? EVENT_SORTS : []}
          firstSort={first}
          address={onList}
          arriving={arriving}
          alwaysFind={advanced}
          findLabel="Find a name or device"
          groupLabel="All responses"
          hold
          goneText="No longer in this list. Pick another request."
          renderDetail={(row) => (
            <EventDetail row={row} advanced={advanced} checked={at ? whenRead(at) : null} onSeen={() => toggleAck(row.id)} ro={ro}
              onOpen={(site, action) => setReview({ site, action })} />
          )}
        />
      )}
      {review && (
        <Drawer appearance="action" onClose={closeReview} aria-label={`${review.action === 'block' ? 'Block' : 'Unblock'} ${review.site}`}>
          <Suspense fallback={<p role="status" className="text-copy">Loading the check…</p>}>
            <WebsiteReview key={review.site} site={siteOf(review.site)} start={review.action} onClose={closeReview} />
          </Suspense>
        </Drawer>
      )}
    </Card>
  )
}

// One request. Everything here came with the event itself: the device is the
// one Infoblox named at that time, never whoever has its address today.
function EventDetail({ row, advanced, checked, onSeen, onOpen, ro }) {
  const name = row.event.qname
  const website = isWebsite(name)
  const stopped = isBlockedAction(row.event.policy_action)
  return (
    <>
      <p className="sec-said" data-response={row.response.word}>{row.response.said}</p>
      <DetailList rows={[
        ['When', row.when],
        ['Risk', row.risk],
        ['Policy', row.policy ?? 'Infoblox did not name one'],
        ['Device at that time', row.device ?? 'Not reported'],
        ...(advanced ? [
          ['Network', row.network ?? 'Not reported'],
          ['Threat list', row.feed ?? 'Not reported'],
          ['Matched on', row.indicator ?? 'Not reported'],
          ['Other requests for this name in the list', row.others.toLocaleString()],
          ['Last checked', checked],
        ] : []),
      ]} />
      <div className="item-actions">
        <Button onClick={onSeen} aria-pressed={row.seen} label={row.seen ? 'Mark as not seen' : 'Mark as seen'} />
        <BlockCell domain={name} policyBlocked={stopped} account={ro} onOpen={onOpen} />
        {name && <ItemLink kind="address" value={name} className="text-copy underline">Look up {website ? 'this website' : 'this address'}</ItemLink>}
        {row.device && <ItemLink kind="address" value={row.device} className="text-copy underline">Look up the device now</ItemLink>}
      </div>
      <p className="sec-small">Seen is for this visit only. It changes nothing in Infoblox and does not block anything.</p>
      {!website && <p className="sec-small">This event has no website name, so there is nothing to block.</p>}
      {row.device && <p className="sec-small">The device is the one named in the event. “Now” opens what has that name or address today, which may be another device.</p>}
      {website && !stopped && <ReadOnlyNote ro={ro} what="You can preview a block, but nothing is added to the list." />}
    </>
  )
}

// ---------- lookalike domains ----------

function LookalikeTable({ panelId, lookalikes }) {
  const { COLORS } = useChartTheme()
  const d = lookalikes.data ?? {}
  const rows = Array.isArray(d.domains) ? d.domains : []

  const columns = [
    { key: 'lookalike', label: 'Lookalike', mono: true, grow: true, sortable: true },
    { key: 'target', label: 'Target', sortable: true },
    {
      key: 'suspicious',
      label: 'Suspicious',
      keep: true,
      sortable: true,
      render: (_v, r) => (
        <span className={r.suspicious ? undefined : 'text-muted'} style={r.suspicious ? { color: COLORS.crit } : undefined}>{r.suspicious ? 'yes' : 'no'}</span>
      ),
    },
  ]

  // "0 detected" is a measurement. When the fetch failed, or upstream declared
  // itself unavailable, nothing was measured — the count is unknown, not zero.
  const counted = (!lookalikes.error || !!lookalikes.data) && !d.unavailable

  return (
    <Card panelId={panelId} span={3} title="Lookalike domains" right={counted ? <span className="text-note text-muted">{rows.length} detected{lookalikes.error ? ' · last check failed, showing data from before' : ''}</span> : null}>
      {lookalikes.loading ? <Skeleton h={220} /> : lookalikes.error && !lookalikes.data ? (
        // Previously byte-identical to a genuinely empty result ("no data") —
        // a dead feed read as a clean estate.
        <FeedUnavailable reason={lookalikes.error.message || undefined} label="Couldn't load Lookalike domain information" onRetry={again(lookalikes)} />
      ) : d.unavailable && !d.not_entitled ? (
        <FeedUnavailable reason={d.unavailable} label="Couldn't load Lookalike Domains service" onRetry={again(lookalikes)} />
      ) : d.unavailable || rows.length === 0 ? (
        <Empty>{d.unavailable || 'No lookalike domains found'}</Empty>
      ) : (
        <DataTable rows={rows} columns={columns} maxHeight={320} rowCap={150} />
      )}
    </Card>
  )
}

// ---------- Axur supplier risk ----------

// Axur is the supply-chain and brand-protection vendor the Infoblox portal
// links out to. This panel is the whole integration on the read side: security
// indicators for each supplier the account monitors, worst first.
//
// WHAT IT USED TO SHOW, AND WHY THAT WAS WRONG. It first counted brand-abuse
// incidents — fake sites, lookalike domains — and reported a correct, permanent
// zero, because this account monitors ten SUPPLIERS and owns no brand assets
// beyond demo placeholders. A panel that can only say zero is worse than no
// panel: zero reads as "all clear" rather than as "nothing is being watched".
//
// ORDERING, and why it is not a risk ranking. Axur's indicators are different
// units — leaked credentials, dark-web mentions, expired certificates — so the
// largest number is not the worst problem, and the count of non-zero types
// measures breadth rather than severity. The rows are ordered by the one
// dimension that IS comparable, exposed credentials, and the heading says so.
// Anything stronger would be a risk score this panel has no basis to compute.
//
// It carries the same discipline as its neighbours — a failed feed never
// renders as a clean zero — plus two states they do not have. Axur is optional,
// so "no credential configured" exists and is NOT a fault; and its supplier
// endpoints need an account code, so "we could not work out which account" is a
// third thing, distinct from both an outage and a missing key.
//
// WHY IT DOES NOT VANISH WHEN UNCONFIGURED, having briefly done so. The first
// version dropped the panel from the grid on configured:false. That can only be
// decided AFTER the first /api/axur answers, so a fetch that fails — the browser
// aborting it on navigation is enough — left the panel wedged in an error state
// the 5-minute poll would not revisit; tests/layout-drag.spec.ts caught it as a
// Security tab with 14 panels instead of 13. Standing chrome, like every other
// panel here: a reader who does not want it takes it off the page from its ⋯ menu.
function AxurPanel({ panelId, axur }) {
  const d = axur.data ?? {}
  const rows = Array.isArray(d.vendors) ? d.vendors : []

  const columns = [
    { key: 'name', label: 'Supplier', grow: true, sortable: true },
    {
      key: 'credentials',
      label: 'Credentials exposed',
      keep: true,
      sortable: true,
      // v can be missing. `v.toLocaleString()` on undefined threw, and a throw
      // in a cell takes the whole tab down with it.
      render: (v) => <span>{typeof v === 'number' ? v.toLocaleString() : '—'}</span>,
    },
    {
      key: 'types_affected',
      // Breadth, not severity, and labelled as what it is. It was called
      // "Findings", which read as a count of incidents rather than of affected
      // categories — four types looked worse than three types holding 414,927
      // exposed credentials.
      label: 'Types affected',
      sortable: true,
      render: (v) => <span className="text-dim">{v}</span>,
    },
  ]

  // Same rule as LookalikeTable: a total is a measurement, and nothing was
  // measured when the fetch failed or upstream declared itself unavailable.
  const counted = (!axur.error || !!axur.data) && !d.unavailable && d.configured !== false

  return (
    <Card
      panelId={panelId}
      span={3}
      title="Axur supplier risk"
      // No count at all when nothing was read: a dash there read as one (GUI audit R2-C9).
      right={counted ? (
        <span className="text-note text-muted">
          {`${Number.isFinite(d.total_credentials) ? d.total_credentials.toLocaleString() : 'Number of'} credentials${Number.isFinite(d.total_credentials) ? '' : ' not known'} · ${rows.length} suppliers`}{axur.error ? ' · last check failed, showing data from before' : ''}
        </span>
      ) : null}
    >
      {axur.loading ? <Skeleton h={220} /> : axur.error && !axur.data ? (
        <FeedUnavailable reason={axur.error.message || undefined} label="Couldn't load Axur information" onRetry={again(axur)} />
      ) : d.configured === false ? (
        // Names both places a key can go, Settings first: that is a box on this
        // screen, where AXUR_API_KEY needs a file edit and a restart.
        <Empty>Axur needs a key. Add it in Settings &gt; Integrations &gt; Axur (brand protection).</Empty>
      ) : d.unavailable ? (
        <Empty>{d.unavailable}</Empty>
      ) : rows.length === 0 ? (
        // NOT "no findings". Zero suppliers monitored and zero findings across
        // monitored suppliers are opposite pieces of news, and this panel exists
        // because the difference was invisible once already.
        <Empty>No suppliers are monitored in Axur</Empty>
      ) : (
        <DataTable rows={rows} columns={columns} maxHeight={320} rowCap={150} />
      )}
    </Card>
  )
}

// ---------- CTEM exposure ----------

// The figure beside the title is how many were found recently (count_7d, or
// count_24h when the 7-day figure is missing), not the total of the rows below.
// It used to say "9,351 total" over rows adding up to 40,666.
function ctemRecent(d) {
  if (d?.count_7d) return <span className="text-note text-muted">{d.count_7d.toLocaleString()} new in 7 days</span>
  if (d?.count_24h) return <span className="text-note text-muted">{d.count_24h.toLocaleString()} new in 24h</span>
  return null
}

function CtemPanel({ panelId, ctem }) {
  const { COLORS } = useChartTheme()
  const SEV_COLOR = sevColorMap(COLORS)
  const d = ctem.data?.data ?? null
  const matrix = Array.isArray(d?.matrix) ? d.matrix : []
  const empty = !d || (!d.total_exposures && matrix.length === 0)
  // CSPCtemExposure returns status:"error" at HTTP 200 on an upstream failure —
  // the fetch itself never errors, so `ctem.error` alone never catches this.
  const status = ctem.data?.status

  const columns = [
    {
      key: 'severity',
      label: 'Severity',
      keep: true,
      sortable: true,
      comparator: (a, b) => sevRank(a.severity) - sevRank(b.severity),
      render: (_v, r) => {
        const sev = String(r.severity || '').toLowerCase()
        return (
          <span className="font-medium text-note" style={{ color: SEV_COLOR[sev] || 'var(--color-muted)' }}>
            {sentenceCase(r.severity) || '—'}
          </span>
        )
      },
    },
    { key: 'priority', label: 'Priority', sortable: true },
    { key: 'count', label: 'Count', align: 'right', mono: true, sortable: true },
  ]

  return (
    <Card panelId={panelId} span={3} title="Exposure by severity" right={<>{ctemRecent(d)}{ctem.error && ctem.data && !ctem.loading && status !== 'error' ? <span className="text-note text-muted"> · last check failed, showing data from before</span> : null}</>}>
      {ctem.loading ? <Skeleton h={220} /> : (ctem.error && !ctem.data) || status === 'error' ? (
        <FeedUnavailable reason={ctem.error?.message || ctem.data?.reason || undefined} label="Couldn't load Exposure counts" onRetry={again(ctem)} />
      ) : empty ? <Empty>No exposures found</Empty> : (
        <DataTable rows={matrix} columns={columns} maxHeight={320} rowCap={150} />
      )}
    </Card>
  )
}

// ---------- threat feed activity ----------

// One row per day, not one per (day, action).
//
// /api/csp/threats returns the upstream cube verbatim: a row for every
// (day, action) pair, so seven days arrive as fourteen rows —
//   {"action":"Allow","day":"2026-07-31T00:00:00.000","requests":21420}
//   {"action":"Block","day":"2026-07-31T00:00:00.000","requests":438914}
// — and not even in a stable order (Jul 31 arrives Allow-first, Aug 1
// Block-first). Handing that straight to recharts drew fourteen bars under
// seven repeated date labels, in whatever order the feed felt like, which is
// why the axis had to fall back to raw ISO strings to keep them apart.
//
// Folding to {day, blocked, allowed} gives the chart the shape it was always
// describing: one column per day, split by outcome. The right fix is arguably
// upstream — go/internal/dashboard/csp.go:630 asks Cube for the `action`
// dimension and passes the result through untouched — but the pivot is four
// lines here and a schema change there, so it lives here for now.
//
// Day order is first-appearance, not sorted: the feed returns oldest-first and
// re-sorting ISO strings would silently reorder any feed that doesn't.
function ThreatFeed({ panelId, threats }) {
  const rows = threats.data?.rows ?? NO_ROWS
  const status = threats.data?.status
  const chartData = threatDays(rows, Date.now())

  return (
    <Card panelId={panelId} span={3} title="Threat list activity" right={<span className="text-note text-muted">Last 7 days</span>}>
      {threats.loading ? <ChartLoading type="upDownBars" /> : (threats.error && !threats.data) || status === 'error' ? (
        <FeedUnavailable reason={threats.error?.message || threats.data?.reason || undefined} label="Couldn't load Threat list activity" onRetry={again(threats)} />
      ) : rows.length === 0 ? <Empty>No threat list activity found</Empty> : (
        <>
          <Chart
            type="upDownBars"
            label="Threat list activity"
            data={chartData}
            series={[{ key: 'blocked', name: 'Blocked' }, { key: 'allowed', name: 'Allowed' }]}
            tickFormat={fmtShortDay}
          />
        </>
      )}
    </Card>
  )
}

// ---------- SOC insights ----------

function InsightsPanel({ panelId, insights }) {
  const d = insights.data
  // FetchInsights returns {"data":[],"unavailable":"…","availability":"error"}
  // on a dead upstream — reading only d.data (or d directly) can't distinguish
  // that from a genuine empty result, both render as "no data".
  const unavailable = (!!insights.error && !insights.data) || (d && !Array.isArray(d) && d.availability === 'error')
  const rows = Array.isArray(d) ? d : Array.isArray(d?.results) ? d.results : Array.isArray(d?.data) ? d.data : NO_ROWS

  // Columns are named explicitly. They used to be Object.keys(rows[0]).slice(0, 4)
  // — an alphabetical slice of whatever the payload happened to contain, which
  // is how a constant `count: 1` field became the operator's headline column
  // and pushed the threat name off the table. What is worth showing is a
  // decision, not an accident of key order.
  const normRows = useMemo(
    () =>
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        severity: r.severity,
        currentStatus: r.currentStatus,
        totalEvents: r.totalEvents,
        // null when upstream did not report it — DataTable renders that as an
        // em-dash and auto-hides the column when no row reports it.
        totalVerifiedAssets: r.totalVerifiedAssets,
        feedSource: r.feedSource,
        lastSeen: r.mostRecentAt ? fmtDate(r.mostRecentAt) : '—',
        lastSeenAt: r.mostRecentAt ?? '',
      })),
    [rows],
  )

  // hideWhenConstant (DataTable): drop a column whose non-empty values are all
  // identical — one feed source across every row, or an assets count upstream
  // does not vary — because a column that says the same thing on every row
  // costs width and tells the operator nothing. DataTable already drops a
  // column that is empty ('—') on every row, which is what an unreported
  // totalVerifiedAssets now is: null on the wire, never a fabricated 0.
  const columns = [
    { key: 'name', label: 'Threat', grow: true, sortable: true },
    { key: 'severity', label: 'Severity', sortable: true, sortAccessor: (r) => sevRank(r.severity), render: (v) => sentenceCase(v) || '—' },
    { key: 'currentStatus', label: 'Status', sortable: true },
    { key: 'totalEvents', label: 'Events', align: 'right', mono: true, sortable: true },
    { key: 'totalVerifiedAssets', label: 'Devices', align: 'right', mono: true, sortable: true, hideWhenConstant: true },
    { key: 'feedSource', label: 'Threat list', sortable: true, hideWhenConstant: true },
    { key: 'lastSeen', label: 'Last seen', sortable: true, sortAccessor: (r) => r.lastSeenAt },
  ]

  return (
    <Card panelId={panelId} span={3} title="Threat insights" right={!unavailable && rows.length ? <span className="text-note text-muted">{rows.length.toLocaleString()}{insights.error && insights.data && !insights.loading && !unavailable ? ' · last check failed, showing data from before' : ''}</span> : null}>
      {insights.loading ? <Skeleton h={220} /> : unavailable ? (
        <FeedUnavailable reason={insights.error?.message || (typeof d?.unavailable === 'string' ? d.unavailable : undefined)} label="Couldn't load Threat insights" onRetry={again(insights)} />
      ) : rows.length === 0 ? <Empty>No threat insights found</Empty> : (
        <DataTable rows={normRows} columns={columns} maxHeight={320} rowCap={150} />
      )}
    </Card>
  )
}

// ---------- asset insights (severity buckets) ----------

function AssetInsights({ panelId, assetInsights }) {
  const d = assetInsights.data ?? {}
  const status = d.status
  const hasTotal = typeof d.total === 'number' && d.total > 0

  return (
    <Card panelId={panelId} span={3} title="Device insights">
      {assetInsights.loading ? <Skeleton h={220} /> : (assetInsights.error && !assetInsights.data) || status === 'error' ? (
        <FeedUnavailable reason={assetInsights.error?.message || assetInsights.data?.reason || undefined} label="Couldn't load Device insights" onRetry={again(assetInsights)} />
      ) : status === 'empty' || !hasTotal ? (
        <Empty>No device insights found</Empty>
      ) : (
        <div className="flex flex-col gap-2">
          <div>
            <div className="text-note text-muted">Total findings</div>
            <div className="text-figure font-semibold tracking-tight my-1">{d.total.toLocaleString()}</div>
          </div>
          {d.breakdown_available === false ? (
            <div className="text-note text-dim">{d.note || 'Severity breakdown is unavailable from Infoblox'}</div>
          ) : null}
        </div>
      )}
    </Card>
  )
}

// ---------- exposures ----------

function fmtDate(v) {
  if (!v) return '—'
  const ms = new Date(v).getTime()
  return isNaN(ms) ? '—' : formatDay(ms)
}

function ExposuresPanel({ panelId, exposures }) {
  const payload = exposures.data ?? {}
  const availability = payload.availability
  const rows = payload.data?.rows ?? NO_ROWS
  const count = payload.data?.count ?? rows.length
  const total = payload.data?.total_available

  const columns = [
    { key: 'title', label: 'Title', grow: true, sortable: true },
    { key: 'status', label: 'Status', sortable: true },
    { key: 'first_seen_at', label: 'First seen', sortable: true, render: (v) => fmtDate(v) },
    { key: 'last_seen_at', label: 'Last seen', sortable: true, render: (v) => fmtDate(v) },
  ]

  const rightNode =
    availability === 'ok' && typeof total === 'number'
      ? <span className="text-note text-muted">{total.toLocaleString()} total</span>
      : availability === 'metadata-degraded'
        ? <span className="text-note text-muted">{count.toLocaleString()} rows loaded</span>
        : count ? <span className="text-note text-muted">{count.toLocaleString()}</span> : null

  return (
    <Card panelId={panelId} span={4} title="Exposures" right={<>{rightNode}{exposures.error && exposures.data && !exposures.loading && availability !== 'error' && <span className="text-note text-muted"> · last check failed; showing data from before</span>}</>}>
      {exposures.loading ? <Skeleton h={260} /> : availability === 'error' ? (
        <FeedUnavailable reason={payload.reason} label="Couldn't load Exposure information" onRetry={again(exposures)} />
      ) : exposures.error && !exposures.data ? (
        // A transport failure/500/abort used to fall into "no exposures
        // reported" — an all-clear attack surface produced by a dead fetch.
        <FeedUnavailable reason={exposures.error.message || undefined} label="Couldn't load Exposure information" onRetry={again(exposures)} />
      ) : rows.length === 0 ? (
        <Empty>No exposures found</Empty>
      ) : (
        <>
          <div className="text-note text-muted mb-1">
            {availability === 'metadata-degraded'
              ? `Total unavailable, ${count.toLocaleString()} rows loaded`
              : typeof total === 'number'
                ? `${count.toLocaleString()} of ${total.toLocaleString()}, Infoblox order — not ranked by severity`
                : `${count.toLocaleString()} rows, Infoblox order`}
          </div>
          <DataTable rows={rows} columns={columns} maxHeight={360} rowCap={150} rowKey={(r) => r.id} />
        </>
      )}
    </Card>
  )
}

// ---------- asset risk ----------

function AssetRiskPanel({ panelId, assetRisk }) {
  const raw = assetRisk.data?.data?.rows ?? NO_ROWS
  const count = assetRisk.data?.data?.count ?? raw.length
  // CSPAssetRisk returns status:"error" at HTTP 200 on an upstream failure —
  // the fetch itself never errors, so `assetRisk.error` alone never catches this.
  const status = assetRisk.data?.status
  const rows = useMemo(
    () => [...raw].sort((a, b) => (Number(b.exposures) || 0) - (Number(a.exposures) || 0)),
    [raw],
  )

  const columns = [
    { key: 'domain_name', label: 'Domain', mono: true, grow: true, sortable: true, render: itemCell('address', undefined, { mono: true }) },
    { key: 'ip_address', label: 'IP', mono: true, sortable: true, render: itemCell('address', undefined, { mono: true }) },
    { key: 'asset_type', label: 'Type', sortable: true },
    { key: 'exposures', label: 'Exposures', align: 'right', mono: true, sortable: true },
    { key: 'ports_count', label: 'Ports', align: 'right', mono: true, sortable: true },
    { key: 'status', label: 'Status', sortable: true },
  ]

  return (
    <Card panelId={panelId} span={4} title="Device risk" right={count ? <span className="text-note text-muted">{count.toLocaleString()}{assetRisk.error && assetRisk.data && !assetRisk.loading && status !== 'error' ? ' · last check failed, showing data from before' : ''}</span> : null}>
      {assetRisk.loading ? <Skeleton h={260} /> : (assetRisk.error && !assetRisk.data) || status === 'error' ? (
        <FeedUnavailable reason={assetRisk.error?.message || assetRisk.data?.reason || undefined} label="Couldn't load Device risk information" onRetry={again(assetRisk)} />
      ) : rows.length === 0 ? (
        <Empty>No device risk scores found</Empty>
      ) : (
        <DataTable rows={rows} columns={columns} maxHeight={360} rowCap={150} rowKey={(r, i) => `${r.domain_name}|${r.ip_address}|${i}`} />
      )}
    </Card>
  )
}

// ---------- exposed hostnames / ips (huge single-column lists) ----------

function ExposedSurfacePanel({ panelId, hostnames, ips }) {
  const hPayload = hostnames.data ?? {}
  const iPayload = ips.data ?? {}
  const hAvail = hPayload.availability
  const iAvail = iPayload.availability
  const hRows = hPayload.data?.rows ?? []
  const hCount = hPayload.data?.count ?? hRows.length
  const iRows = iPayload.data?.rows ?? []
  const iCount = iPayload.data?.count ?? iRows.length

  const loading = hostnames.loading || ips.loading
  // A request that failed outright has no payload at all, so it is dead too:
  // its empty rows are not "no hostnames found".
  const hDead = (!!hostnames.error && !hostnames.data) || hAvail === 'error'
  const iDead = (!!ips.error && !ips.data) || iAvail === 'error'
  const bothDead = hDead && iDead
  // A request that failed outright has no payload reason; its own error does.
  const hReason = hPayload.reason || hostnames.error?.message
  const iReason = iPayload.reason || ips.error?.message

  const SAMPLE = 25
  const hCols = [{ key: 'hostname', label: 'Hostname', mono: true, grow: true, render: itemCell('address', undefined, { mono: true }) }]
  const iCols = [{ key: 'ip', label: 'IP', mono: true, render: itemCell('address', undefined, { mono: true }) }]

  // metadata-degraded feeds have rows but no verified total — never call it a total.
  function countLabel(count, avail) {
    return avail === 'metadata-degraded' ? `${count.toLocaleString()} rows loaded` : count.toLocaleString()
  }

  return (
    <Card
      panelId={panelId}
      span={4}
      title="Exposed surface"
      right={
        loading || bothDead ? null : (
          <span className="text-note text-muted">
            {hDead ? 'hostnames unavailable' : `${countLabel(hCount, hAvail)} hostnames`}{hostnames.error && hostnames.data && !hostnames.loading && !hDead ? ' · last check failed, showing data from before' : ''}
            {' · '}
            {iDead ? 'IPs unavailable' : `${countLabel(iCount, iAvail)} IPs`}{ips.error && ips.data && !ips.loading && !iDead ? ' · last check failed, showing data from before' : ''}
          </span>
        )
      }
    >
      {loading ? <Skeleton h={260} /> : bothDead ? (
        <FeedUnavailable reason={hReason || iReason} label="Couldn't load Exposed surface information" onRetry={hostnames.retrying || ips.retrying ? undefined : () => { hostnames.refetch(); ips.refetch() }} />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div className="text-note text-muted mb-1">
              {hDead ? 'Hostnames' : `Showing ${Math.min(SAMPLE, hRows.length).toLocaleString()} of ${countLabel(hCount, hAvail)}`}
            </div>
            {hDead ? (
              <FeedUnavailable reason={hReason} label="Couldn't load Hostname information" onRetry={again(hostnames)} />
            ) : hRows.length === 0 ? (
              <Empty>No hostnames found</Empty>
            ) : (
              <DataTable rows={hRows} columns={hCols} maxHeight={280} rowCap={SAMPLE} rowKey={(r, i) => `${r.hostname}|${i}`} />
            )}
          </div>
          <div>
            <div className="text-note text-muted mb-1">
              {iDead ? 'IPs' : `Showing ${Math.min(SAMPLE, iRows.length).toLocaleString()} of ${countLabel(iCount, iAvail)}`}
            </div>
            {iDead ? (
              <FeedUnavailable reason={iReason} label="Couldn't load IP information" onRetry={again(ips)} />
            ) : iRows.length === 0 ? (
              <Empty>No IP addresses found</Empty>
            ) : (
              <DataTable rows={iRows} columns={iCols} maxHeight={280} rowCap={SAMPLE} rowKey={(r, i) => `${r.ip}|${i}`} />
            )}
          </div>
        </div>
      )}
    </Card>
  )
}

// ---------- CTEM assets (aggregate) ----------

function summarizeArr(arr, n = 6) {
  if (!Array.isArray(arr) || arr.length === 0) return { count: 0, sample: [] }
  const sample = arr.slice(0, n).map((v) => {
    if (v == null) return '—'
    if (typeof v === 'object') return v.name ?? v.label ?? v.value ?? JSON.stringify(v)
    return String(v)
  })
  return { count: arr.length, sample }
}

function CtemAssetsPanel({ panelId, ctemAssets }) {
  const d = ctemAssets.data?.data ?? null
  const assetCount = d?.asset_count
  // CSPCtemAssets returns status:"error" at HTTP 200 on an upstream failure —
  // the fetch itself never errors, so `ctemAssets.error` alone never catches this.
  const status = ctemAssets.data?.status

  const groups = useMemo(() => {
    if (!d) return []
    const out = []
    for (const [key, val] of Object.entries(d)) {
      if (key === 'asset_count') continue
      if (Array.isArray(val)) out.push({ key, ...summarizeArr(val) })
    }
    return out
  }, [d])

  const empty = !d || (!assetCount && groups.every((g) => g.count === 0))

  return (
    <Card
      panelId={panelId}
      span={4}
      title="Devices checked for exposure"
      right={assetCount ? <span className="text-note text-muted">{assetCount.toLocaleString()} devices{ctemAssets.error && ctemAssets.data && !ctemAssets.loading && status !== 'error' ? ' · last check failed, showing data from before' : ''}</span> : null}
    >
      {ctemAssets.loading ? <Skeleton h={260} /> : (ctemAssets.error && !ctemAssets.data) || status === 'error' ? (
        <FeedUnavailable reason={ctemAssets.error?.message || ctemAssets.data?.reason || undefined} label="Couldn't load Device exposure information" onRetry={again(ctemAssets)} />
      ) : empty ? (
        <Empty>No devices found</Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {groups.map((g) => (
            <div key={g.key}>
              <div className="text-note text-muted capitalize mb-1">
                {g.key.replace(/_/g, ' ')} <b className="text-field-txt">{g.count.toLocaleString()}</b> distinct
              </div>
              <div className="flex flex-wrap gap-1">
                {g.sample.map((s, i) => (
                  <span key={i} className="px-1.5 py-0.5 rounded-mark text-note border border-border text-muted">{s}</span>
                ))}
                {g.count > g.sample.length ? (
                  <span className="px-1.5 py-0.5 text-note text-dim">+{(g.count - g.sample.length).toLocaleString()} more</span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

// ---------- security inventory (hub/domains) ----------

// WHAT THIS IS AND IS NOT. It is a count of what is CONFIGURED — policies,
// feeds, lists, roaming endpoints, anycast members. It is deliberately not
// called "coverage": a count of named lists says nothing about whether anything
// is protected, and a panel whose title claims more than its numbers support is
// the failure mode this repo keeps fixing.
//
// TWO SECTIONS OF /api/hub/domains ARE LEFT OUT ON PURPOSE. dfp_services is
// already the "DFP Services" panel on Infra and host_inventory is already
// Infra's "Host Inventory"; drawing either here would put the same number on
// two tabs under two names, and the first time they disagreed nobody would know
// which was right.
//
// Every section carries its own availability, so one dead feed shows as
// unavailable in its own row while the rest stay real — the payload is built
// that way precisely so a single failure cannot blank the panel or, worse,
// render as a row of zeros.
const INVENTORY_SECTIONS = [
  { key: 'security_policies', label: 'Security policies' },
  { key: 'threat_feeds', label: 'Threat lists' },
  { key: 'named_lists', label: 'Named lists' },
  { key: 'roaming_endpoints', label: 'Devices with the Infoblox app' },
  { key: 'anycast_ha', label: 'Servers sharing one address' },
]

function SecurityInventory({ panelId, hub }) {
  const body = hub.data ?? null
  // Whole-request failure. Per-section failures are handled per row, which is
  // the point of the availability map.
  const dead = !hub.loading && (body === null || body.availability === 'error')

  return (
    <Card panelId={panelId} span={2} title="Security inventory" note={<>what is configured{hub.error && hub.data && !hub.loading && !dead ? ' · last check failed, showing data from before' : ''}</>}>
      {hub.loading ? (
        <Skeleton h={200} />
      ) : dead ? (
        <FeedUnavailable reason={hub.error?.message || hub.data?.reason || undefined} label="Couldn't load Security inventory" onRetry={again(hub)} />
      ) : (
        <div className="flex flex-col gap-2 mt-1">
          {INVENTORY_SECTIONS.map((s) => {
            const { value, note } = inventoryRow(s.key, body)
            return (
              <div key={s.key} className="flex items-center justify-between gap-2 py-1">
                <span className="text-copy text-muted">{s.label}</span>
                <div className="flex items-center gap-2">
                  {note && <span className="text-note text-dim">{note}</span>}
                  <span className="text-copy font-semibold tabular-nums text-txt w-10 text-right">
                    {value === null ? DASH : value.toLocaleString()}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}
