import { useEffect, useState } from 'react'
import Button from '../components/ax/Button.jsx'
import Select from '../components/ax/Select.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import '../components/ax/choices.css'
import { ReadOnlyNote } from '../components/kit.jsx'
import { Pager } from '../components/ListParts.jsx'
import { FetchError, FIELD_CLS, PreviewApply } from '../components/ui.jsx'
import ViaLine from '../components/ViaLine.jsx'
import { useApi } from '../lib/api.js'
import { authFetch } from '../lib/authFetch.js'
import { pageOf } from '../lib/evidenceRows.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { selectedSites, suggestedSites } from '../lib/siteList.js'
import { useHold } from '../lib/useHold.js'
import { mergeVia } from '../lib/via.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import { useReadOnly } from '../lib/writeTarget.js'

const sources = { network: 'Busiest (7 days)', inforank: 'InfoRank', both: 'Both lists', either: 'Either list' }

function TypeWord({ word, value, change }) {
  return <label className="flex items-center gap-2">
    Type {word}
    <TextInput {...MACHINE_TEXT} className={`${FIELD_CLS} w-32`} value={value} onChange={e => change(e.target.value)} />
  </label>
}

function Names({ label, sites }) {
  if (!sites?.length) return null
  return <p className="break-words"><b>{label} ({sites.length})</b> {sites.join(', ')}</p>
}

// Both paths replay the exact request behind the preview. The parent keys
// this component by that request, so even a late preview cannot survive edits.
function Review({ request, ro, proposal, done }) {
  const flow = useWriteFlow(proposal ? '/api/lists/proposal/apply' : '/api/lists/apply')
  const [word, setWord] = useState('')
  const plan = flow.preview
  const drops = !!plan?.drop?.length
  const changed = !!plan?.to_add?.length || drops
  const policies = plan?.other_policies
  const warn = !plan?.policies_known || !!policies?.length
  const apply = () => flow.runApply({ ...request, fingerprint: plan.fingerprint, ...(drops && { confirm: word }) }, reply => {
    const message = `${reply.list?.name || plan.list.name} · Added ${reply.to_add?.length ?? 0}, removed ${reply.drop?.length ?? 0}. ${reply.warning || ''}`
    done?.(message, reply._via)
    return message
  })
  return (
    <PreviewApply status={flow.status} error={flow.error} via={flow.via} mcpWrite
      message={flow.status === 'applied' ? flow.message : null}
      disabled={ro.partOff || !request}
      previewLabel={proposal ? 'Preview proposal' : 'Preview'}
      applyLabel={proposal ? 'Apply proposal' : 'Apply'}
      destructive={drops}
      applyDisabled={ro.blocked || !changed || !plan?.fingerprint || (drops && word !== 'delete')}
      onPreview={() => { setWord(''); flow.runPreview(request, 'Apply') }} onApply={apply}>
      {button => flow.failed ? <ViaLine via={flow.failed._via} /> : plan && <div className="sec-open flex flex-col gap-2">
        <h2>Preview for {plan.list.name}</h2>
        <Names label="Add" sites={plan.to_add} />
        <Names label="Remove" sites={plan.drop} />
        {!changed && <p>No changes to apply.</p>}
        <Names label="Risky" sites={plan.risky?.map(t => t.domain)} />
        <Names label="Unchecked" sites={plan.unchecked} />
        {plan.reason && <p>{plan.reason}</p>}
        <p className={warn ? 'sec-risk-warn' : 'text-muted'}>
          {!plan.policies_known ? 'Could not verify which policies use this list. Other policies may be affected.'
            : policies?.length ? `These policies also use this list: ${policies.join(', ')}.` : 'No other policies use this list.'}
        </p>
        <ViaLine via={plan._via} />
        {drops && <TypeWord word="delete" value={word} change={setWord} />}
        <div className="flex items-center gap-2 flex-wrap">{button()}</div>
      </div>}
    </PreviewApply>
  )
}

