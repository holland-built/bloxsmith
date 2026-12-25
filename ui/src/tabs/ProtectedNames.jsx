import { PageTitle } from '../components/kit.jsx'
import { useEffect, useRef, useState } from 'react'
import { isNoPermission, noPermissionText, useApi } from '../lib/api.js'
import { authFetch } from '../lib/authFetch.js'
import { useHold } from '../lib/useHold.js'
import { dropWaiting, whenFree } from '../lib/wizardState.js'
import { writeFailureText } from '../lib/writeFailure.js'
import { reportCsv, reportSummary, ruleText, stateText, tileText, rowNames, selectedNames, undoResult } from '../lib/protectedNames.js'
import ProtectedNamesComparison from './ProtectedNamesComparison.jsx'
import './ProtectedNames.css'
import TextInput from '../components/ax/TextInput.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import Select from '../components/ax/Select.jsx'
import '../components/ax/choices.css'

const TILES = [['in_use', 'In use by a device'], ['open', 'Open to anyone'], ['blocked', 'Lookups blocked'], ['unchecked', 'Could not check']]
const REGISTER_WARNING = 'Blocking lookups does not stop a device registering the name again.'

function Rules({ title, rules }) {
  return <div><h3>{title}</h3>{rules?.length
    ? <ol aria-label={title}>{rules.map((rule, i) => <li key={i}>{ruleText(rule)}</li>)}</ol>
    : <p>No rules.</p>}</div>
}

function PrintReport({ report, demo, result }) {
  const summary = reportSummary(report)
  if (!report) return <article className="pn-print" aria-label="Risky names report"><h1>Risky names</h1><p>Could not check. No current findings are available. Run check again.</p></article>
  return <article className="pn-print" aria-label="Risky names report">
    <h1>Risky names</h1>
    <p>{demo ? 'Sample data' : 'Universal DDI'} · Checked {report?.checked_at || 'Could not check'}</p>
    <dl>{TILES.map(([key, title]) => <div key={key}><dt>{title}</dt><dd>{tileText(key, report, demo)}</dd></div>)}</dl>
    <section><h2>Found</h2><p>{summary.found.length} names checked.</p>
      <ul>{summary.found.slice(0, 6).map((row, i) => <li key={i}>{row.name} ({row.view || row.zone || 'No DNS view given'}): {row.holder || 'No holder reported'}; {row.stateText}.</li>)}</ul>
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

// Account changes remount production results so findings cannot cross accounts.
export default function ProtectedNames() {
  return location.hash.split('?')[0] === '#protected-demo'
    ? <ProtectedNamesDemo />
    : <ProtectedNamesProduction />
}

const NEVER_ADD = '/api/lists/never-add'

function NeverAddList() {
  const [list, setList] = useState(null)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    authFetch(NEVER_ADD).then(({ ok, data }) => {
      if (!active) return
      if (ok && data?.tenant && Array.isArray(data.sites)) setList(data)
      else setError('Could not read the never-add list. Reload the page to try again.')
    })
    return () => { active = false }
  }, [])

  async function change(action, site) {
    if (saving || !site || !list) return
    setSaving(true)
    setError('')
    setNotice('')
    const { ok, data } = await authFetch(NEVER_ADD, {
      method: 'POST', body: JSON.stringify({ tenant: list.tenant, action, site }),
    })
    setSaving(false)
    if (!ok || data?.tenant !== list.tenant || !Array.isArray(data.sites)) {
      setError(data?.error && data.error !== 'network error' ? data.error : 'Could not confirm the change. Reload to check the list.')
      return
    }
    setList(data)
    if (action === 'add') setName('')
    setNotice(action === 'add' ? `${site} is on the list.` : `Removed ${site}.`)
  }

  return <section className="pn-box" aria-labelledby="never-add-title">
    <h2 id="never-add-title">Never-add list</h2>
    <p>List domains to keep out of block rules for this account. Block this website warns you about matching names. Editing this list won’t change any rules in Infoblox.</p>
    {error && <p role="alert">{error}</p>}
    {list ? <>
      <form className="pn-row mt-2" onSubmit={(e) => { e.preventDefault(); change('add', name.trim()) }}>
        <label htmlFor="never-add-name">Domain name</label>
        <TextInput {...MACHINE_TEXT} id="never-add-name" className="max-w-xs" placeholder="example.com"
          value={name} disabled={saving} onChange={(e) => setName(e.target.value)} />
        <button className="pn-primary" type="submit" disabled={saving || !name.trim()}>Add name</button>
      </form>
      <p role="status">{saving ? 'Saving…' : notice}</p>
      {list.sites.length ? <ul className="max-h-60 overflow-auto">
        {list.sites.map((site) => <li className="pn-row mb-1" key={site}>
          <span>{site}</span>
          <button type="button" disabled={saving} aria-label={`Remove ${site}`} onClick={() => change('remove', site)}>Remove</button>
        </li>)}
      </ul> : <p>No names on this list.</p>}
    </> : !error && <p role="status">Loading names…</p>}
  </section>
}

function ProtectedNamesProduction() {
  const [account, setAccount] = useState(0)
  useEffect(() => {
    const reset = () => setAccount((n) => n + 1)
    window.addEventListener('bx:tenant-changed', reset)
    return () => window.removeEventListener('bx:tenant-changed', reset)
  }, [])
  return <div className="pn-page"><div className="pn-screen">
    <PageTitle>Risky names</PageTitle>
    <ProtectedNamesComparison key={account} />
    <NeverAddList key={`list-${account}`} />
  </div></div>
}

