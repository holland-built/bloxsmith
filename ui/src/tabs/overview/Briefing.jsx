import { useEffect, useRef, useState } from 'react'
import Tip from '../../components/Tip.jsx'
import Select from '../../components/ax/Select.jsx'
import { FIELD_CLS } from '../../components/ui.jsx'
import { addsUpWords, allClear, changeSummary, checkedAt, filterOptions, filterWord, fullestNetwork, firstSeen, inFilter, provenVerdict, withNetworks, changeWords, dnsLineWords, emptyListWords, fullestRow, licenseSummary, listHeading, newIssuesWords, pageVerdict, problemRow, rankProblems, securityWords, uncheckedServices, unsureHosts, unsureHostWords } from './model.js'
import './Briefing.css'
import { Evidence, FailedSource, FoldMark, Sign } from './Evidence.jsx'
import { Mark } from './KeyNumbers.jsx'
import EvidenceList from '../../components/EvidenceList.jsx'
import { formatTime, formatWhen } from '../../lib/dates.js'
import { PAGE_NAMES } from '../../lib/pageNames.js'
import { setView, useView } from '../../lib/view.js'
import { PageTitle } from '../../components/kit.jsx'
import OverviewActions from '../../components/OverviewActions.jsx'

// The headline readings and briefing share the board's service verdicts.

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(id)
  }, [])
  return now
}

function Fact({ label, children, tip }) {
  return <li className="br-fact"><Tip tip={tip || null} className="br-label">{label}</Tip><span>{children}</span></li>
}

// When the events were read and whether the service check could be. Not a problem
// found, so it sits under the list, except when the events could not be refreshed:
// then it is part of that reading's own line, above the rows.
function securityReading({ services, security }) {
  return securityWords({ services, security: { readAt: security?.readAtRef?.current, stale: security?.stale } })
}

/** One quiet fact under the list. */
function Under({ children, ...attrs }) {
  return <div className="br-reading"><p {...attrs}>{children}</p></div>
}

function licenseWords(l) {
  if (l.state === 'loading') return 'Loading…'
  if (l.state === 'error') return 'License information is unavailable'
  if (l.state === 'empty') return l.stale ? 'No licenses reported. The last check failed, so this is the list from before.' : 'No licenses reported'
  const bits = []
  if (l.expired) bits.push(`${l.expired} expired`)
  if (l.soon) bits.push(`${l.soon} expiring within 90 days`)
  if (l.undated) bits.push(`${l.undated} without a valid expiration date`)
  const words = bits.length ? bits.join(', ') : `No licenses expiring within 90 days (${l.total} total)`
  return l.stale ? `${words}. The last check failed, so this is the list from before.` : words
}

const STATE_KEY = 'overview'

// The filter in use, kept while the app is open, so Back finds the list as it was.
let keptFilter = ''
// One account's filter is not the next one's, also while another page is open.
if (typeof window !== 'undefined') window.addEventListener('bx:tenant-changed', () => { keptFilter = '' })

/** The last 10 days of one problem: filled on the day it was first seen and today. Only for a problem with a date. */
function Trend({ trend, sev, shown }) {
  // Novice keeps the room for it, so a switch never changes how a name wraps.
  if (!shown) return <span className="br-trend" aria-hidden="true">{trend.marks.map((_, i) => <i key={i} />)}</span>
  return (
    <span className="br-trend" title={trend.words} data-trend="">
      {trend.marks.map((known, i) => <i key={i} className={`ov-day ${known ? sev : 'none'}`} aria-hidden="true" />)}
      <span className="sr-only">{trend.words}</span>
    </span>
  )
}

