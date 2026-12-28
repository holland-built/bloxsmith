import { useCallback, useEffect, useRef, useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { nameView, summarize, visibleNames, fixText, inSystem, riskWord } from '../lib/protectedNamesComparison.js'
import { pageOf } from '../lib/evidenceRows.js'
import { Pager } from '../components/ListParts.jsx'
import EvidenceList, { StatusTag } from '../components/EvidenceList.jsx'
import './ProtectedNamesComparison.css'
import Select from '../components/ax/Select.jsx'
import '../components/ax/choices.css'

const URL_DNS = '/api/protected-names/comparison'
// A name with a record is one to verify, not a fault, so neither its risk nor
// its record count is coloured (UX round 5). Amber is for a check that failed.
const SERIOUS = ['Critical', 'High']
const tone = status => status === 'unchecked' ? 'pn-warn' : ['found', 'account_wide'].includes(status) ? undefined : status === 'none' ? 'pn-ok' : 'pn-muted'

const foundIn = place => `${place.platform === 'nios' ? `NIOS Grid ${place.grid || '(name not returned)'}` : 'Universal DDI'}, view ${place.view}`
const recordRow = (place, i) => ({ key: place.id || `r${i}`, where: foundIn(place), zone: place.zone, value: `${place.type || ''} ${place.value || ''}`.trim() })
const dhcpRow = (hit, i) => ({
  key: `d${i}`, zone: `option ${hit.code}`, value: hit.value,
  where: `${hit.where}${!hit.used_by ? '' : `, ${hit.used_by.length ? `used by ${hit.used_by.slice(0, 3).join(', ')}${hit.used_by.length > 3 ? ` and ${hit.used_by.length - 3} more` : ''}` : 'not in use'}`}${hit.platform ? '' : ' (account-wide)'}`,
})

function Places({ rows }) {
  const [asked, setPage] = useState(0)
  if (!rows.length) return null
  const page = pageOf(rows, asked)
  return <div>
    <table><thead><tr><th scope="col">Found in</th><th scope="col">Zone</th><th scope="col">Value</th></tr></thead>
      <tbody>{page.rows.map(row => <tr key={row.key}><td>{row.where}</td><td>{row.zone}</td><td>{row.value}</td></tr>)}</tbody></table>
    <Pager page={page} onPage={setPage} what="places" of={`${rows.length.toLocaleString('en-US')} places`} />
  </div>
}

// The risk and the two answers stay apart: how bad the name is, whether a DNS
// record has it, and whether DHCP hands it out.
const Facts = ({ status, records, dhcp }) => <span className="pn-facts">
  <StatusTag status={status} />
  <span><i>DNS records</i> <b className={records.tone}>{records.text}</b></span>
  {dhcp && <span><i>In DHCP</i> <b className={dhcp.tone}>{dhcp.text}</b></span>}
</span>

const WILDCARD = '*'
function wildcardRow(wildcards) {
  const status = { word: 'Check', tone: 'neutral' }
  const text = `${wildcards.length} wildcard ${wildcards.length === 1 ? 'record' : 'records'}`
  return { id: WILDCARD, title: '* wildcard', status, wildcards, extra: <Facts status={status} records={{ text }} /> }
}
function nameRow(view) {
  const status = { word: riskWord(view.risk), tone: 'neutral' }
  return {
    id: view.name, title: view.name, status, view, find: [view.usedBy],
    extra: <Facts status={status} records={{ text: view.recordText, tone: tone(view.recordStatus) }} dhcp={{ text: view.dhcpText, tone: tone(view.dhcpStatus) }} />,
  }
}

function NameDetail({ row }) {
  if (row.id === WILDCARD) return <div className="pn-body"><p>A wildcard answers any name in its zone, including the names in this list.</p><Places rows={row.wildcards.map(recordRow)} /></div>
  const { view } = row
  return <div className="pn-body">
    <p>{view.usedBy}</p>
    <dl className="pn-answers"><div><dt>DNS records</dt><dd className={tone(view.recordStatus)}>{view.recordText}</dd></div><div><dt>In DHCP</dt><dd className={tone(view.dhcpStatus)}>{view.dhcpText}</dd></div></dl>
    <Places rows={[...view.places.map(recordRow), ...view.hits.map(dhcpRow)]} />
    {view.policy?.status === 'found' && <p>Block rule configured: {view.policy.items.map(item => item.name).join(', ')}.</p>}
    {view.policy?.status === 'none' && <p>No Universal DDI block rule.</p>}
    {(view.state === 'found' || view.state === 'account_wide') && <p className="pn-fix"><b>Fix:</b> {fixText(view)}</p>}
  </div>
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
  const shown = visibleNames(views, '', onlyFound && !query.trim())
  const wildcards = (report?.wildcards || []).filter(inSystem(system))
  const errors = [...(report?.errors || []), ...(dhcp?.errors || [])]
  const policyUnread = views.some(view => view.policy?.status === 'unchecked')
  // A search looks in every name, also the ones "Only names found" hides.
  const searching = !!query.trim()
  // Worst first. A wildcard only needs a check, so it comes after Critical and High.
  const rows = shown.map(nameRow)
  if (wildcards.length > 0 && !searching) rows.splice(shown.filter(view => SERIOUS.includes(view.risk)).length, 0, wildcardRow(wildcards))
  // The list calls this with what is typed in its box; the address stays as it is.
  const listen = useCallback(({ find }) => { setQuery(find); return window.location.hash }, [])

  return <section className="pn-compare" aria-label="Risky names on this account" aria-busy={checking}>
    <div className="pn-compare-tools">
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
        <b>{total.found} {total.found === 1 ? 'name' : 'names'} to verify</b>
        {` · ${total.records} with a DNS record · ${dhcp ? `${total.dhcp} configured in DHCP` : 'checking DHCP…'}`}
        {dhcp && ` · ${total.clear} clear`}
        {total.account_wide > 0 && ` · ${total.account_wide} in account-wide DHCP only`}
        {total.unchecked > 0 && <b className="pn-warn">{` · ${total.unchecked} could not be checked`}</b>}
      </p>
      <p>{views.filter(view => ['found', 'none'].includes(view.records.status)).length} of {report.distinct_names} names checked in {report.errors.length ? '' : 'all '}{(report.zones_checked || 0).toLocaleString('en-US')} zones (reverse zones left out) · {total.not_checked} not checked by this screen</p>
      {/* The source list's A to F codes are not shown: this page cannot say what they mean. */}
      <p>Could not check: NIOS RPZ rules{policyUnread ? ' and Universal DDI block rules' : ''}.</p>
      <EvidenceList stateKey="protected-names" label="Names" findLabel="Search names" alwaysFind rows={rows} address={listen} hold
        emptyText={dhcp && !errors.length ? 'No names found.' : 'No names found so far.'}
        renderDetail={row => <NameDetail key={row.id} row={row} />} />
      {!searching && onlyFound && shown.length < views.length && <p>{views.length - shown.length} {views.length - shown.length === 1 ? 'other name is' : 'other names are'} hidden. Untick “Only names found” to see them.</p>}
      {report.checked_at && <p className="pn-small">Checked {new Date(report.checked_at).toLocaleString()}. DHCP shows what is configured.</p>}
    </>}
  </section>
}
