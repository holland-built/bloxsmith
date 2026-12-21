import { useOnPartOff } from '../lib/groups.js'
import { holdPage } from '../lib/wizardState.js'
import TextInput from './ax/TextInput.jsx'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Wizard from './Wizard.jsx'
import { COLORS, FIELD_CLS, FOCUS_RING, PreviewApply } from './ui.jsx'
import ChangeRefField from './ChangeRefField.jsx'
import { authFetch, tokenFetch, withChangeRef, withToken } from '../lib/authFetch.js'
import { useChangeRef, useReadOnly, useWriteTarget } from '../lib/writeTarget.js'
import { canRemoveOriginal, groupCopyRows } from '../lib/zoneCopy.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import Select from './ax/Select.jsx'
import ScrollBox from './ScrollBox.jsx'
import './ax/choices.css'
import './wizard-review.css'

const TH = 'text-left font-medium text-muted px-2 py-1 border-b border-line break-normal'
const TD = 'px-2 py-1 border-b border-line align-top break-words'
// A header that stays in view while a long table scrolls inside its box.
const STICKY_TH = `${TH} sticky top-0 z-10 bg-card`
const shown = (value) => typeof value === 'string' ? value : JSON.stringify(value)

function CheckTable({ plan }) {
  return <>
    <table className="w-full text-copy" aria-label="Records to copy">
      <thead><tr>{['Type', 'Copy', 'Already there', 'Not copied'].map(h => <th key={h} className={TH} style={{ textAlign: h === 'Type' ? 'left' : 'right' }}>{h}</th>)}</tr></thead>
      <tbody>{groupCopyRows(plan.rows).map(row => <tr key={row.type}>
        <td className={TD}>{row.type}</td>{['copy', 'already', 'not_copied'].map(key => <td key={key} className={`${TD} tabular-nums text-right`}>{row[key].toLocaleString()}</td>)}
      </tr>)}</tbody>
    </table>
    <p>Identical records are left as they are. Records with the same name and type but different data are not changed.</p>
    {!!plan.clashes?.length && <div>
      <h3 className="font-medium mb-2" style={{ color: COLORS.crit }}>Different data at the destination</h3>
      <ScrollBox label="Scrollable records with different data" className="max-h-[320px]">
        <table className="w-full table-fixed text-copy" aria-label="Records with different data"><thead><tr>{['Name / type', 'Here', 'There'].map(h => <th key={h} className={STICKY_TH}>{h}</th>)}</tr></thead>
          <tbody>{plan.clashes.map((r, i) => <tr key={i}><td className={TD}>{r.name} {r.type}{r.why && <p>{r.why}</p>}</td><td className={TD}>{shown(r.here)}</td><td className={TD}>{shown(r.there)}</td></tr>)}</tbody>
        </table>
      </ScrollBox>
    </div>}
    {!!plan.not_copied?.length && <details><summary className={`cursor-pointer ${FOCUS_RING}`}>Not copied ({plan.not_copied.length})</summary>
      <ScrollBox label="Scrollable records not copied" className="mt-2 max-h-[320px]"><ul className="space-y-2 text-copy">{plan.not_copied.map((r, i) => <li key={i}>{r.name} {r.type}: {r.why}</li>)}</ul></ScrollBox>
    </details>}
  </>
}

// The last button of a step stands in the job's bottom row, beside Back, with
// what has to be read first above both, as in every other job (WizardReview.jsx).
function AtFoot({ apply }) {
  const here = useRef(null)
  const [foot, setFoot] = useState(null)
  useEffect(() => { setFoot(here.current.closest('[data-wizard]').querySelector('.wizard-nav')) }, [])
  return <span ref={here} hidden>{foot && apply(undefined, (lines, button) =>
    <>{createPortal(lines, foot.firstChild)}{createPortal(button, foot.lastChild)}</>)}</span>
}

