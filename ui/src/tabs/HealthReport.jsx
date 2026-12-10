import { useEffect, useState } from 'react'
import { PageTitle } from '../components/kit.jsx'
import { FOCUS_RING, Skeleton } from '../components/ui.jsx'
import { authFetch, tokenFetch } from '../lib/authFetch.js'
import { useGroups } from '../lib/groups.js'
import { gridMembers, LIMITS, problemItems, reportChecks, REPORT_SECTIONS, reportState } from '../lib/healthReport.js'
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

function Problem({ check }) {
  const { shown, more } = problemItems(check)
  return <article className="hr-card hr-problem">
    <h3><Mark status={check.severity} /> {check.title}</h3>
    <dl>
      <dt>What we found</dt><dd>{check.title}{check.note && <p className="hr-muted">{check.note}</p>}</dd>
      <dt>Why it matters</dt><dd>{check.why}</dd>
      <dt>Affected</dt><dd><ul>{shown.map((item, i) => <li key={i}>{text(item.name) || '(no name)'}{item.detail && <span className="hr-muted"> · {text(item.detail)}</span>}</li>)}</ul>
        {more > 0 && <p className="hr-muted">and {more} more</p>}
      </dd>
    </dl>
  </article>
}

function Grid({ grid, members, membersStatus }) {
  const rows = gridMembers(grid, members)
  return <section className="hr-grid" aria-label={`Grid ${grid.name}`}>
    <h3>{grid.name}</h3>
    <div className="hr-grid-summary">
      <div className="hr-card"><p className="hr-muted">Grid Master</p><strong>{grid.gridmaster_ip || 'Not reported'}</strong></div>
      <div className="hr-card"><p className="hr-muted">High availability</p><Mark status="unknown" /><p className="hr-muted">The Portal does not say whether a standby is ready.</p></div>
      <div className="hr-card"><p className="hr-muted">Members seen</p><strong>{grid.members ?? 'Not reported'}</strong></div>
    </div>
    {membersStatus === 'error' ? <p>Not read</p> : <div className={`hr-table ${FOCUS_RING}`} tabIndex={0} role="region" aria-label={`${grid.name} members, scroll sideways for more columns`}>
      <table><thead><tr>{['Name', 'Role', 'Status', 'Version', 'Address', 'Location'].map(name => <th scope="col" key={name}>{name}</th>)}</tr></thead>
        <tbody>{rows.map((member, i) => <tr key={member.id || i}>
          <td>{member.name || 'Not reported'}</td><td>{member.role || 'Not reported'}</td>
          <td>{member.status === 'online' || member.status === 'active' ? <span className="hr-ok">✓ Online</span> : !member.status || member.status === 'unknown' ? <Mark status="unknown" /> : <span className="hr-warn">▲ {member.status}</span>}</td>
          <td>{member.version || 'Not reported'}</td><td>{member.ip_address || 'Not reported'}</td><td>{locationName(member.location)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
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
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [mapBusy, setMapBusy] = useState(false)
  const [mapError, setMapError] = useState('')
  const enabled = !!setting?.enabled && groups.health
  useEffect(() => {
    setResult(null)
    setError('')
    setMapError('')
    if (!enabled) return
    let live = true
    const controller = new AbortController()
    authFetch('/api/health-report', { signal: controller.signal, cache: 'no-store' }).then(r => {
      if (!live) return
      if (!r.ok || reportState(r.data) === 'error') setError(r.data?.reason || r.data?.error || `The report could not be read${r.status ? ` (HTTP ${r.status})` : ''}.`)
      else setResult(r.data)
    })
    return () => { live = false; controller.abort() }
  }, [enabled, setting?.tenant, attempt])

  const loading = setting?.loading || (enabled && !result && !error)
  const off = !loading && !setting?.error && !enabled
  const failure = setting?.error || error
  const state = result ? reportState(result) : ''
  const ready = enabled && !!result && !loading && !failure
  const canMap = ready && result.grids.data.length > 0
  const checks = reportChecks(result?.checks)
  const download = async () => {
    setMapBusy(true)
    setMapError('')
    try {
      const response = await tokenFetch('/api/topology?format=drawio')
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.reason || body.error || `The network map could not be read (HTTP ${response.status}).`)
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = 'network-map.drawio'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setMapError(e.message || 'The network map could not be read.') }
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
      : off ? <div className="hr-card"><h2>The Health Check report is off for {setting.name}.</h2><p>{!groups.health ? 'Turn on the “Health check” group in Settings > Pages.' : 'Turn on “Show the Health Check report” in Settings > Write access for this account.'}</p><button className={`hr-button ${FOCUS_RING}`} onClick={onOpenSettings}>Open Settings</button></div>
      : failure ? <div className="hr-card" role="alert"><h2>The report could not be read</h2><p>{failure}</p><button className={`hr-button ${FOCUS_RING}`} onClick={() => { if (setting?.error) window.dispatchEvent(new Event('bx:write-target')); else setAttempt(n => n + 1) }}>Try again</button></div>
      : ready && <>
        {state === 'empty' ? <div className="hr-card"><h2>No NIOS grids are connected to this account</h2><p className="hr-muted">The report reads NIOS grids. When one is connected to {setting.name}, it shows up here.</p><p id="hr-no-map" className="hr-muted">The map button is off because there is no grid to draw.</p></div> : <>
          <ul className="hr-tiles" aria-label="Checks at a glance">{Object.keys(STATUS).map(key => <li className="hr-card" key={key}><span className="kpi-num hr-number">{result.summary?.[key] ?? '—'}</span><Mark status={key} /></li>)}</ul>
          <p className="hr-verdict">{result.summary?.sentence}</p>
          <section><h2>Your Grid</h2>{result.grids.status === 'error' ? <p>Not read</p> : result.grids.data.map(grid => <Grid key={grid.key || `${grid.name}|${grid.gridmaster_ip}`} grid={grid} members={result.members?.data} membersStatus={result.members?.status} />)}</section>
          <section><h2>Problems, highest first</h2>{result.checks_status !== 'ok' ? <p>Not read</p> : checks.problems.length ? checks.problems.map(check => <Problem key={check.id} check={check} />) : <p>No problems found in the checks we could read.</p>}</section>
          {checks.passed.length > 0 && <Passed checks={checks.passed} />}
          {checks.unknown.length > 0 && <section><h2>Checks that could not tell</h2>{checks.unknown.map(check => <div className="hr-card" key={check.id}><h3><Mark status="unknown" /> {check.title}</h3><p className="hr-muted">{check.reason}</p></div>)}</section>}
        </>}
        {REPORT_SECTIONS.some(([key]) => result[key]?.status !== 'ok') && <section><h2>Data we could not read</h2>{REPORT_SECTIONS.filter(([key]) => result[key]?.status !== 'ok').map(([key, name]) => <section className="hr-card" key={key} aria-label={name}><h3>{name}</h3>{!result[key] || result[key].status === 'error' ? <p>Not read</p> : <><p>{result[key].label || "Couldn't tell"}</p><p className="hr-muted">{result[key].reason}</p></>}</section>)}</section>}
      </>}
    <Limits appendix={ready ? result.appendix || [] : []} />
  </article>
}