function Daily({ list, ro }) {
  const watches = useApi('/api/lists/watches')
  const proposals = useApi('/api/lists/proposals', { poll: 3600000 })
  const [source, setSource] = useState('network')
  const [stop, setStop] = useState(null)
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [via, setVia] = useState(null)
  useHold(busy)
  const watched = Object.values(watches.data?.watches ?? {})
  const tenant = watches.data?.tenant
  const off = busy || ro.partOff || !tenant || !!watches.error

  function refresh(text, route) {
    setVia(route)
    setMessage(text)
    watches.refetch()
    proposals.refetch()
  }

  async function save(body) {
    setBusy(true)
    const r = await authFetch('/api/lists/watch', { method: 'POST', body: JSON.stringify({ ...body, tenant }) })
    setBusy(false)
    setVia(r.data?._via)
    if (!r.ok || !r.data?.ok) { setMessage(r.data?.error || 'Could not save the watch.'); return }
    setStop(null)
    refresh(body.on ? `Watching ${list.name} daily.` : 'Watch disabled.', r.data._via)
  }

  return <section className="flex flex-col gap-2 border-b border-border pb-4">
    <div className="flex items-center gap-3 flex-wrap">
      <h2 className="font-medium">Daily watch</h2>
      <label className="flex items-center gap-2">Watch source
        <Select className={FIELD_CLS} value={source} onChange={e => setSource(e.target.value)}>
          {Object.entries(sources).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Select>
      </label>
      <Button label="Watch daily" disabled={off || !list || watched.some(w => String(w.list_id) === String(list.id))}
        onClick={() => save({ on: true, list_id: Number(list.id), list_name: list.name, use: source, top: 100 })} />
    </div>
    <p className="text-copy text-muted">Once a day, opening Overview or this tab checks for changes. Only sites the watch added can be removed. Nothing changes until you approve.</p>
    <FetchError error={watches.error} what="daily watches" />
    <FetchError error={proposals.error} what="proposals" />
    {message && <p role="status">{message}</p>}
    <ViaLine via={mergeVia([via, proposals.data?._via])} />
    {watched.map(w => <div className="flex gap-3 items-center flex-wrap" key={w.list_id}>
      <b>{w.list_name}</b> {sources[w.use]} · Top {w.top}
      {stop === w.list_id ? <>
        <TypeWord word="disable" value={word} change={setWord} />
        <Button label="Disable watch" variant="destructive" disabled={off || word !== 'disable'}
          onClick={() => save({ list_id: w.list_id, on: false, confirm: word })} />
        <Button label="Cancel" disabled={busy} onClick={() => setStop(null)} />
      </> : <Button label="Stop watching" disabled={off} onClick={() => { setWord(''); setStop(w.list_id) }} />}
    </div>)}
    {proposals.data?.proposals?.map(({ list_id, list_name, proposal: p }) => (
      <div className="flex flex-col gap-2 border-t border-border pt-3" key={`${list_id}-${p.at}`}>
        <h3 className="font-medium">Proposal for {list_name}</h3>
        {p.error ? <p role="alert">{p.error}</p> : <>
          <Names label="Add" sites={p.add} />
          <Names label="Remove" sites={p.drop} />
          <Names label="Risky sites left out" sites={p.risky?.map(t => t.domain)} />
          {!!p.unchecked && <p>Left out {p.unchecked} unchecked sites. {p.reason}</p>}
          <Review proposal ro={ro} request={tenant && { list_id, at: p.at, tenant }} done={refresh} />
        </>}
      </div>
    ))}
  </section>
}

function SiteTable({ rows, list, tenant, ro }) {
  const [asked, setPage] = useState(0)
  const page = pageOf(rows, asked)
  // What was ticked, each with the warning it had then: a tick approves only that
  // one, so a site whose warning changed since is no longer selected.
  const [ticks, setTicks] = useState({})
  const warning = r => JSON.stringify([r.threat, r.unchecked])
  const selected = Object.keys(ticks).map(d => rows.find(r => r.domain === d)).filter(r => r && ticks[r.domain] === warning(r))
  const picked = selected.map(r => r.domain)
  const request = list && selected.length ? { tenant, list: { id: Number(list.id) }, ...selectedSites(selected) } : null
  const toggle = r => setTicks(({ [r.domain]: _was, ...rest }) => picked.includes(r.domain) ? rest : { ...rest, [r.domain]: warning(r) })
  return <>
    <div className="flex flex-wrap items-start gap-4">
      <span className="mt-2">{picked.length} of {rows.length} selected</span>
      <Review key={JSON.stringify(request)} request={request} ro={ro} />
    </div>
    <Names label="Selected on other pages" sites={picked.filter(d => !page.rows.some(r => r.domain === d))} />
    <table aria-label="Suggested websites">
      <thead><tr><th>Website</th><th>Source</th><th style={{ textAlign: 'right' }}>Threat check</th></tr></thead>
      <tbody>
        {page.rows.map(r => { const { domain, source, threat, unchecked } = r; return (
          <tr key={domain} className={picked.includes(domain) ? 'selected' : ''} onClick={() => toggle(r)}>
            <td><label className="flex items-center gap-3 cursor-pointer break-all" onClick={e => e.stopPropagation()}>
              <input type="checkbox" className="ax-choice" checked={picked.includes(domain)} onChange={() => toggle(r)} />
              {domain}
            </label></td>
            <td>{source}</td>
            <td className={threat ? 'sec-risk-crit' : unchecked ? 'sec-risk-warn' : 'text-muted'}>
              {threat ? `Risky · ${threat.class || 'Threat'} (level ${threat.level})` : unchecked ? 'Unchecked' : 'No threat found'}
            </td>
          </tr>
        ) })}
      </tbody>
    </table>
    <Pager page={page} onPage={setPage} what="websites" of={`${rows.length} websites`} />
  </>
}

function Suggestions() {
  const ro = useReadOnly()
  const targets = useApi('/api/lists/targets')
  const feed = useApi('/api/lists/suggestions')
  const [id, setId] = useState('')
  const lists = targets.data?.lists ?? []
  const list = lists.find(l => String(l.id) === id)
  const rows = suggestedSites(feed.data)
  return <div className="sec-calm flex flex-col gap-4">
    <div className="flex items-center flex-wrap gap-4">
      <label className="flex items-center gap-2">Custom list
        <Select className={FIELD_CLS} value={id} onChange={e => setId(e.target.value)}>
          <option value="">Choose a list</option>
          {lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
      </label>
      <span className="text-muted text-copy">Top 100 from this network (7 days) and InfoRank</span>
      <a className="ml-auto" href="#protected-names">Edit never-add sites on Risky names</a>
    </div>
    <ReadOnlyNote ro={ro} what={ro.partOff ? "Turn on Automation to preview changes." : "You can preview changes."} />
    <FetchError error={targets.error} what="custom lists" />
    {targets.data && !lists.length && <p>No custom lists found.</p>}
    <Daily list={list} ro={ro} />
    <FetchError error={feed.error} what="website suggestions" />
    {feed.loading && !feed.data && <p role="status">Checking websites for threats…</p>}
    <ViaLine via={mergeVia([targets.data?._via, feed.data?._via])} />
    {feed.data?.missing && <p className="sec-risk-warn">{feed.data.missing}</p>}
    {feed.data?.reason && <p className="sec-risk-warn">{feed.data.reason}</p>}
    {feed.data && (rows.length ? <>
      <p className="text-copy text-muted">Selecting a risky or unchecked site includes it despite the warning.</p>
      <SiteTable key={feed.data.tenant} rows={rows} list={list} tenant={feed.data.tenant} ro={ro} />
    </> : <p>No websites to suggest.</p>)}
  </div>
}

export default function WebsiteSuggestions() {
  const [visit, setVisit] = useState(0)
  useEffect(() => {
    const reset = () => setVisit(n => n + 1)
    window.addEventListener('bx:tenant-changed', reset)
    return () => window.removeEventListener('bx:tenant-changed', reset)
  }, [])
  return <Suggestions key={visit} />
}