// What needs action, worst first, beside what is known about the picked line.
function NeedsAction({ board, services, problems, license, nowMs }) {
  // The row being read, so a network that slips to sixth does not leave with it.
  const [shownId, setShownId] = useState(null)
  const ranked = withNetworks(problems, board, shownId)
  const raw = pageVerdict(services, board.board.find((b) => b.name === 'Other')?.issues)
  const sources = board.sources ?? []
  const calm = allClear({ verdict: raw, problems: ranked, board })
  const verdict = provenVerdict(raw, { calm, sources, problems: ranked, hosts: board.inventory?.hosts })
  const heading = listHeading(verdict, ranked, services, board.inventory?.totals?.subnetsCrit)
  const at = calm ? checkedAt(sources) : null
  const { subnets = [], totals = {} } = board.inventory ?? {}
  const fullest = calm ? fullestNetwork(subnets) : null
  const advanced = useView() === 'advanced'
  const [filter, setKept] = useState(keptFilter)
  const setFilter = (next) => { keptFilter = next; setKept(next) }
  const filtering = calm ? '' : filter
  const filterRef = useRef(null)
  // The button the keyboard was on goes away: on to the filter, or in Novice the first line.
  const [goOn, setGoOn] = useState(false)
  useEffect(() => {
    if (!goOn) return
    const list = document.querySelector(`[data-evidence="${STATE_KEY}"]`)
    const el = filterRef.current ?? list?.querySelector('[data-ev-row]')
    el?.focus({ preventScroll: true })
    setGoOn(false)
  }, [goOn])
  useEffect(() => {
    const clear = () => setFilter('')
    window.addEventListener('bx:tenant-changed', clear)
    return () => window.removeEventListener('bx:tenant-changed', clear)
  }, [])
  const kept = filtering ? ranked.filter((r) => inFilter(r, filtering)) : ranked
  // The line being read was in this filter and has left it since. A filter that
  // never held it just shows its own first line.
  const reading = `${filtering} ${shownId}`
  const [held, setHeld] = useState(null)
  const inList = kept.some((r) => r.key === shownId)
  useEffect(() => { if (inList) setHeld(reading) }, [inList, reading])
  const rows = fullest ? [fullestRow(fullest, { loaded: subnets.length, total: totals.subnets })] : kept.map((r) => {
    const row = problemRow(r)
    const trend = firstSeen(r.seen, new Date(nowMs))
    const extra = r.isNew ? <em className="br-new">New</em> : row.extra
    return { ...row, lead: <Sign service={r.service} sev={r.sev} />, extra: trend ? <>{extra}<Trend trend={trend} sev={r.sev} shown={advanced} /></> : extra }
  })
  const failed = sources.filter((s) => s.state === 'failed' || s.state === 'stale' || (s.state === 'partial' && Array.isArray(s.partial)))
  const settled = !board.reading && sources.every((s) => s.state !== 'loading')
  // Said out loud, because a line that goes away says nothing by itself.
  const [retried, setRetried] = useState(null)
  const [said, setSaid] = useState('')
  const saidRef = useRef(null)
  const stillFailed = retried && failed.some((s) => s.id === retried.id)
  useEffect(() => {
    if (!retried) return
    setSaid(stillFailed ? `${retried.title} still could not be read.` : `${retried.title} was read.`)
    // Said once. What an automatic check does later is not this retry's, and
    // must not move the keyboard or the page.
    setRetried(null)
    if (stillFailed) return
    // The line took the button away, and the keyboard's place with it.
    if (document.activeElement === document.body) saidRef.current?.closest('.ev')?.querySelector('[data-failed-source] button, [data-ev-row]')?.focus({ preventScroll: true })
  }, [retried, stillFailed])
  const eventWords = securityReading({ services, security: board.security })
  const unchecked = uncheckedServices(services)
  const unsure = unsureHostWords(board.inventory?.hosts)
  const checked = sources.filter((s) => !s.none)
  const silent = sources.filter((s) => s.none).map((s) => s.title)
  // The same corner in both views, and as tall, so switching moves nothing.
  const control = (
    <span className="br-control">
      {advanced ? (
        <Select ref={filterRef} aria-label="Filter the list" className={FIELD_CLS} value={filtering} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All issues</option>
          {filterOptions(ranked, filtering).map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((o) => <option key={o.value} value={o.value}>{o.word} ({o.count})</option>)}
            </optgroup>
          ))}
        </Select>
      ) : <button type="button" className="br-more-tools" onClick={() => { setView('advanced'); setGoOn(true) }}>Filter and trends in Advanced</button>}
    </span>
  )
  const showAll = () => { setFilter(''); setGoOn(true) }
  return (
    <EvidenceList
      stateKey={STATE_KEY}
      label="What needs action"
      heading={calm
        ? <span id="br-look" data-verdict="">Nothing needs action{at && ` · checked ${at.toDateString() === new Date(nowMs).toDateString() ? formatTime(at) : formatWhen(at)}`}</span>
        : <span id="br-look" className={`br-verdict ${heading.tone}`}><span data-verdict="">{heading.word}</span> <span className="br-line">{heading.detail}</span></span>}
      aside={calm ? `${checked.length} readings checked` : undefined}
      control={!calm && (ranked.length > 0 || filtering) ? control : undefined}
      goneText={filtering && held === reading ? 'No longer in this list.' : undefined}
      rows={rows}
      loading={verdict.word === 'Checking'}
      groupLabel="All services"
      findLabel="Find a problem"
      emptyText={<span data-empty-list="">{calm ? 'No network has sent a fullness reading.' : filtering && ranked.length ? `No issue in this list is ${filterWord(filtering)} now.` : emptyListWords(services, verdict)}</span>}
      renderDetail={rows.length ? ({ raw: r }) => <Evidence key={r.key} r={r} board={board} /> : undefined}
      notices={[
        filtering && <div key="filtered" className="br-unread" data-filtered=""><p>Showing {kept.length} of {ranked.length} lines: {filterWord(filtering)} only.{addsUpWords(kept, ranked, board.inventory?.totals?.subnetsCrit)}</p><button type="button" className="br-down-retry" onClick={showAll}>Show all</button></div>,
        ...failed.map((s) => <FailedSource key={s.id} source={s} aged={s.id === 'security' && eventWords ? <span data-security-reading="">{eventWords}</span> : null}
        onRetried={({ id, title }) => setRetried({ id, title })} />)]}
      hold={settled}
      onShown={setShownId}
      footer={<>
        <span role="status" className="sr-only" data-retry-said="" ref={saidRef}>{said}</span>
        {eventWords && !board.security?.stale && <Under data-security-reading="">{eventWords}</Under>}
        {/* The line above already says it when Security is the only one. */}
        {unchecked.length > 0 && !(eventWords && unchecked.join() === 'Security') && <Under data-unchecked="">Not fully checked: {unchecked.join(', ')}.</Under>}
        {unsure && <Under data-unsure-hosts="">{unsure} <a href="#infra">View hosts</a></Under>}
        {/* The way to failed lookups when no line above is about them. */}
        {!ranked.some((r) => r.key === 'dns-lookups-failed') && board.lookups && <Under data-dns-line="">{dnsLineWords(board.lookups)} <a href="#dns">View DNS</a></Under>}
        {license.expired > 0 && <Under data-expired-licenses=""><Mark sev="warn" /> {license.expired} {license.expired === 1 ? 'license has' : 'licenses have'} expired.</Under>}
        {calm && <Under data-checked="">Checked: {checked.map((s) => s.title).join(', ')}.{silent.length > 0 && ` Nothing to check for ${silent.join(', ')}: no readings.`}</Under>}
      </>}
    />
  )
}

