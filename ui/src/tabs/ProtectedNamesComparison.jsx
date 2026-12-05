import { useEffect, useRef, useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { workbookNames, searchNames } from '../lib/protectedNamesComparison.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import './ProtectedNamesComparison.css'

function Evidence({ value, kind }) {
  const status = ['found', 'none'].includes(value?.status) ? value.status : 'unchecked'
  const text = status === 'unchecked' ? 'Could not check' : kind === 'records'
    ? status === 'found' ? 'Record found' : 'No matching record'
    : status === 'found' ? 'Rule found' : 'No matching rule'
  return <div className="pn-evidence">
    <span className={`pn-state pn-${status === 'found' ? kind === 'records' ? 'in_use' : 'owned' : status === 'none' ? 'open' : 'unchecked'}`}>{text}</span>
    {value?.detail && <p>{value.detail}</p>}
    {value?.items?.length > 0 && <ul>{value.items.map((item, i) => <li key={item.id || i}>{[item.name, item.type, item.data, item.list, item.match, item.action].filter(Boolean).join(' · ')}</li>)}</ul>}
  </div>
}

// Only GET requests live here. Remounting on account/tab changes discards both
// findings and in-flight responses; generation also rejects older name checks.
export default function ProtectedNamesComparison() {
  const [query, setQuery] = useState('')
  const [system, setSystem] = useState('all')
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(true)
  const [checkedName, setCheckedName] = useState('')
  const request = useRef({ generation: 0, controller: null })
  const matches = searchNames(query)
  const exact = workbookNames.find(row => row.name.toLowerCase() === query.trim().toLowerCase())
  const suggestions = [...new Map(matches.map(row => [row.name, row])).values()]

  async function check(name = '') {
    request.current.controller?.abort()
    const controller = new AbortController()
    const generation = ++request.current.generation
    request.current.controller = controller
    setReport(null)
    setError('')
    setChecking(true)
    setCheckedName(name)
    const response = await authFetch(`/api/protected-names/comparison${name ? `?name=${encodeURIComponent(name)}` : ''}`, { method: 'GET', signal: controller.signal })
    if (generation !== request.current.generation || controller.signal.aborted) return
    const data = response.data
    const valid = typeof data?.ok === 'boolean' && Array.isArray(data.rows) && Array.isArray(data.errors)
      && data.rows.every(row => row?.name && row.scope?.id && Number.isInteger(row.row))
    if (!response.ok || !valid) setError(data?.error || 'The Portal did not return a complete report. Run the check again.')
    else setReport(data)
    setChecking(false)
  }

  useEffect(() => {
    const currentRequest = request.current
    check()
    return () => { currentRequest.generation++; currentRequest.controller?.abort() }
  }, [])

  function submit(event) {
    event.preventDefault()
    if (query.trim() && !exact) {
      setError('Choose one workbook name from the matching names, or clear the search to check all names.')
      return
    }
    check(exact?.name || '')
  }

  const allRows = report?.rows || []
  const grids = [...new Set(allRows.filter(row => row.scope.platform === 'nios').map(row => row.scope.grid).filter(Boolean))]
  const rows = allRows.filter(row => system === 'all' || (system === 'uddi' ? row.scope.platform === 'uddi' : row.scope.grid === system.slice(5)))
  const incomplete = report && (!report.ok || report.errors.length > 0 || !allRows.length)
  return <>
    <div className="pn-note">Live account data · Read-only check. No DNS settings change when you search or run the check.</div>
    <section className="pn-box pn-compare" aria-label="Production DNS comparison" aria-busy={checking}>
      <div className="pn-row pn-spread"><div><h2>Search DNS systems</h2><p>Search one name, such as <strong>wpad</strong>, or leave blank to check every name in the workbook.</p></div><span className="pn-small">Sources: Universal DDI and imported NIOS Grids</span></div>
      <form id="pn-production-check" className="pn-compare-tools" onSubmit={submit}>
        <label>Name or service<input {...MACHINE_TEXT} type="search" value={query} list="pn-workbook-names" placeholder="Search names, e.g. wpad" onChange={event => setQuery(event.target.value)} /></label>
        <datalist id="pn-workbook-names">{suggestions.map(row => <option key={row.name} value={row.name}>{row.usedBy}</option>)}</datalist>
        <label>DNS systems<select value={system} onChange={event => setSystem(event.target.value)}><option value="all">All DNS systems</option><option value="uddi">Universal DDI</option>{grids.map(grid => <option key={grid} value={`nios:${grid}`}>NIOS Grid: {grid}</option>)}</select></label>
        <button type="submit" className="pn-primary">{checking ? 'Check selected names again' : 'Check selected names'}</button>
      </form>
      {query.trim() && !exact && <div className="pn-suggestions"><p>{suggestions.length ? 'Choose one workbook name:' : 'No matching workbook names. Clear the search to check all names.'}</p><ul>{suggestions.map(row => <li key={row.name}><button type="button" onClick={() => { setQuery(row.name); setError('') }}>{row.name}</button><span>{row.usedBy}</span></li>)}</ul></div>}
      {error && <p role="alert">Could not check. {error}</p>}
      {checking && <p role="status">Checking {checkedName || 'all 213 workbook rows'} against the selected account…</p>}
      {incomplete && <div role="alert" className="pn-notice"><strong>Could not check everything.</strong>{!allRows.length && <p>No usable DNS scopes were returned. This is not a clean result.</p>}<ul>{report.errors.map((message, i) => <li key={i}>{message}</li>)}</ul></div>}
      {report && <p className="pn-small" role="status">{checkedName ? `Results for ${checkedName}` : `${report.workbook_rows} workbook rows · ${report.distinct_names} distinct names`} · {rows.length} scope results{report.checked_at ? ` · Checked ${new Date(report.checked_at).toLocaleString()}` : ''}</p>}
      {allRows.length > 0 && <div className="pn-compare-tablewrap"><table aria-label="Protected names by Portal scope"><thead><tr><th scope="col">Name and risk</th><th scope="col">Portal scope</th><th scope="col">DNS records found</th><th scope="col">Protection found</th><th scope="col">What to do next</th></tr></thead><tbody>
        {rows.map(row => <tr key={`${row.row}-${row.scope.id}`}>
          <th scope="row"><strong>{row.name}</strong> <span className={`pn-state pn-${row.risk === 'Critical' ? 'in_use' : 'open'}`}>{row.risk}</span><p>{row.usedBy || row.category}</p><p className="pn-small">{row.category} · Workbook row {row.row}</p></th>
          <td data-label="Portal scope"><div className="pn-scope"><strong>{row.scope.platform === 'nios' ? `NIOS Grid: ${row.scope.grid || 'Name unavailable'}` : row.scope.platform === 'uddi' ? 'Universal DDI' : 'Could not identify platform'}</strong><p>View: {row.scope.view || row.scope.view_id || 'Not returned'}</p><p>Zone: {row.scope.zone || row.scope.zone_id || 'Not returned'}</p></div></td>
          <td data-label="DNS records found"><Evidence value={row.records} kind="records" /></td>
          <td data-label="Protection found"><div><h3>Policy configuration</h3><Evidence value={row.policy} kind="policy" /><h3>RPZ configuration</h3><Evidence value={row.rpz} kind="rpz" /></div></td>
          <td data-label="What to do next"><span>{row.next_steps || 'Check again when the Portal returns a complete answer.'}</span></td>
        </tr>)}
        {!rows.length && <tr><td colSpan={5}>No returned scopes match this DNS systems filter.</td></tr>}
      </tbody></table></div>}
      <p className="pn-small">Grid names, views and zones come from Portal data. “Rule found” describes configuration; it does not prove live traffic was blocked. A DNS policy does not stop name registration.</p>
    </section>
    <section className="pn-next-steps" aria-label="Platform next steps"><article><h3>NIOS: review in the Grid</h3><ol><li>Confirm the record owner and whether the service is needed in this exact view and zone.</li><li>Review RPZ configuration and applicability in that NIOS Grid; Portal evidence here cannot confirm it.</li><li>Restrict dynamic updates and registration permissions separately.</li></ol></article><article><h3>Universal DDI: review the policy</h3><ol><li>Confirm the record owner before changing a legitimate service.</li><li>Review the named list, rule order and client scope in the selected account.</li><li>Test a lookup separately; configuration alone does not prove enforcement.</li></ol></article></section>
  </>
}