export function ProtectedNamesDemo() {
  const [account, setAccount] = useState(0)
  useEffect(() => {
    const reset = () => setAccount((n) => n + 1)
    const moved = () => whenFree(reset)
    window.addEventListener('bx:tenant-changed', moved)
    return () => { window.removeEventListener('bx:tenant-changed', moved); dropWaiting(reset) }
  }, [])
  return <div className="pn-page"><div className="pn-screen">
    <PageTitle>Practice with a risky name</PageTitle>
    <ProtectedNamesDemoContent key={account} />
  </div></div>
}

function ProtectedNamesDemoContent() {
  const demo = true
  const api = useApi('/api/protected-names?demo=1')
  const [selection, setSelection] = useState(null)
  const [policyId, setPolicyId] = useState('')
  const [preview, setPreview] = useState(null)
  const [undo, setUndo] = useState(null)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState('')
  const [sending, setSending] = useState(false)
  useHold(sending)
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
  const writeOff = off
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
    setSending(writes)
    setResult(null)
    const response = await authFetch(`/api/protected-names/${path}?demo=1`, { method: 'POST', body: JSON.stringify({ ...body, demo: true }) })
    busyRef.current = false
    if (!alive.current) return null
    setBusy('')
    setSending(false)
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

  return <div className="pn-demo-page">
    <div className="pn-note">Separate sandbox · Uses sample objects only. Demo actions do not send changes to your customer account.</div>
    <div className="pn-row pn-spread"><p>{report?.checked_at ? `Last checked ${new Date(report.checked_at).toLocaleString()}. ` : ''}Checking does not change Infoblox. Showing sample data.</p><button type="button" disabled={!report || off} onClick={() => window.print()}>Print report</button></div>
    {(api.error || (!api.loading && !report)) && <p role="alert">Could not check. {isNoPermission(api.error) ? noPermissionText(api.error) : `${api.error?.message || 'No report was returned.'} Run demo check to try again.`}</p>}

      {report?.errors?.length > 0 && <div className="pn-notice" role="status"><strong>Could not check everything.</strong><ul>{report.errors.map((error, i) => <li key={i}>{error}</li>)}</ul></div>}

      <section className="pn-box pn-demo" aria-label="Demo scenario"><div className="pn-scenario">
        <div className="pn-scenario-actions"><h2>Show the WPAD problem</h2><p>Create a fake rogue record in the sandbox, then run the same name check.</p>
          <button type="button" className="pn-primary" disabled={off} onClick={() => runDemo('plant')}>Create sample conflict</button>
          <button type="button" disabled={off} onClick={check}>Run demo check</button>
          <button type="button" disabled={off} onClick={() => runDemo('reset')}>Reset demo data</button>
        </div>
        <div className="pn-demo-result"><h2>Demo result</h2><p>The sample WPAD device uses <strong>192.0.2.66</strong>. It demonstrates how a DNS name can point clients to an unwanted proxy.</p><p>This is sandbox data, not a finding in a customer environment.</p><div className="pn-next-steps"><article><h3>NIOS: review an RPZ option</h3><ol><li>Confirm the service is not needed in this view.</li><li>Review RPZ rules in the NIOS Grid.</li><li>Restrict dynamic updates separately.</li></ol></article><article><h3>Universal DDI: preview a policy option</h3><ol><li>Choose a sample policy below.</li><li>Preview the named list and policy rule.</li><li>Apply in the sandbox and check the sample lookup.</li></ol><button type="button" disabled={!canPreview} onClick={previewChanges}>Preview demo policy</button></article></div></div>
      </div></section>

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
                <td><label className="pn-name"><input type="checkbox" className="ax-choice" aria-label={`Select ${row.name}${row.view ? ` in ${row.view}` : ''}`} disabled={off || !row.can_block} checked={rowNames(row).every(name => nameSet.has(name)) && !!row.can_block} onChange={(e) => select(row, e.target.checked)} /><span>{row.name}</span></label>
                  {row.domains?.length ? <details className="pn-context"><summary>{row.domains.length} domains</summary>{row.domains.join(', ')}</details> : (row.zone || row.view) && <p className="pn-context">{[row.zone, row.view].filter(Boolean).join(' · ')}</p>}</td>
                <td>{row.holder || (row.state === 'unchecked' ? 'Could not check' : row.state === 'open' ? 'Nobody' : 'No holder reported')}</td>
                <td><span className={`pn-state pn-${row.state}`}>{stateText(row)}</span></td>
                <td>{row.suggested}{row.note && <p>{row.note}</p>}</td>
              </tr>)}</tbody></table> : <p>No names in this group.</p>}
          </section>)}</div>}
          <div className="pn-actions pn-row">
            <label className="pn-policy">Policy<Select aria-label="Policy" disabled={!report || off} value={policyId} onChange={(e) => { setPolicyId(e.target.value); clearPreview() }}>
              <option value="">Choose a policy</option>{report?.policies?.map((p) => <option key={p.id} value={String(p.id)}>{p.name}{p.is_default ? ' (default)' : ''}</option>)}
            </Select></label>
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
    <PrintReport report={checking ? null : report} demo={demo} result={result} />
  </div>
}
