import { useEffect, useRef, useState } from 'react'
import Select from '../components/ax/Select.jsx'
import { PageTitle } from '../components/kit.jsx'
import { FOCUS_RING, Skeleton } from '../components/ui.jsx'
import { ReportFacts, ReportSection } from '../components/Report.jsx'
import { authFetch, tokenFetch } from '../lib/authFetch.js'
import { formatWhen } from '../lib/dates.js'
import { useGroups } from '../lib/groups.js'
import { gridMembers, gridLimits, versionIssues, problemItems, reportChecks, reportSummary, sectionReason, reportState } from '../lib/healthReport.js'
import { useReportAccount, useReportRun } from '../lib/reportRun.js'
import { setView, useView } from '../lib/view.js'
import './HealthReport.css'

const STATUS = {
  high: ['!', 'High', 'crit'], medium: ['▲', 'Medium', 'warn'], low: ['i', 'Low', 'link'],
  passed: ['✓', 'Passed', 'ok'], unknown: ['?', "Couldn't tell", 'muted'],
}
function Mark({ status }) {
  const [symbol, word, tone] = STATUS[status] || STATUS.unknown
  return <span className={`hr-mark hr-${tone}`}><span aria-hidden="true">{symbol}</span> {word}</span>
}
const text = value => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
const locationName = value => text(value) || text(value?.name) || text(value?.display_name) || 'Not reported'

// Short lists stay open; a longer one starts folded so it cannot bury the next problem.
const SHORT_LIST = 10
function Affected({ check }) {
  const { shown, more } = problemItems(check)
  const total = shown.length + more
  const list = items => <ul>{items.map((item, i) => <li key={i}>{text(item.name) || '(no name)'}{item.detail && <span className="hr-muted"> · {text(item.detail)}</span>}</li>)}</ul>
  if (total <= SHORT_LIST) return list(shown)
  return <>
    <details className="hr-affected"><summary className={FOCUS_RING}>{total.toLocaleString('en-US')} affected<span className="hr-fold-hint"> (open to see them)</span></summary>
      {list(shown)}{more > 0 && <p className="hr-muted">and {more} more</p>}
    </details>
    {/* Paper cannot be opened, so it gets every name the report returned. */}
    <div className="hr-affected-print"><p>{total.toLocaleString('en-US')} affected</p>{list(check.items)}</div>
  </>
}

function Problem({ check }) {
  return <article className="hr-card hr-problem">
    <h3><Mark status={check.severity} /> {check.title}</h3>
    <dl>
      <dt>What we found</dt><dd>{check.title}{check.note && <p className="hr-muted">{check.note}</p>}</dd>
      <dt>Why it matters</dt><dd>{check.why}</dd>
      <dt>Affected</dt><dd><Affected check={check} /></dd>
    </dl>
  </article>
}

// On a narrow report a wide table becomes one block per row, each value beside
// its column name. The roles keep it a table for a screen reader once CSS
// changes how the rows are drawn.
function ReportTable({ label, columns, data, className = '' }) {
  return <div className="hr-table">
    <table role="table" aria-label={label} className={`${columns.length > 4 ? 'hr-stack ' : ''}${className}`}>
      <thead role="rowgroup"><tr role="row">{columns.map(([name]) => <th role="columnheader" scope="col" key={name}>{name}</th>)}</tr></thead>
      <tbody role="rowgroup">{data.map((row, i) => <tr role="row" key={i}>{columns.map(([name, value]) => <td role="cell" data-label={name} key={name}><span>{value(row) || 'Not reported'}</span></td>)}</tr>)}</tbody>
    </table>
  </div>
}

function MemberStatus({ status }) {
  if (status === 'online' || status === 'active') return <span className="hr-ok">✓ Online</span>
  if (!status || status === 'unknown') return <Mark status="unknown" />
  return <span className="hr-warn">▲ {status}</span>
}
const MEMBER_COLUMNS = [
  ['Name', m => m.name], ['Role', m => m.role], ['Status', m => <MemberStatus status={m.status} />],
  ['Version', m => m.version], ['Address', m => m.ip_address], ['Location', m => locationName(m.location)],
]