// `switched`: the page moved to another Infoblox account while a copy or a
// removal ran, or after one ended. Its result is shown, and nothing more can be
// started from it. onRunChange says whether one runs (busy) or has ended (done).
export default function ZoneCopyWizard({ zones, initialZone, switched = false, onClose, onRunChange }) {
  const [zoneId, setZoneId] = useState(initialZone?.id || '')
  // Kept, so the result still names the zone once its account's list has gone.
  const lastZone = useRef(null)
  const zone = zones.find(z => z.id === zoneId) ?? (lastZone.current?.id === zoneId ? lastZone.current : undefined)
  lastZone.current = zone ?? null
  const [move, setMove] = useState(false)
  const [tenant, setTenant] = useState('')
  const [targets, setTargets] = useState({ tenants: [], views: [] })
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState('')
  const [fqdn, setFqdn] = useState(initialZone?.fqdn || '')
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('idle')
  const [progress, setProgress] = useState(null)
  const [result, setResult] = useState(null)
  const [removeState, setRemoveState] = useState('idle')
  const [removePlan, setRemovePlan] = useState(null)
  const [removed, setRemoved] = useState(null)
  const [confirmed, setConfirmed] = useState(false)
  const [forceRef, setForceRef] = useState(false)
  const [removing, setRemoving] = useState(false) // the removal itself is on its way, not its check
  const asked = useRef(0)
  const stream = useRef(null)
  const cr = useChangeRef()
  const source = useWriteTarget()
  const inUse = useReadOnly()
  const target = targets.tenants.find(t => t.id === tenant) || targets.tenants.find(t => t.current)
  const refNeeded = forceRef || target?.needs_ref
  const mayRemove = canRemoveOriginal(move, plan, result)
  const busy = status === 'busy' || removeState === 'busy'

  useEffect(() => {
    let live = true
    setLoading(true)
    setView('')
    authFetch(`/api/dns/zone-copy/targets${tenant ? `?tenant=${encodeURIComponent(tenant)}` : ''}`, { cache: 'no-store' }).then(r => {
      if (!live) return
      setLoading(false)
      if (!r.ok) { setTargets({ tenants: [], views: [] }); setError(r.data?.error || 'Could not load destinations. Close and try again.'); return }
      setTargets(r.data)
      setError('')
      if (!tenant) setTenant(r.data.tenants.find(t => t.current)?.id || '')
      if (r.data.views.length === 1) setView(r.data.views[0].id)
    })
    return () => { live = false }
  }, [tenant])
  useEffect(() => () => stream.current?.abort(), [])
  const done = status === 'applied'
  // Before the screen is drawn, so the page always knows a copy is running once it says so.
  useLayoutEffect(() => { onRunChange?.({ busy, done }); return () => onRunChange?.({ busy: false, done: false }) }, [busy, done, onRunChange])

  function clearPlan() {
    setPlan(null); setResult(null); setError(''); setProgress(null); setStatus('idle')
    setRemovePlan(null); setRemoveState('idle'); setRemoved(null); setConfirmed(false); setForceRef(false)
  }

  // A copy or a removal on its way, and how it ended, stay on screen until they
  // are closed, even when Dashboard is switched off meanwhile.
  const keep = status === 'busy' || removing || done
  useEffect(() => (keep ? holdPage() : undefined), [keep])
  // A check made before Automation was switched off, or still on its way then, counts for nothing.
  useOnPartOff('automation', () => {
    if (status === 'busy' || removing) return
    asked.current++
    if (!done) clearPlan()
    else if (!removed) { setRemovePlan(null); setRemoveState('idle'); setConfirmed(false) }
  })

  async function check() {
    const mine = ++asked.current
    setError(''); setPlan(null); setResult(null)
    const r = await authFetch('/api/dns/zone-copy/check', { method: 'POST', body: JSON.stringify({ zone_id: zoneId, dest_tenant: tenant, dest_view: view, dest_fqdn: fqdn.trim(), move }) })
    if (mine !== asked.current) return false
    if (!r.ok || !r.data?.ok) { setError(r.data?.error || 'Could not check this copy. Try again.'); if (r.status === 428) setForceRef(true); return false }
    setPlan(r.data); setStatus('previewed')
  }

  async function copy() {
    if (busy || !plan) return
    setStatus('busy'); setError(''); setProgress(null)
    const controller = new AbortController()
    stream.current = controller
    let final = false
    try {
      const url = withToken(withChangeRef(`/api/dns/zone-copy/stream?plan=${encodeURIComponent(plan.plan_id)}`))
      const response = await tokenFetch(url, { signal: controller.signal, cache: 'no-store' })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        if (response.status === 428) setForceRef(true)
        setError(body.error || 'The copy was refused. Check the destination and try again.')
        setStatus('previewed'); return
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, '\n')
        let end
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2)
          const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
          if (!data) continue
          const event = JSON.parse(data)
          if ('verified' in event || 'run_id' in event || frame.includes('event: final')) {
            final = true; setResult(event); setStatus('applied')
            if (event.error) setError(event.error)
          } else if (event.error) {
            final = true; setStatus('applied'); setError(event.error)
          } else setProgress(event)
        }
        if (done || final) break
      }
      await reader.cancel()
      if (!final) throw new Error('incomplete')
    } catch {
      if (!controller.signal.aborted) { setStatus('applied'); setError('The connection ended before verification. Check the destination before trying again. Cannot remove the original.') }
    } finally { stream.current = null }
  }

  async function remove(dry) {
    const mine = ++asked.current
    setRemoveState('busy'); setRemoving(!dry); setError('')
    const r = await authFetch('/api/dns/zone-copy/remove', { method: 'POST', body: JSON.stringify({ plan_id: plan.plan_id, dry }) })
    if (mine !== asked.current) return false
    setRemoving(false)
    if (!r.ok || !r.data?.ok) {
      setError(r.data?.error || 'Could not remove the original. Check it before trying again.')
      if (r.status === 428) setForceRef(true)
      setRemoveState(dry ? 'idle' : 'previewed'); return false
    }
    if (dry) { setRemovePlan(r.data); setRemoveState('previewed') }
    else { setRemoved(r.data); setRemoveState('applied') }
  }

  const reference = refNeeded && !cr.on && <ChangeRefField value={cr.ref} onChange={cr.change} />
  const outcome = result && <>
    <p role="status" style={{ color: result.verified ? COLORS.ok : COLORS.crit }}>{result.verified ? 'Copy verified.' : 'Copy could not be verified.'}</p>
    <p>{result.made ?? 0} copied. {result.already ?? 0} already there. {result.failed?.length || 0} failed.</p>
    {!!result.failed?.length && <ScrollBox label="Scrollable failed records" className="max-h-[320px]"><ul>{result.failed.map((r, i) => <li key={i}>{shown(r)}</li>)}</ul></ScrollBox>}
    {!!result.differences?.length && <ScrollBox label="Scrollable differences" className="max-h-[320px]"><ul>{result.differences.map((r, i) => <li key={i}>{shown(r)}</li>)}</ul></ScrollBox>}
    {result.undo_hint && <p>{result.undo_hint}</p>}
  </>
  const steps = [
    { title: 'Zone', needs: [!zone && 'Choose a zone.'], body: <>
      <label className="grid gap-1">Zone<Select aria-label="Zone" className={FIELD_CLS} value={zoneId} onChange={e => { clearPlan(); setZoneId(e.target.value); setFqdn(zones.find(z => z.id === e.target.value)?.fqdn || '') }}>
        <option value="">Choose a zone</option>{zones.filter(z => z.id).map(z => <option key={z.id} value={z.id}>{z.fqdn} ({z.view || 'default'})</option>)}
      </Select></label>
      <fieldset className="wizard-choices"><legend className="mb-2">What do you want to do?</legend>{[[false, 'Copy'], [true, 'Move']].map(([value, label]) => <label key={label} className="wizard-choice">
        <input type="radio" className="ax-choice" name="zone-copy-mode" checked={move === value} onChange={() => { clearPlan(); setMove(value) }} />{label}
      </label>)}</fieldset>
      <p>A move copies and verifies first. Removing the original is a separate step.</p><p>Up to 5,000 records per zone.</p>
    </> },
    { title: 'Where to', needs: [loading && 'Wait for the destinations to load.', !tenant && 'Choose an account.', !view && 'Choose a DNS view.', !fqdn.trim() && 'Enter the zone name there.'], onNext: check, body: <>
      <label className="grid gap-1">Account<Select aria-label="Account" className={FIELD_CLS} value={tenant} onChange={e => { clearPlan(); setTenant(e.target.value) }}>
        <option value="">Choose an account</option>{targets.tenants.map(t => <option key={t.id} value={t.id}>{t.current ? `This account (${t.label})` : t.label}{t.writable ? '' : ' (look only)'}</option>)}
      </Select></label>
      <label className="grid gap-1">DNS view<Select aria-label="DNS view" className={FIELD_CLS} value={view} disabled={loading} onChange={e => { clearPlan(); setView(e.target.value) }}>
        <option value="">{loading ? 'Loading views…' : 'Choose a DNS view'}</option>{targets.views.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
      </Select></label>
      <label className="grid gap-1">Zone name there<TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={fqdn} onChange={e => { clearPlan(); setFqdn(e.target.value) }} /></label>
      {target?.writable === false && <p>That account is look only. You can check the copy, but it must allow changes before copying.</p>}
      {error && <p role="alert" style={{ color: COLORS.crit }}>{error}</p>}
    </> },
    { title: 'Check', body: plan ? <>
      <p>{plan.dest?.zone_exists ? 'Merge into' : 'Create'} {fqdn} in {plan.dest?.label || target?.label}, {plan.dest?.view || view}.</p>
      <CheckTable plan={plan} />
      {move && !!plan.clashes?.length && <p style={{ color: COLORS.crit }}>Cannot remove the original because records have different data at the destination.</p>}
    </> : null },
    { title: 'Copy', needs: status !== 'applied' ? ['Copy and verify the zone first.'] : [], body: plan ? <>
      <p>{zone?.fqdn} to {fqdn} in {plan.dest?.label || target?.label}, {plan.dest?.view || view}.</p>
      {reference}
      <PreviewApply part="outcome" status={status} onApply={copy} applyLabel="Copy zone and records" error={error}
        applyDisabled={inUse.partOff || !target?.writable || (refNeeded && !cr.valid)} applyNote={inUse.partOff ? `${inUse.off}.` : !target?.writable ? 'The destination must allow changes.' : 'Add a change reference to apply.'}>{(apply) => <AtFoot apply={apply} />}</PreviewApply>
      {status === 'busy' && <div role="status"><p>{progress?.label || 'Copying the zone and records…'}</p>{progress?.total > 0 && <progress className="w-full" value={progress.done} max={progress.total} aria-label="Records copied" />}</div>}
      {outcome}
      {result && move && !mayRemove && <p style={{ color: COLORS.crit }}>Cannot remove the original. The copy must match with no clashes or unsupported records.</p>}
    </> : null },
    ...(mayRemove ? [{ title: 'Remove the original', onNext: null, body: <>
      <p>The copy was read back and matches. This removes {zone?.fqdn} and its original records from {zone?.view || 'the source view'}.</p>
      <p style={{ color: COLORS.crit }}>This cannot be undone.</p>
      {removePlan?.message && <p>{removePlan.message}</p>}
      {removePlan?.plan && <ScrollBox label="Scrollable list of what will be removed" className="max-h-[320px]"><ul>{removePlan.plan.map((r, i) => <li key={i}>{r.label || r.id}</li>)}</ul></ScrollBox>}
      {!removed && <label className="flex items-start gap-2"><input type="checkbox" className="ax-choice" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I have checked the copy and want to remove the original zone and its records.</label>}
      {reference}
      {source.data?.writable === false && <p>The source account is look only. It must allow changes before the original can be removed.</p>}
      <PreviewApply status={removeState} onPreview={() => remove(true)} onApply={() => remove(false)} destructive
        previewLabel="Check removal" applyLabel="Remove the original" error={error}
        applyDisabled={inUse.partOff || !confirmed || source.checking || source.error || source.data?.writable !== true || (forceRef && !cr.valid)}
        applyNote={inUse.partOff ? `${inUse.off}.` : 'Check the copy and confirm removal first.'} message={removed ? 'The original zone and its records were removed.' : null}>{(apply) => <AtFoot apply={apply} />}</PreviewApply>
    </> }] : []),
  ]

  if (switched && !busy) return <section className="my-4 min-w-0 grid gap-2 text-copy" aria-label="Copy or move a DNS zone" data-copy-left="">
    <p>The Infoblox account was switched. This is how the copy ended in the account it started in.</p>
    <p>{zone?.fqdn} to {fqdn} in {plan?.dest?.label || target?.label}, {plan?.dest?.view || view}.</p>
    {outcome}
    {move && <p>{removed ? 'The original zone and its records were removed.' : removeState === 'previewed' && error ? 'Check the original zone in its own account.' : 'The original zone was not removed.'}</p>}
    {error && <p role="alert" style={{ color: COLORS.crit }}>{error}</p>}
    <div><button type="button" className={`wizard-back ${FOCUS_RING}`} onClick={onClose}>Close copy or move</button></div>
  </section>

  return <div className="my-4 min-w-0">
    <div className="flex justify-end mb-2"><button type="button" className={`wizard-back ${FOCUS_RING}`} disabled={busy} onClick={onClose}>Close copy or move</button></div>
    <Wizard id="zone-copy" title="Copy or move a DNS zone" tenant={inUse} steps={steps} flow={{ status: busy ? 'busy' : status }}
      onFinish={status === 'applied' && (!mayRemove || removed) ? onClose : undefined} finishLabel="Done" />
  </div>
}
