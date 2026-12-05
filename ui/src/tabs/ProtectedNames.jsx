import { useEffect, useRef, useState } from 'react'
import { isNoPermission, noPermissionText, useApi } from '../lib/api.js'
import { authFetch } from '../lib/authFetch.js'
import { writeFailureText } from '../lib/writeFailure.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { getPurpose } from '../lib/purpose.js'
import { reportCsv, reportSummary, ruleText, stateText, tileText, rowNames, selectedNames, undoResult } from '../lib/protectedNames.js'
import { ReadOnlyNote } from '../components/kit.jsx'
import ProtectedNamesComparison from './ProtectedNamesComparison.jsx'
import './ProtectedNames.css'

const TILES = [['in_use', 'In use by a device'], ['open', 'Open to anyone'], ['blocked', 'Lookups blocked'], ['unchecked', 'Could not check']]
const REGISTER_WARNING = 'Blocking lookups does not stop a device registering the name again.'

function Rules({ title, rules }) {
  return <div><h3>{title}</h3>{rules?.length
    ? <ol aria-label={title}>{rules.map((rule, i) => <li key={i}>{ruleText(rule)}</li>)}</ol>
    : <p>No rules.</p>}</div>
}

function PrintReport({ report, demo, result }) {
  const summary = reportSummary(report)
  if (!report) return <article className="pn-print" aria-label="Protected names report"><h1>Protected names</h1><p>Could not check. No current findings are available. Run check again.</p></article>
  return <article className="pn-print" aria-label="Protected names report">
    <h1>Protected names</h1>
    <p>{demo ? 'Sample data' : 'Universal DDI'} · Checked {report?.checked_at || 'Could not check'}</p>
    <dl>{TILES.map(([key, title]) => <div key={key}><dt>{title}</dt><dd>{tileText(key, report, demo)}</dd></div>)}</dl>
    <section><h2>Found</h2><p>{summary.found.length} names checked.</p>
      <ul>{summary.found.slice(0, 6).map((row, i) => <li key={i}>{row.name} ({row.view || row.zone || 'No view given'}): {row.holder || 'No holder reported'}; {row.stateText}.</li>)}</ul>
      {summary.found.length > 6 && <p>{summary.found.length - 6} more names in Download list.</p>}
    </section>
    <section><h2>Changed</h2><p>{summary.changed.text}</p>
      <p>{summary.changed.names.slice(0, 6).join(', ')}{summary.changed.names.length > 6 ? `; ${summary.changed.names.length - 6} more in Download list.` : ''}</p>
      {report?.applied && <p>{demo ? 'Sample lookup results are shown above.' : 'Test lookup: not tested.'}</p>}
      {result && <p>{result.error || result.message}</p>}
    </section>
    <section><h2>Still open</h2>
      <ul>{summary.open.slice(0, 6).map((row, i) => <li key={i}>{row.name}: {row.stillOpen}.</li>)}</ul>
      {!summary.open.length && <p>No open findings in this check.</p>}
      {summary.open.length > 6 && <p>{summary.open.length - 6} more names in Download list.</p>}
      {summary.errors.length > 0 && <p>Could not check: {summary.errors.join(' ')}</p>}
      <p>{REGISTER_WARNING}</p>
    </section>
  </article>
}

// A changed account or sample/live mode starts a fresh form. Its policy,
// selected names and preview must never carry into the next account.
export default function ProtectedNames() {
  const [demo, setDemo] = useState(() => getPurpose() === 'demo')
  const [account, setAccount] = useState(0)
  useEffect(() => {
    const reset = () => setAccount((n) => n + 1)
    window.addEventListener('bx:tenant-changed', reset)
    return () => window.removeEventListener('bx:tenant-changed', reset)
  }, [])
  return <ProtectedNamesPage key={`${account}-${demo}`} demo={demo} setDemo={setDemo} />
}