function Grid({ grid, members }) {
  const rows = gridMembers(grid, members?.status === 'ok' ? members.data : [])
  return <section className="hr-grid" aria-label={`Grid ${grid.name}`}>
    <h3>{grid.name}{grid.connected === false && ' · Not connected'}</h3>
    <div className="hr-grid-summary">
      <div className="hr-card"><p className="hr-muted">Grid Master</p><strong>{grid.gridmaster_ip || 'Not reported'}</strong></div>
      <div className="hr-card"><p className="hr-muted">High availability</p><Mark status="unknown" /><p className="hr-muted">The Portal does not say whether a standby is ready.</p></div>
      <div className="hr-card"><p className="hr-muted">Members seen</p><strong>{grid.members ?? 'Not reported'}</strong></div>
    </div>
    {members?.status !== 'ok' ? <p>{sectionReason(members)}</p> : <ReportTable label={`${grid.name} members`} columns={MEMBER_COLUMNS} data={rows} className="hr-members" />}
  </section>
}

const rows = value => Array.isArray(value) ? value : []
const percent = value => value === null || value === undefined || value === '' ? 'Not reported' : `${value}%`
function FactTable({ name, section, columns, data }) {
  return <section className="hr-fact" aria-label={name}>
    <h3>{name}</h3>
    {section?.status !== 'ok' ? <p>{sectionReason(section)}</p> : data.length === 0 ? <p>No rows returned.</p> :
      <ReportTable label={name} columns={columns.map(([label, value]) => [label, row => text(value(row))])} data={data} />}
  </section>
}
const FACTS = ['services', 'service_inventory', 'portal_licences', 'overlaps', 'ip_space_utilization', 'fullest_subnets']
// Said beside a folded section's name, so closing it never hides a failed read.
const unread = (sections) => {
  const n = sections.filter((s) => s?.status !== 'ok').length
  return n ? `${n} of ${sections.length} not read` : null
}
function MoreFacts({ report, fold }) {
  return <ReportSection name="More facts" fold={fold} note={unread(FACTS.map((key) => report[key]))}>
    <h3>Services</h3>
    <FactTable name="Service summary" section={report.services} data={rows(report.services?.data)} columns={[
      ['Service', r => r.name], ['Status', r => r.statusLabel], ['Detail', r => r.meta],
    ]} />
    <FactTable name="Service inventory" section={report.service_inventory} data={rows(report.service_inventory?.data?.service_types)} columns={[
      ['Service type', r => r],
    ]} />
    <FactTable name="Portal licenses" section={report.portal_licences} data={rows(report.portal_licences?.data?.licenses)} columns={[
      ['Name', r => r.name], ['SKU', r => r.sku], ['State', r => r.state], ['Packages', r => r.packages], ['Quantity', r => r.quantity], ['Expiry', r => r.expiry],
    ]} />
    <FactTable name="Overlapping address space" section={report.overlaps} data={rows(report.overlaps?.data?.groups).flatMap(g => rows(g.members).map(m => ({ ...m, range: g.range })))} columns={[
      ['Group range', r => r.range], ['IP space', r => r.name || r.id], ['Ranges in this space', r => rows(r.prefixes).join(', ')],
    ]} />
    <FactTable name="IP space use" section={report.ip_space_utilization} data={rows(report.ip_space_utilization?.data?.rows)} columns={[
      ['IP space', r => r.label || r.id], ['Used', r => r.used], ['Total', r => r.total], ['Use', r => percent(r.pct)],
    ]} />
    <FactTable name="Fullest networks" section={report.fullest_subnets} data={rows(report.fullest_subnets?.data)} columns={[
      ['Name', r => r.name], ['Network', r => r.addr && r.cidr != null ? `${r.addr}/${r.cidr}` : 'Not reported'], ['Used', r => r.used], ['Total', r => r.total], ['Use', r => percent(r.util)],
    ]} />
  </ReportSection>
}

