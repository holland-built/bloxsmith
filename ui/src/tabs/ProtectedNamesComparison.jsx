import { useEffect, useRef, useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { nameView, summarize, visibleNames, fixText, inSystem } from '../lib/protectedNamesComparison.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import './ProtectedNamesComparison.css'
import Select from '../components/ax/Select.jsx'
import '../components/ax/choices.css'

const URL_DNS = '/api/protected-names/comparison'
const CAP = 50
const TONE = { Critical: 'pn-crit', High: 'pn-warn' }
const tone = status => ['found', 'unchecked', 'account_wide'].includes(status) ? 'pn-warn' : status === 'none' ? 'pn-ok' : 'pn-muted'

const foundIn = place => `${place.platform === 'nios' ? `NIOS Grid ${place.grid || '(name not returned)'}` : 'Universal DDI'}, view ${place.view}`
const recordRow = (place, i) => ({ key: place.id || `r${i}`, where: foundIn(place), zone: place.zone, value: `${place.type || ''} ${place.value || ''}`.trim() })
const dhcpRow = (hit, i) => ({
  key: `d${i}`, zone: `option ${hit.code}`, value: hit.value,
  where: `${hit.where}${!hit.used_by ? '' : `, ${hit.used_by.length ? `used by ${hit.used_by.slice(0, 3).join(', ')}${hit.used_by.length > 3 ? ` and ${hit.used_by.length - 3} more` : ''}` : 'not in use'}`}${hit.platform ? '' : ' (account-wide)'}`,
})

function Places({ rows, all, showAll }) {
  if (!rows.length) return null
  return <>
    <table><thead><tr><th scope="col">Found in</th><th scope="col">Zone</th><th scope="col">Value</th></tr></thead>
      <tbody>{(all ? rows : rows.slice(0, CAP)).map(row => <tr key={row.key}><td>{row.where}</td><td>{row.zone}</td><td>{row.value}</td></tr>)}</tbody></table>
    {!all && rows.length > CAP && <button type="button" onClick={showAll}>Show all {rows.length}</button>}
  </>
}

// Only GET requests live here. Remounting on account/tab changes discards both
// findings and in-flight responses; generation also rejects older checks.
export default function ProtectedNamesComparison() {
  const [query, setQuery] = useState('')
  const [system, setSystem] = useState('all')
  const [onlyFound, setOnlyFound] = useState(true)
  const [report, setReport] = useState(null)
  const [dhcp, setDHCP] = useState(null)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(true)
  const [open, setOpen] = useState({})
  const [all, setAll] = useState({})
  const request = useRef({ generation: 0, controller: null })

  async function check(fresh) {
    request.current.controller?.abort()
    const controller = new AbortController()
    const generation = ++request.current.generation
    request.current.controller = controller
    const stale = () => generation !== request.current.generation || controller.signal.aborted
    setReport(null)
    setDHCP(null)
    setError('')
    setChecking(true)
    const dns = await authFetch(URL_DNS, { method: 'GET', signal: controller.signal })
    if (stale()) return
    const data = dns.data
    const valid = typeof data?.ok === 'boolean' && Array.isArray(data.errors) && Array.isArray(data.names)
      && data.names.every(entry => entry?.name && entry.records?.status)
    if (dns.ok && valid) setReport(data)
    else setError(data?.error || data?.errors?.[0] || 'The Portal did not return a complete report.')
    setChecking(false)
    if (!dns.ok || !valid) return
    const options = await authFetch(`${URL_DNS}/dhcp${fresh ? '?fresh=1' : ''}`, { method: 'GET', signal: controller.signal })
    if (stale()) return
    setDHCP(options.ok && typeof options.data?.ok === 'boolean' && options.data.names && Array.isArray(options.data.errors)
      ? options.data : { ok: false, names: {}, errors: ['Could not read DHCP options'] })
  }

  useEffect(() => {
    const currentRequest = request.current
    check(false)
    return () => { currentRequest.generation++; currentRequest.controller?.abort() }
  }, [])

  const views = (report?.names || []).map(entry => nameView(entry, dhcp, system))
  const total = summarize(views)
  const shown = visibleNames(views, query, onlyFound)
  const wildcards = (report?.wildcards || []).filter(inSystem(system))
  const errors = [...(report?.errors || []), ...(dhcp?.errors || [])]
  const policyUnread = views.some(view => view.policy?.status === 'unchecked')
  const toggle = key => event => { const isOpen = event.currentTarget.open; setOpen(was => ({ ...was, [key]: isOpen })) }
  const showAll = key => () => setAll(was => ({ ...was, [key]: true }))

  return <section className="pn-compare" aria-label="Production DNS comparison" aria-busy={checking}>
    <div className="pn-compare-tools">
      <input {...MACHINE_TEXT} type="search" aria-label="Search names" placeholder="Search, e.g. wpad" value={query} onChange={event => setQuery(event.target.value)} />
      <Select aria-label="DNS system" value={system} onChange={event => setSystem(event.target.value)}>
        <option value="all">All DNS systems</option><option value="uddi">Universal DDI</option>
        {(report?.grids || []).map(grid => <option key={grid} value={`nios:${grid}`}>NIOS Grid: {grid}</option>)}
      </Select>
      <label className="pn-only"><input type="checkbox" className="ax-choice" checked={onlyFound} onChange={event => setOnlyFound(event.target.checked)} /> Only names found</label>
      <button type="button" className="pn-primary" onClick={() => check(true)}>Check again</button>
    </div>
    {error && <p role="alert" className="pn-warn">Could not check. {error}</p>}
    {checking && <p role="status">Reading DNS zones and records…</p>}
    {errors.length > 0 && <div role="alert" className="pn-notice"><strong>Could not check everything.</strong><ul>{errors.map((message, i) => <li key={i}>{message}</li>)}</ul></div>}
    {report && <>
      <p className="pn-sum" role="status">
        <b className="pn-crit">{total.records} {total.records === 1 ? 'name has' : 'names have'} a record</b>
        {' · '}<b className="pn-warn">{dhcp ? `${total.dhcp} configured in DHCP` : 'checking DHCP…'}</b>
        {dhcp && ` · ${total.clear} clear`}
        {total.account_wide > 0 && ` · ${total.account_wide} in account-wide DHCP only`}
        {total.unchecked > 0 && <b className="pn-warn">{` · ${total.unchecked} could not be checked`}</b>}
      </p>
      <p>{views.filter(view => ['found', 'none'].includes(view.records.status)).length} of {report.distinct_names} names checked in {report.errors.length ? '' : 'all '}{(report.zones_checked || 0).toLocaleString('en-US')} zones (reverse zones left out) · {total.not_checked} not checked by this screen</p>
      <p>Could not check: NIOS RPZ rules{policyUnread ? ' and Universal DDI block rules' : ''}. The A to F codes come from the workbook; their meanings are not in this app.</p>
      <div className="pn-line pn-line-head" aria-hidden="true"><span>Name</span><span>Risk</span><span>DNS records</span><span>Configured in DHCP</span></div>
      {wildcards.length > 0 && !query.trim() && <details onToggle={toggle('*')}>
        <summary className="pn-line"><b>* wildcard</b><span className="pn-warn">Check</span><span className="pn-warn">{wildcards.length} wildcard {wildcards.length === 1 ? 'record' : 'records'}</span><span /></summary>
        {open['*'] && <div className="pn-body"><p>A wildcard answers any name in its zone, including the names below.</p><Places rows={wildcards.map(recordRow)} all={all['*']} showAll={showAll('*')} /></div>}
      </details>}
      {shown.map(view => <details key={view.name} onToggle={toggle(view.name)}>
        <summary className="pn-line"><b>{view.name}</b><span className={TONE[view.risk] || 'pn-muted'}>{view.risk}</span><span className={tone(view.recordStatus)}>{view.recordText}</span><span className={tone(view.dhcpStatus)}>{view.dhcpText}</span></summary>
        {open[view.name] && <div className="pn-body">
          <p>{view.usedBy}</p>
          <Places rows={[...view.places.map(recordRow), ...view.hits.map(dhcpRow)]} all={all[view.name]} showAll={showAll(view.name)} />
          {view.policy?.status === 'found' && <p>Block rule configured: {view.policy.items.map(item => item.name).join(', ')}.</p>}
          {view.policy?.status === 'none' && <p>No Universal DDI block rule.</p>}
          {(view.state === 'found' || view.state === 'account_wide') && <p className="pn-fix"><b>Fix:</b> {fixText(view)}</p>}
          <p>Workbook codes: {view.mitigation}</p>
        </div>}
      </details>)}
      {!shown.length && <p>{query.trim() ? 'No workbook name matches.' : dhcp && !errors.length ? 'No names found.' : 'No names found so far.'}</p>}
      {shown.length > 0 && !query.trim() && onlyFound && <p>{views.length - shown.length} other names are hidden. Untick “Only names found” to see them.</p>}
      {report.checked_at && <p className="pn-small">Checked {new Date(report.checked_at).toLocaleString()}. DHCP shows what is configured.</p>}
    </>}
  </section>
}