function ProtectedNamesPage({ demo, setDemo }) {
  const api = useApi(`/api/protected-names?demo=${demo ? 1 : 0}`)
  const ro = useReadOnly()
  const [selection, setSelection] = useState(null)
  const [policyId, setPolicyId] = useState('')
  const [preview, setPreview] = useState(null)
  const [undo, setUndo] = useState(null)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState('')
  const [reading, setReading] = useState(null)
  const busyRef = useRef(false)
  const alive = useRef(true)
  const previewPanel = useRef(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const report = !api.error && Array.isArray(api.data?.groups) ? api.data : null
  const rows = (report?.groups || []).flatMap((group) => group.rows || [])
  const names = selectedNames(rows, selection)
  const nameSet = new Set(names)
  const policy = report?.policies?.find((p) => String(p.id) === policyId)
  // useApi keeps the last report during a manual refresh. Hold actions and
  // exports until that particular read answers, rather than printing old data.
  const checking = api.loading || (reading && reading.data === api.data && reading.error === api.error)
  const off = !!busy || checking
  const writeOff = off || (!demo && ro.readOnly)
  const plan = preview?.source === report ? preview : null
  const undoPlan = undo?.source === report ? undo : null
  const canPreview = !!report && !!policy && names.length > 0 && !off
  const hasChange = !!report?.applied || result?.outcome === 'partial'
  useEffect(() => { if (plan || undoPlan) previewPanel.current?.focus() }, [plan, undoPlan])

  function clearPreview() { setPreview(null); setUndo(null) }
  function select(row, checked) {
    const targets = new Set(rowNames(row))
    setSelection(checked ? [...new Set([...names, ...targets])] : names.filter(n => !targets.has(n)))
    clearPreview()
  }

  async function post(path, body, writes = false) {
    if (busyRef.current) return null
    busyRef.current = true
    setBusy(path)
    setResult(null)
    const response = await authFetch(`/api/protected-names/${path}`, { method: 'POST', body: JSON.stringify(body) })
    busyRef.current = false
    if (!alive.current) return null
    setBusy('')
    const data = response.data
    if (!response.ok || data?.ok !== true) {
      setResult({ outcome: data?.outcome, error: writes
        ? writeFailureText(response.status, data, 'complete this change')
        : data?.error || 'Could not prepare the preview. Run the check and try again.' })
      return null
    }
    return data
  }

  async function previewChanges() {
    if (!canPreview) return
    clearPreview()
    const body = { demo, names, policy_id: policy.id }
    const data = await post('preview', body)
    if (data) setPreview({ source: report, body, data })
  }

  async function apply() {
    if (!plan?.data.fingerprint || writeOff) return
    clearPreview()
    const data = await post('apply', { ...plan.body, fingerprint: plan.data.fingerprint }, true)
    if (!alive.current) return
    if (data) setResult({ outcome: data.outcome,
      message: data.outcome === 'verified' ? 'Settings read back and match.' : `Change result: ${data.outcome || 'check the report below'}.`,
      lookup: demo ? `Sample lookup: ${data.test_lookup || 'not tested'}.` : 'Test lookup: not tested.' })
    refreshReport()
  }

  async function previewUndo() {
    if (writeOff) return
    clearPreview()
    const data = await post('undo', { demo, dry: true, fingerprint: '' })
    if (data?.outcome === 'already gone') { setResult(undoResult(data)); refreshReport() }
    else if (data) setUndo({ source: report, data })
  }

  async function applyUndo() {
    if (!undoPlan?.data.fingerprint || writeOff) return
    clearPreview()
    const data = await post('undo', { demo, dry: false, fingerprint: undoPlan.data.fingerprint }, true)
    if (!alive.current) return
    if (data) setResult(undoResult(data))
    refreshReport()
  }

  async function runDemo(action) {
    if (!demo || off) return
    clearPreview()
    const data = await post('demo', { action }, true)
    if (!alive.current) return
    if (data) {
      setSelection(null)
      setResult({ message: action === 'plant' ? 'Sample device planted. The check below uses sample data only.' : 'Sample objects removed.' })
    }
    refreshReport()
  }

  function refreshReport() {
    setReading({ data: api.data, error: api.error })
    api.refetch()
  }
  function check() { clearPreview(); refreshReport() }
  function download() {
    const url = URL.createObjectURL(new Blob([reportCsv(report)], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `protected-names${demo ? '-demo' : ''}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return <div className="pn-page">
    <div className="pn-screen">
      <header className="pn-head pn-row">
        <h1>Protected names</h1>
        <div className="pn-row"><span className="pn-platform">Universal DDI</span>
          <button type="button" disabled={!report || off} onClick={() => window.print()}>Print report</button>
          <button type="button" className="pn-primary" disabled={off} onClick={check}>{checking ? 'Checking…' : 'Run check'}</button>
        </div>
      </header>
      <p>{report?.checked_at ? `Last checked ${new Date(report.checked_at).toLocaleString()}. ` : ''}Checking does not change Infoblox.{demo ? ' Showing sample data.' : ''}</p>
      {!demo && <ReadOnlyNote ro={ro} what="Preview works. Apply and Undo are off." />}
      {(api.error || (!api.loading && !report)) && <p role="alert">Could not check. {isNoPermission(api.error) ? noPermissionText(api.error) : `${api.error?.message || 'No report was returned.'} Run check to try again.`}</p>}
      <ProtectedNamesComparison />

      {report?.errors?.length > 0 && <div className="pn-notice" role="status"><strong>Could not check everything.</strong><ul>{report.errors.map((error, i) => <li key={i}>{error}</li>)}</ul></div>}

      <section className="pn-box pn-demo" aria-label="Demo mode">
        <div className="pn-row pn-spread"><h2>Demo mode</h2><label className="pn-row"><input type="checkbox" checked={demo} disabled={!!busy} onChange={(e) => setDemo(e.target.checked)} />Use sample data</label></div>
        <p>The demo uses sample data kept in Bloxsmith. It never changes your real network.</p>
        {demo && <table><thead><tr><th scope="col">Step</th><th scope="col">What happens</th><th scope="col">Action</th></tr></thead><tbody>
          <tr><td>1. Plant a rogue device</td><td>A sample device takes wpad at 192.0.2.66.</td><td><button type="button" className="pn-primary" disabled={off} onClick={() => runDemo('plant')}>Plant a rogue device</button></td></tr>
          <tr><td>2. Run the check</td><td>Find who holds the name.</td><td><button type="button" disabled={off} onClick={check}>Run the check</button></td></tr>
          <tr><td>3. Block it</td><td>Choose a policy below, preview, then Apply.</td><td><button type="button" disabled={!canPreview} onClick={previewChanges}>Block it</button></td></tr>
          <tr><td>4. Prove it</td><td>Read the sample lookup result in Lookups blocked.</td><td><button type="button" disabled={off || !report?.applied} onClick={check}>Prove it</button></td></tr>
          <tr><td>5. Clean up</td><td>Remove only the sample objects this demo made.</td><td><button type="button" disabled={off} onClick={() => runDemo('reset')}>Clean up</button></td></tr>
        </tbody></table>}
      </section>

      <div className="pn-tiles">{TILES.map(([key, title]) => <section key={key} className="pn-box" data-tile={key} aria-label={title}>
        <h2>{title}</h2><div className="pn-number">{checking ? 'Checking…' : tileText(key, report, demo)}</div>
        {!checking && Number.isFinite(report?.tiles?.[key]) && (key !== 'blocked' || demo) && <span className={`pn-state pn-${key === 'in_use' ? 'in_use' : key === 'open' ? 'open' : key === 'blocked' ? 'blocked' : 'unchecked'}`}>
          {key === 'unchecked' ? (report.tiles[key] ? 'Not checked' : 'Checked') : report.tiles[key] ? ({ in_use: 'Act', open: 'Look', blocked: 'Proved in demo' })[key] : 'None found'}
        </span>}
        {key === 'blocked' && !demo && <p>{report?.listed_not_tested ? `${report.listed_not_tested} listed; lookup not tested.` : 'A list and rule alone do not prove a lookup is blocked.'}</p>}
      </section>)}</div>

      {result && <div role={result.error ? 'alert' : 'status'} className={`pn-box pn-result${result.error ? ' pn-error' : ''}`}>
        {result.outcome === 'partial' && <strong>Partly changed.</strong>}
        <p>{result.error || result.message}</p>{result.lookup && <p>{result.lookup}</p>}
        {result.changes?.length > 0 && <ul>{result.changes.map((change, i) => <li key={i}>{typeof change === 'string' ? change : ruleText(change)}</li>)}</ul>}
      </div>}

      <div className={plan || undoPlan ? 'pn-split' : ''}>
        <div>
          {report && <div className="pn-groups">{report.groups.map((group) => <section key={group.key} className="pn-box" aria-label={group.title}>
            <h2>{group.title}</h2>
            {group.rows?.length ? <table><thead><tr><th scope="col">Name</th><th scope="col">Who has it</th><th scope="col">State</th><th scope="col">Suggested</th></tr></thead>
              <tbody>{group.rows.map((row, i) => <tr key={`${row.name}-${row.view}-${i}`}>
                <td><label className="pn-name"><input type="checkbox" aria-label={`Select ${row.name}${row.view ? ` in ${row.view}` : ''}`} disabled={off || !row.can_block} checked={rowNames(row).every(name => nameSet.has(name)) && !!row.can_block} onChange={(e) => select(row, e.target.checked)} /><span>{row.name}</span></label>
                  {row.domains?.length ? <details className="pn-context"><summary>{row.domains.length} domains</summary>{row.domains.join(', ')}</details> : (row.zone || row.view) && <p className="pn-context">{[row.zone, row.view].filter(Boolean).join(' · ')}</p>}</td>
                <td>{row.holder || (row.state === 'unchecked' ? 'Could not check' : row.state === 'open' ? 'Nobody' : 'No holder reported')}</td>
                <td><span className={`pn-state pn-${row.state}`}>{stateText(row)}</span></td>
                <td>{row.suggested}{row.note && <p>{row.note}</p>}</td>
              </tr>)}</tbody></table> : <p>No names in this group.</p>}
          </section>)}</div>}
          <div className="pn-actions pn-row">
            <label className="pn-policy">Policy<select aria-label="Policy" disabled={!report || off} value={policyId} onChange={(e) => { setPolicyId(e.target.value); clearPreview() }}>
              <option value="">Choose a policy</option>{report?.policies?.map((p) => <option key={p.id} value={String(p.id)}>{p.name}{p.is_default ? ' (default)' : ''}</option>)}
            </select></label>
            <button type="button" className="pn-primary" disabled={!canPreview} onClick={previewChanges}>Preview {names.length} changes</button>
            <button type="button" disabled={!report || off} onClick={download}>Download list</button>
          </div>
          {report && !report.policies?.length && <p>No policies available. Could not prepare changes.</p>}
          <p>Only names that can be blocked can be selected. Rules apply to clients using the chosen policy.</p>
        </div>

        {plan && <section className="pn-box pn-preview" aria-label="Preview changes" tabIndex={-1} ref={previewPanel}>
          <h2>Preview: {plan.data.names?.length || 0} names</h2>
          <p>{plan.data.list.new ? 'Make' : 'Use'} the list <strong>{plan.data.list.name}</strong>.</p>
          <ul>{plan.data.names?.slice(0, 20).map((name) => <li key={name}>{name}</li>)}</ul>
          {plan.data.names?.length > 20 && <p>{plan.data.names.length - 20} more selected names; Download list contains every domain.</p>}
          <p>Add the block rule at the top of policy <strong>{plan.data.policy.name}</strong>. Existing rules stay in the same order.</p>
          <div className="pn-notice"><p>{REGISTER_WARNING}</p><ul>{plan.data.warnings?.filter((warning) => warning !== REGISTER_WARNING).map((warning, i) => <li key={i}>{warning}</li>)}</ul></div>
          {plan.data.dropped?.length > 0 && <div><h3>Names not blocked</h3><ul>{plan.data.dropped.map((row, i) => <li key={i}>{row.name}: not blocked. {row.why}</li>)}</ul></div>}
          <Rules title="Rules before" rules={plan.data.policy.before} /><Rules title="Rules after" rules={plan.data.policy.after} />
          <div className="pn-row"><button type="button" className="pn-primary" disabled={writeOff || !plan.data.fingerprint || !plan.data.names?.length} onClick={apply}>Apply</button><button type="button" disabled={off} onClick={clearPreview}>Cancel</button></div>
        </section>}
        {undoPlan && <section className="pn-box pn-preview" aria-label="Preview undo" tabIndex={-1} ref={previewPanel}>
          <h2>Preview undo</h2><ul>{undoPlan.data.changes?.map((change, i) => <li key={i}>{typeof change === 'string' ? change : ruleText(change)}</li>)}</ul>
          <p>Only unchanged items made by Bloxsmith can be removed. A list still used by another policy stays.</p>
          <div className="pn-row"><button type="button" className="pn-primary" disabled={writeOff || !undoPlan.data.fingerprint} onClick={applyUndo}>Undo these changes</button><button type="button" disabled={off} onClick={clearPreview}>Cancel</button></div>
        </section>}
      </div>

      {hasChange && <section className="pn-box" aria-label="Last change"><h2>Last change</h2>
        {report?.applied && <><p>Recorded list {report.applied.list} for policy {report.applied.policy}.</p><p>{report.applied.names?.join(', ')}</p></>}
        <button type="button" disabled={writeOff} onClick={previewUndo}>Undo</button>
      </section>}
      {busy && <p role="status">{busy === 'preview' || busy === 'undo' ? 'Checking the change…' : 'Working…'}</p>}
    </div>
    <PrintReport report={checking ? null : report} demo={demo} result={result} />
  </div>
}