function Limits({ appendix = [], fold, detail }) {
  const { limits, notes } = gridLimits(appendix, detail)
  return <ReportSection name="What this report could not see" fold={fold}><div className="hr-limits">
    <p className="hr-muted">This report only reads what the Portal shows. A clean result here does not cover these.</p>
    <ul>{limits.map(([name, help]) => <li key={name}><span className="hr-tag">Not read</span><span><strong>{name}.</strong> <span className="hr-muted">{help}</span></span></li>)}</ul>
    {notes.length > 0 && <ul className="hr-appendix">{notes.map((line, i) => <li key={i}>{line}</li>)}</ul>}
  </div></ReportSection>
}

function Passed({ checks }) {
  const count = `${checks.length} ${checks.length === 1 ? 'check' : 'checks'} passed`
  const list = <ul>{checks.map(check => <li key={check.id}><span aria-hidden="true">✓ </span>{check.title}{check.note && <p className="hr-muted">{check.note}</p>}</li>)}</ul>
  return <section>
    <details className="hr-card hr-passed"><summary className={FOCUS_RING}>{count} (open to see them)</summary>{list}</details>
    <div className="hr-card hr-passed-print"><h2>{count}</h2>{list}</div>
  </section>
}

// The server sets no limit of its own on this report. It gives each read 35
// seconds and asks once more after up to 3 (go/internal/rest/rest.go), 73
// seconds in all, and the longest line of reads is the checks' seven, one after
// the other (go/internal/dashboard/best_practices.go): eight and a half minutes.
const WAIT_MS = 10 * 60 * 1000

const GRID_COLUMNS = [
  ['Where', row => row.where], ['Check', row => row.check],
  ['Finding', row => <>{row.severity && <Mark status={row.severity} />} {row.value}</>],
]

function useGridRead(report, account) {
  const grids = report?.grids.status === 'ok' ? report.grids.data : []
  const [pick, setPick] = useState(null)
  const [answer, setAnswer] = useState(null)
  const auto = grids.length === 1
  const key = auto ? grids[0].key : pick && pick.account === account ? pick.key : ''
  const selected = grids.find(g => g.connected && g.key === key)
  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    const query = new URLSearchParams({ grid: key, auto: auto ? '1' : '0' })
    authFetch('/api/grid-health?' + query, { signal: controller.signal, cache: 'no-store' }).then(({ ok, data }) => {
      if (!controller.signal.aborted) setAnswer({ report, account, key, data: ok && (data?.rows || data?.reason) ? data : { reason: 'The Grid request failed.' } })
    })
    return () => controller.abort()
  }, [selected, report, account, key, auto])
  const detail = selected && answer?.report === report && answer.account === account && answer.key === key ? answer.data : null
  return { grids, selected, detail, choose: key => { setAnswer(null); setPick({ account, key }) } }
}

function GridChecks({ read }) {
  const { grids, selected, detail, choose } = read
  if (!grids.length) return null
  return <section aria-label="Grid checks">
    <h2>Grid checks{selected && ' · ' + selected.name + ' (' + selected.gridmaster_ip + ')'}</h2>
    <p className="hr-muted">These checks are separate from the Portal counts above. Review backups, database use, service alerts, DNS, sign-in settings and licenses due within 90 days. An idle backup does not confirm success.</p>
    {grids.length > 1 ? <label className="hr-actions">Read one Grid
      <Select disabled={!!selected && !detail} value={selected?.key || ''} onChange={e => choose(e.target.value)}>
        <option value="">Pick a Grid</option>
        {grids.map(g => <option key={g.key} value={g.key} disabled={!g.connected}>{g.name} ({g.gridmaster_ip}){!g.connected && ' — Not connected'}</option>)}
      </Select>
    </label> : !selected && <p>Not connected</p>}
    {selected && (!detail ? <p role="status">Reading the Grid…</p> : detail.reason ? <p>Not read — {detail.reason}</p> : <>
      <p className="hr-muted">Read from the Grid through the Portal’s normal API. The MCP does not offer Grid WAPI pass-through.</p>
      <ReportTable label="Grid checks" columns={GRID_COLUMNS} data={detail.rows} />
    </>)}
  </section>
}

