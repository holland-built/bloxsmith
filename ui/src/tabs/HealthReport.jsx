import { useEffect, useRef, useState } from 'react'
import { PageTitle } from '../components/kit.jsx'
import { FOCUS_RING, Skeleton } from '../components/ui.jsx'
import { authFetch, tokenFetch } from '../lib/authFetch.js'
import { useGroups } from '../lib/groups.js'
import { gridMembers, LIMITS, problemItems, reportChecks, reportSummary, sectionReason, reportState } from '../lib/healthReport.js'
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
    <h3>{grid.name}</h3>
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
function MoreFacts({ report }) {
  return <section aria-labelledby="hr-facts-title"><h2 id="hr-facts-title">More facts</h2>
    <h3>Services</h3>
    <FactTable name="Service rollup" section={report.services} data={rows(report.services?.data)} columns={[
      ['Service', r => r.name], ['Status', r => r.statusLabel], ['Detail', r => r.meta],
    ]} />
    <FactTable name="Service inventory" section={report.service_inventory} data={rows(report.service_inventory?.data?.service_types)} columns={[
      ['Service type', r => r],
    ]} />
    <FactTable name="Portal licences" section={report.portal_licences} data={rows(report.portal_licences?.data?.licenses)} columns={[
      ['Name', r => r.name], ['SKU', r => r.sku], ['State', r => r.state], ['Packages', r => r.packages], ['Quantity', r => r.quantity], ['Expiry', r => r.expiry],
    ]} />
    <FactTable name="Overlapping address space" section={report.overlaps} data={rows(report.overlaps?.data?.groups).flatMap(g => rows(g.members).map(m => ({ ...m, range: g.range })))} columns={[
      ['Group range', r => r.range], ['IP space', r => r.name || r.id], ['Ranges in this space', r => rows(r.prefixes).join(', ')],
    ]} />
    <FactTable name="IP space use" section={report.ip_space_utilization} data={rows(report.ip_space_utilization?.data?.rows)} columns={[
      ['IP space', r => r.label || r.id], ['Used', r => r.used], ['Total', r => r.total], ['Use', r => percent(r.pct)],
    ]} />
    <FactTable name="Fullest subnets" section={report.fullest_subnets} data={rows(report.fullest_subnets?.data)} columns={[
      ['Name', r => r.name], ['Subnet', r => r.addr && r.cidr != null ? `${r.addr}/${r.cidr}` : 'Not reported'], ['Used', r => r.used], ['Total', r => r.total], ['Use', r => percent(r.util)],
    ]} />
  </section>
}

function Limits({ appendix = [] }) {
  return <section className="hr-card hr-limits" aria-labelledby="hr-limits-title">
    <h2 id="hr-limits-title">What this report could not see</h2>
    <p className="hr-muted">This report only reads what the Portal shows. A clean result here does not cover these.</p>
    <ul>{LIMITS.map(([name, help]) => <li key={name}><span className="hr-tag">Not read</span><span><strong>{name}.</strong> <span className="hr-muted">{help}</span></span></li>)}</ul>
    {appendix.length > 0 && <ul className="hr-appendix">{appendix.map((line, i) => <li key={i}>{line}</li>)}</ul>}
  </section>
}

function Passed({ checks }) {
  const count = `${checks.length} ${checks.length === 1 ? 'check' : 'checks'} passed`
  const list = <ul>{checks.map(check => <li key={check.id}><span aria-hidden="true">✓ </span>{check.title}{check.note && <p className="hr-muted">{check.note}</p>}</li>)}</ul>
  return <section>
    <details className="hr-card hr-passed"><summary className={FOCUS_RING}>{count} (open to see them)</summary>{list}</details>
    <div className="hr-card hr-passed-print"><h2>{count}</h2>{list}</div>
  </section>
}