export default function Briefing({ board, services, licenses, audit, updated, details }) {
  const clock = useClock()
  const nowMs = Date.now()
  const view = useView()
  // Set when the page opens: switching view never changes a page already open.
  const [open, setOpen] = useState(view === 'advanced')
  const problems = rankProblems(board, nowMs / 1000)
  const changes = changeSummary(audit)
  const license = licenseSummary(licenses, nowMs)
  const unsure = unsureHosts(board.inventory?.hosts).length > 0
  const fine = services.filter((s) => s.v.sev === 'ok' && !(s.name === 'Hosts' && unsure))
  const unchecked = services.filter((s) => s.v.sev === 'none' && s.v.word !== 'Checking')
  const licenseFine = license.state === 'ok' && !license.stale && !license.expired && !license.soon && !license.undated
  const leases = board.board.find(row => row.name === 'DHCP')
  const leaseWords = Number.isFinite(leases?.n) ? `${leases.n.toLocaleString('en-US')} active` : leases?.measure === 'Loading…' ? 'Loading…' : 'Not checked'
  return (
    <div className="ov-look br" data-tip-align="start" data-tip-narrow="">
      <header className="br-rail">
        <PageTitle>Overview</PageTitle>
        <p className="br-date">{clock.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        <div className="br-updated" data-tip-align="end">{updated}</div>
        <a className="br-morning" href="#daily"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2 7M3 4v7h6M12 7v5l4 2" /></svg>{PAGE_NAMES.daily}</a>
      </header>
      <OverviewActions />
      <NeedsAction board={board} services={services} problems={problems} license={license} nowMs={nowMs} />
      <div className="br-below">
        <section className="br-fold" aria-labelledby="br-also">
          <h2 id="br-also"><button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="br-also-facts">Also today<FoldMark /></button></h2>
          <ul className="br-facts" id="br-also-facts" hidden={!open}>
            <Fact label="Changes" tip={changes.tip}>{changeWords(changes)}{audit.error && audit.data && !audit.loading && changes.state !== 'unavailable' ? ' · last check failed, showing data from before' : ''}</Fact>
            <Fact label="New issues" tip="Issues are dated from when this system first detected them, so 24 hours of history are required to identify new issues.">
              {newIssuesWords({ problems, allRead: board.allRead, reading: board.reading, nowS: nowMs / 1000 })}
            </Fact>
            <Fact label="DHCP leases" tip={leases?.scope}>{leaseWords}{board.inventory?.stale && Number.isFinite(leases?.n) ? ' · last check failed, showing data from before' : ''}</Fact>
            <Fact label="Licenses">{licenseFine ? <><Mark sev="ok" /> {licenseWords(license)}</> : licenseWords(license)}</Fact>
            {fine.length > 0 && <Fact label="Healthy services">{fine.map((s) => s.name).join(', ')}</Fact>}
            {unchecked.length > 0 && <Fact label="Not fully checked">{unchecked.map((s) => s.name).join(', ')}</Fact>}
          </ul>
        </section>
        {details}
      </div>
    </div>
  )
}