async function readReport(signal) {
  const r = await authFetch('/api/health-report', { signal, cache: 'no-store' })
  if (signal.aborted) throw new DOMException('', 'AbortError')
  if (r.ok && reportState(r.data) !== 'error') return r.data
  throw Object.assign(new Error(r.data?.reason || r.data?.error || `The report could not be read${r.status ? ` (HTTP ${r.status})` : ''}.`), { status: r.status, off: r.status === 403 && r.data?.error === 'off' })
}

export default function HealthReport({ healthReport: setting, onOpenSettings }) {
  const groups = useGroups()
  const advanced = useView() === 'advanced'
  const account = setting?.tenant
  const accountRef = useRef(account)
  accountRef.current = account
  const facts = useReportAccount(setting)
  const enabled = !!setting?.enabled && groups.reports
  // The run is the account's, not the page's: leaving and coming back finds it,
  // and another browser tab's switch drops it (lib/reportRun.js).
  const waiting = setting?.loading || !!setting?.error
  const run = useReportRun('health-report', readReport, { account: account || '', on: waiting ? null : enabled, waitMs: WAIT_MS })
  // The server says the report was turned off since this page read the setting.
  const turnedOff = !!run.error?.off
  useEffect(() => { if (turnedOff) window.dispatchEvent(new Event('bx:write-target')) }, [turnedOff])
  const result = enabled && !turnedOff ? run.data : null
  const error = run.error?.message || ''
  const [mapBusy, setMapBusy] = useState(false)
  const [mapFailed, setMapFailed] = useState(null)
  const mapError = mapFailed?.account === account ? mapFailed.text : ''
  const setMapError = (text) => setMapFailed({ account, text })

  const loading = setting?.loading || (enabled && !result && !error)
  const off = !loading && !setting?.error && (!enabled || turnedOff)
  const failure = setting?.error || (!result && error)
  const refused = !setting?.error && (run.error?.status === 401 || run.error?.status === 403)
  const state = result ? reportState(result) : ''
  const ready = enabled && !!result && !loading && !failure
  const canMap = ready && result.grids.status === 'ok' && result.grids.data.length > 0
  const read = useGridRead(ready ? result : null, account)
  const versions = versionIssues(result)
  const summary = reportSummary(result)
  const checks = reportChecks(summary.read ? result?.checks : [])
  const download = async () => {
    setMapBusy(true)
    setMapError('')
    try {
      const response = await tokenFetch('/api/topology?format=drawio')
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.reason || body.error || `The network map could not be read (HTTP ${response.status}).`)
      }
      const map = await response.blob()
      if (accountRef.current !== account) return
      const url = URL.createObjectURL(map)
      const link = document.createElement('a')
      link.href = url
      link.download = 'network-map.drawio'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { if (accountRef.current === account) setMapError(e.message || 'The network map could not be read.') }
    finally { setMapBusy(false) }
  }
  const grid = result && result.grids.status === 'ok' ? [result.grids, result.members] : [result?.grids]
  return <article className="health-report" data-health-report="" aria-busy={loading || run.loading}>
    <PageTitle end={<div className="hr-actions">
        <button className={`hr-button ${FOCUS_RING}`} disabled={!canMap || mapBusy} aria-describedby={state === 'empty' ? 'hr-no-map' : undefined} onClick={download}>{mapBusy ? 'Downloading network map…' : 'Download network map (.drawio)'}</button>
        {ready && <button className={`hr-button ${FOCUS_RING}`} disabled={run.loading} onClick={run.refetch}>{run.loading ? 'Reading…' : 'Read again'}</button>}
        <button className={`hr-button hr-primary ${FOCUS_RING}`} disabled={!ready || (!!read.selected && !read.detail)} onClick={() => window.print()}>Print report</button>
      </div>}>Grid health</PageTitle>
    <ReportFacts reads="Grids, members, services, licenses, address space and the checks on them" account={facts}
      at={result?.read_at ? formatWhen(result.read_at) : null} took={result ? run.took : null}
      since={enabled && run.loading ? run.started : null} limit="It stops after 10 minutes." meanwhile="You can leave this page. It keeps reading." />
    {ready && error && <p role="alert" className="hr-warn">Couldn't read it again: {error} This is the report from {formatWhen(result.read_at)}.</p>}
    {mapError && <p role="alert">{mapError}</p>}
    {loading ? <div role="status"><div className="hr-tiles" aria-hidden="true">{[1, 2, 3, 4, 5].map(n => <Skeleton key={n} h={84} />)}</div><p>Reading your Infoblox Portal…</p><Skeleton h={180} /></div>
      : off ? <div className="hr-card"><h2>The Grid health report is off for {setting.name}.</h2><p>{!groups.reports ? 'Tick Reports in Settings > Parts.' : 'Turn on “Show the Grid health report” in Settings > Allow changes for this account.'}</p><button className={`hr-button ${FOCUS_RING}`} onClick={() => onOpenSettings(groups.reports ? 'write' : 'pages')}>Open Settings</button>{enabled && <> <button className={`hr-button ${FOCUS_RING}`} onClick={run.refetch}>Try again</button></>}</div>
      : failure ? <div className="hr-card" role="alert"><h2>The report could not be read</h2><p>{failure}</p>{refused
        ? <><p>This account's key is not allowed to read it. Check the key in Settings.</p><button className={`hr-button ${FOCUS_RING}`} onClick={() => onOpenSettings('connections')}>Open Settings</button></>
        : <button className={`hr-button ${FOCUS_RING}`} onClick={() => { if (setting?.error) window.dispatchEvent(new Event('bx:write-target')); else run.refetch() }}>Try again</button>}</div>
      : ready && <>
        {state === 'empty' ? <div className="hr-card"><h2>No NIOS grids are connected to this account</h2><p className="hr-muted">The report reads NIOS grids. When one is connected to {setting.name}, it shows up here.</p><p id="hr-no-map" className="hr-muted">The map button is off because there is no grid to draw.</p></div> : <>
          <ul className="hr-tiles" aria-label="Checks at a glance">{Object.keys(STATUS).map(key => <li className="hr-card" key={key}><span className="kpi-num hr-number">{summary[key] ?? '—'}</span><Mark status={key} />{!summary.read && <span className="hr-muted block">Not read</span>}</li>)}</ul>
          <p className="hr-verdict">{summary.sentence}</p>
          <section><h2>Problems, highest first</h2>{result.checks_status !== 'ok' ? <p>Not read</p> : checks.problems.length ? checks.problems.map(check => <Problem key={check.id} check={check} />) : <p>No problems found in the Portal checks we could read.</p>}</section>
          {versions.length > 0 && <section><h2>NIOS versions to review</h2><ReportTable label="NIOS versions to review" columns={GRID_COLUMNS} data={versions} /></section>}
          <GridChecks read={read} />
          {checks.unknown.length > 0 && <section><h2>Checks that could not tell</h2>{checks.unknown.map(check => <div className="hr-card" key={check.id}><h3><Mark status="unknown" /> {check.title}</h3><p className="hr-muted">{check.reason}</p></div>)}</section>}
          {checks.passed.length > 0 && <Passed checks={checks.passed} />}
        </>}
      </>}
    <div className={advanced ? 'hr-rest' : 'hr-rest rp-folds'}>
      {ready && state !== 'empty' && <ReportSection name="Your Grid" fold={!advanced} note={unread(grid)}>{result.grids.status !== 'ok' ? <p>{sectionReason(result.grids)}</p> : result.grids.data.map(g => <Grid key={g.key || `${g.name}|${g.gridmaster_ip}`} grid={g} members={result.members} />)}</ReportSection>}
      {ready && <MoreFacts report={result} fold={!advanced} />}
      <Limits detail={read.detail} appendix={ready ? result.appendix || [] : []} fold={!advanced} />
      {!advanced && <p className="rp-more">To see every section at once, <button type="button" className="rp-link" onClick={() => setView('advanced')}>show every panel</button>.</p>}
    </div>
  </article>
}