export default function HealthReport({ healthReport: setting, onOpenSettings }) {
  const groups = useGroups()
  // What was read, kept with the account it was read for. Another browser tab can
  // switch accounts, and one account's report must never show under another's name.
  const [read, setRead] = useState(null)
  const account = setting?.tenant
  const accountRef = useRef(account)
  accountRef.current = account
  const { result = null, error = '' } = read?.account === account ? read : {}
  const [attempt, setAttempt] = useState(0)
  const [mapBusy, setMapBusy] = useState(false)
  const [mapError, setMapError] = useState('')
  const enabled = !!setting?.enabled && groups.health
  useEffect(() => {
    setRead(null)
    setMapError('')
    if (!enabled) return
    let live = true
    const controller = new AbortController()
    authFetch('/api/health-report', { signal: controller.signal, cache: 'no-store' }).then(r => {
      if (!live) return
      if (!r.ok || reportState(r.data) === 'error') setRead({ account, error: r.data?.reason || r.data?.error || `The report could not be read${r.status ? ` (HTTP ${r.status})` : ''}.` })
      else setRead({ account, result: r.data })
    })
    return () => { live = false; controller.abort() }
  }, [enabled, account, attempt])

  const loading = setting?.loading || (enabled && !result && !error)
  const off = !loading && !setting?.error && !enabled
  const failure = setting?.error || error
  const state = result ? reportState(result) : ''
  const ready = enabled && !!result && !loading && !failure
  const canMap = ready && result.grids.status === 'ok' && result.grids.data.length > 0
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
  return <article className="health-report" data-health-report="" aria-busy={loading}>
    <header className="hr-header">
      <div><PageTitle>Health Check report</PageTitle><p className="hr-muted">Reads your Infoblox Portal. Changes nothing.</p>
        <p className="hr-muted">{setting?.name || 'Checking account…'}{ready && <> · Read <time dateTime={result.read_at}>{new Date(result.read_at).toLocaleString()}</time></>}</p></div>
      <div className="hr-actions">
        <button className={`hr-button hr-primary ${FOCUS_RING}`} disabled={!ready} onClick={() => window.print()}>Print report</button>
        <button className={`hr-button ${FOCUS_RING}`} disabled={!canMap || mapBusy} aria-describedby={state === 'empty' ? 'hr-no-map' : undefined} onClick={download}>{mapBusy ? 'Downloading network map…' : 'Download network map (.drawio)'}</button>
      </div>
    </header>
    {mapError && <p role="alert">{mapError}</p>}
    {loading ? <div role="status"><div className="hr-tiles" aria-hidden="true">{[1, 2, 3, 4, 5].map(n => <Skeleton key={n} h={84} />)}</div><p>Reading your Infoblox Portal…</p><Skeleton h={180} /></div>
      : off ? <div className="hr-card"><h2>The Health Check report is off for {setting.name}.</h2><p>{!groups.health ? 'Turn on the “Health check” group in Settings > Pages.' : 'Turn on “Show the Health Check report” in Settings > Write access for this account.'}</p><button className={`hr-button ${FOCUS_RING}`} onClick={() => onOpenSettings(groups.health ? 'write' : 'pages')}>Open Settings</button></div>
      : failure ? <div className="hr-card" role="alert"><h2>The report could not be read</h2><p>{failure}</p><button className={`hr-button ${FOCUS_RING}`} onClick={() => { if (setting?.error) window.dispatchEvent(new Event('bx:write-target')); else setAttempt(n => n + 1) }}>Try again</button></div>
      : ready && <>
        {state === 'empty' ? <div className="hr-card"><h2>No NIOS grids are connected to this account</h2><p className="hr-muted">The report reads NIOS grids. When one is connected to {setting.name}, it shows up here.</p><p id="hr-no-map" className="hr-muted">The map button is off because there is no grid to draw.</p></div> : <>
          <ul className="hr-tiles" aria-label="Checks at a glance">{Object.keys(STATUS).map(key => <li className="hr-card" key={key}><span className="kpi-num hr-number">{summary[key] ?? '—'}</span><Mark status={key} />{!summary.read && <span className="hr-muted block">Not read</span>}</li>)}</ul>
          <p className="hr-verdict">{summary.sentence}</p>
          <section><h2>Your Grid</h2>{result.grids.status !== 'ok' ? <p>{sectionReason(result.grids)}</p> : result.grids.data.map(grid => <Grid key={grid.key || `${grid.name}|${grid.gridmaster_ip}`} grid={grid} members={result.members} />)}</section>
          <section><h2>Problems, highest first</h2>{result.checks_status !== 'ok' ? <p>Not read</p> : checks.problems.length ? checks.problems.map(check => <Problem key={check.id} check={check} />) : <p>No problems found in the checks we could read.</p>}</section>
          {checks.passed.length > 0 && <Passed checks={checks.passed} />}
          {checks.unknown.length > 0 && <section><h2>Checks that could not tell</h2>{checks.unknown.map(check => <div className="hr-card" key={check.id}><h3><Mark status="unknown" /> {check.title}</h3><p className="hr-muted">{check.reason}</p></div>)}</section>}
        </>}
        <MoreFacts report={result} />
      </>}
    <Limits appendix={ready ? result.appendix || [] : []} />
  </article>
}
