// One Automate job with its whole-job Remove, on Automate and on Made with
// Bloxsmith, and the demo servers made on the Demo server page.
import { useEffect, useId, useRef, useState } from 'react'
import { COLORS } from './ui.jsx'
import Button from './ax/Button.jsx'
import WritePreview from './WritePreview.jsx'
import { useRefGate } from '../lib/refGate.js'
import { useHold } from '../lib/useHold.js'
import { useGroups, useOnPartOff } from '../lib/groups.js'
import { changesLabel, tickedCount } from '../lib/writeLines.js'
import { failureText } from '../lib/api.js'
import { authFetch } from '../lib/authFetch.js'
import { formatWhen } from '../lib/dates.js'
import { KIND_WORDS } from '../lib/madeDelete.js'
import { WRITE_UNKNOWN, writeFailureText } from '../lib/writeFailure.js'
import RealAccount from './RealAccount.jsx'

const STATUS_WORDS = {
  building: 'Building',
  built: 'Built',
  failed: 'Did not finish',
  removing: 'Removing',
  removed: 'Removed',
  'remove-failed': 'Some items were not confirmed as removed',
  ready: 'Ready',
}

const OBJECT_WORDS = { created: '', removed: 'removed', gone: 'was already gone', failed: 'could not be removed' }
// A removal with no clear answer may have worked, so it is not called a failure.
const objectWord = (o) => {
  if (o.state === 'failed' && o.outcome === 'not-sent') return 'not removed, the delete was never sent'
  return o.error === WRITE_UNKNOWN || o.outcome === 'unknown' ? 'result unknown' : OBJECT_WORDS[o.state]
}

const REMOVE_FAILED_WORDS = {
  unknown: 'Some items may or may not have been removed',
  refused: 'Infoblox refused to remove some items',
  'not-sent': 'Some items were kept, and their delete was never sent',
}

// One kind of result gets its own words. A mix, or an older run that did not
// record the kind, keeps the general sentence; the run's message gives counts.
function statusWord(run) {
  if (run.status === 'remove-failed') {
    const kinds = new Set(run.objects.filter((o) => o.state === 'failed').map((o) => o.outcome))
    if (kinds.size === 1) {
      const [kind] = kinds
      if (REMOVE_FAILED_WORDS[kind]) return REMOVE_FAILED_WORDS[kind]
    }
  }
  return STATUS_WORDS[run.status] || run.status
}

function when(iso) {
  const t = Date.parse(iso)
  if (!t) return ''
  return formatWhen(t)
}

// A demo server's own state, read from its run on the Demo server side.
const DEMO_WORDS = {
  building: 'building, about 15 minutes in all',
  ready: 'ready',
  failed: 'did not finish',
  removing: 'removing',
  'remove-failed': 'could not be fully removed',
  removed: 'removed',
}

// The join token is reused from the Demo server settings. An expired one
// cannot be spotted ahead of time; the server just never joins the Portal.
const joinFailed = (d) => d?.status === 'failed' && /join|portal/i.test(d.error || '')

export function DemoServerLine({ o, info }) {
  if (!info) return <li>{o.label}{objectWord(o) ? `: ${objectWord(o)}` : ''}{o.error ? ` (${o.error})` : ''}</li>
  return (
    <li data-demo-server={o.id}>
      {info.ip ? `demo server ${info.ip}` : o.label}: {objectWord(o) && o.state !== 'created' ? objectWord(o) : (DEMO_WORDS[info.status] || info.status)}
      {info.status === 'failed' && info.error ? ` (${info.error})` : ''}
      {o.error ? ` (${o.error})` : ''}
      {joinFailed(info) && (
        <span className="block" style={{ color: COLORS.warn }}>
          If the join token has expired, paste a new one on <a className="underline" href="#demo">Demos &gt; Demo server</a>, then Remove this and build it again.
        </span>
      )}
    </li>
  )
}

// Why Remove is off, or ''. Only the account a change was made on has its items.
function removeOff(run, tenant, olderDemo, demoLeft) {
  if (!tenant) return 'Cannot tell which account this is.'
  if (!run.tenant) {
    // A demo server with no recorded account stays removable, never stranded.
    if (olderDemo) return ''
    return demoLeft ? 'Account not recorded. Tear down its demo server on Demos > DNS server.' : 'Account not recorded. Remove it in the Infoblox Portal.'
  }
  return run.tenant === tenant ? '' : 'Made on another account'
}

// A demo's whole-job Remove is Demos' own, and the server refuses it when Demos
// is off (go/internal/server/groups.go). '' when it is on, undefined for any other job.
const DEMO_JOBS = new Set(['demo', 'demo-data'])
function useDemoOff(isDemo) {
  const { demos } = useGroups()
  return !isDemo ? undefined : demos ? '' : 'Turn on Demos in Parts and settings to undo this.'
}

// The removal of one job or demo server: a dry check first, which fills plan,
// then the real one.
function useRemoval(body, onChanged, demoOff) {
  const [plan, setPlan] = useState(null)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  useHold(sending)
  const [error, setError] = useState(null)
  const asked = useRef(0) // a check's late answer is dropped once its part is switched off
  useOnPartOff(demoOff === undefined ? 'automation' : 'demos', () => { if (!sending) { asked.current++; setBusy(false); setPlan(null) } })

  // ids is the preview's ticked list: the server deletes only those, so an
  // item the preview could not check or showed as gone is left alone.
  async function call(dry, ids) {
    const mine = ++asked.current
    setBusy(true)
    setSending(!dry)
    setError(null)
    const r = await authFetch('/api/desk/remove', { method: 'POST', body: JSON.stringify({ ...body, dry, ...(ids ? { ids } : {}) }) })
    if (dry && mine !== asked.current) return
    setBusy(false)
    setSending(false)
    const j = r.data || {}
    if (dry) {
      if (!r.ok) setError(j.error || failureText(r.status, 'check what would be removed'))
      else setPlan(j.would_remove || [])
      return
    }
    setPlan(null)
    if (!r.ok || !r.data || j.ok === false) setError(writeFailureText(r.status, r.data, 'remove these items'))
    onChanged()
  }

  return { plan, setPlan, busy, error, call }
}

// What a removal would delete, in the one preview look (WritePreview.jsx,
// mockup A 1): a line per item, its own red Delete counting them, and Cancel.
// An item that is already gone, or will be kept, is shown greyed and unticked.
// target, when the page has it, is the connection and account it would happen on.
function RemovePlan({ plan, created, busy, off, onYes, onCancel, target }) {
  const refGate = useRefGate()
  const box = useRef(null)
  // It opens on Cancel, so a second Enter cannot delete, and Cancel gives the
  // keyboard back to the button that opened it.
  useEffect(() => { [...box.current.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')?.focus() }, [])
  const cancel = () => {
    const from = box.current.parentElement
    onCancel()
    setTimeout(() => from?.querySelector('[data-open-removal]')?.focus(), 0)
  }
  if (plan.length === 0) {
    return (
      <div ref={box} data-remove-plan="" className="rounded-control border border-border bg-field px-3 py-2 flex flex-col gap-2">
        <p className="text-note">Nothing from this change is left to remove.</p>
        <div className="flex gap-2">
          <Button onClick={cancel} label="Cancel" />
        </div>
      </div>
    )
  }
  const lines = plan.map((o) => ({
    key: o.id,
    title: `Delete ${o.label}`,
    sub: (o.parts ?? []).join('; ') || undefined,
    ...(o.blocked ? { off: `Will be kept: ${o.blocked}` }
      : o.exists ? { fixed: true }
      : { off: o.gone ? 'Already gone.' : 'Could not check it, so it is left as it is.' }),
  }))
  const n = tickedCount(lines)
  return (
    <div ref={box} data-remove-plan="">
      {target && <RealAccount tenant={target} />}
      <WritePreview lines={lines} back={{ label: 'Cancel', onClick: cancel }}
        checked={`Made by Bloxsmith${created ? ` on ${when(created)}` : ''}. Safe to delete.`}
        tech={plan.filter((o) => o.exists && !o.blocked).map((o) => `Delete ${o.label} (${o.id})`)}
        apply={n > 0 && (
          <>
          {off && <p className="basis-full text-note text-warn" data-remove-off="">{String(off).replace(/\.$/, '')}, so nothing can be removed.</p>}
          {refGate.box}
          <Button variant="destructive" disabled={busy || off || refGate.blocked} onClick={() => onYes(plan.filter((o) => o.exists && !o.blocked).map((o) => o.id))}
            label={busy ? 'Removing…' : changesLabel(n)} />
          </>
        )} />
    </div>
  )
}

// Delete for one demo server, shown as one item of a list.
export function DemoDelete({ id, what, created, ro, onChanged }) {
  const demoOff = useDemoOff(true)
  const { plan, setPlan, busy, error, call } = useRemoval({ demo_change: id }, onChanged, demoOff)
  if (demoOff) return <p className="text-note text-muted">{demoOff}</p>
  return (
    <div className="flex flex-col items-start gap-1">
      {!plan && (
        <button type="button" data-open-removal="" disabled={busy} onClick={() => call(true)} aria-label={`Delete ${what}`}
          className="text-copy underline underline-offset-2" style={{ color: COLORS.link }}>
          {busy ? 'Checking…' : 'Delete'}
        </button>
      )}
      {/* One demo server is one item, and the server checks it again before it goes. */}
      {plan && <RemovePlan plan={plan} created={created} busy={busy} off={ro} onYes={() => call(false)} onCancel={() => setPlan(null)} />}
      {error && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>{error}</p>}
    </div>
  )
}

// One Automate job, with its own Remove: first a list of what is still there,
// then a second click to delete it. itemAction adds a button to each item, and
// page says where the job was run.
export default function RunRow({ run, onChanged, ro, tenant, demo = {}, removeBody, itemAction, page, target }) {
  const demoOff = useDemoOff(!!removeBody || DEMO_JOBS.has(run.job))
  const { plan, setPlan, busy, error, call } = useRemoval(removeBody || { run: run.id }, onChanged, demoOff)
  const left = run.objects.filter((o) => o.state === 'created' || o.state === 'failed')
  const canRemove = left.length > 0 && run.status !== 'building' && run.status !== 'removing'
  const demoLeft = left.some((o) => o.kind === 'demo_server' && demo[o.id] && demo[o.id].status !== 'removed')
  const off = canRemove ? removeOff(run, tenant, !!removeBody, demoLeft) || demoOff || '' : ''
  const offId = useId()

  return (
    <li data-run={run.id} data-made-run={itemAction ? run.id : undefined} className="flex flex-col gap-1 px-3 py-2 border-b border-border last:border-b-0">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-copy font-medium text-txt">{run.title}</p>
          <p className="text-note text-muted">
            {statusWord(run)}{run.created ? `, ${when(run.created)}` : ''}{page ? `, ${page}` : ''}
          </p>
        </div>
        {canRemove && !plan && (
          <Button data-open-removal="" disabled={busy || !!off} onClick={() => call(true)} aria-describedby={off ? offId : undefined}
            label={busy ? 'Checking…' : 'Remove'} />
        )}
      </div>
      {off && <p id={offId} className="text-note text-muted">{off}</p>}
      {run.error && <p className="text-note" style={{ color: COLORS.warn }}>{run.error}</p>}
      {run.note && <p className="text-note text-muted">{run.note}</p>}
      {run.objects.some((o) => itemAction || OBJECT_WORDS[o.state] || o.kind === 'demo_server') && (
        <ul className={`text-note text-muted${itemAction ? ' flex flex-col gap-1' : ''}`}>
          {run.objects.map((o) => o.kind === 'demo_server'
            ? <DemoServerLine key={o.id} o={o} info={demo[o.id]} />
            : (
              <li key={o.kind + o.id} className={itemAction ? 'flex flex-wrap items-start gap-x-3 gap-y-1' : undefined}>
                <span className={itemAction ? 'flex-1 min-w-[12rem] break-words' : undefined}>
                  {itemAction ? `${KIND_WORDS[o.kind] || o.kind}: ` : ''}{o.label}{objectWord(o) ? `: ${objectWord(o)}` : ''}{o.error ? ` (${o.error})` : ''}
                </span>
                {itemAction?.(o)}
              </li>
            ))}
        </ul>
      )}
      {plan && <RemovePlan plan={plan} created={run.created} busy={busy} off={ro || off} onYes={(ids) => call(false, ids)} onCancel={() => setPlan(null)} target={target} />}
      {error && <p role="alert" className="text-note" style={{ color: error === WRITE_UNKNOWN ? COLORS.warn : COLORS.crit }}>{error}</p>}
    </li>
  )
}

// A whole job as one line of the Made in Bloxsmith table: its name, what it is
// and when, and Undo (first a list of what is still there, then a second click). `more` is the button that shows its items.
export function JobRow({ run, onChanged, ro, tenant, demo = {}, kind, time, more }) {
  const demoOff = useDemoOff(DEMO_JOBS.has(run.job))
  const { plan, setPlan, busy, error, call } = useRemoval({ run: run.id }, onChanged, demoOff)
  const left = run.objects.filter((o) => o.state === 'created' || o.state === 'failed')
  const going = run.status === 'building' || run.status === 'removing'
  const canRemove = left.length > 0 && !going
  const demoLeft = left.some((o) => o.kind === 'demo_server' && demo[o.id] && demo[o.id].status !== 'removed')
  const off = canRemove ? removeOff(run, tenant, false, demoLeft) || demoOff || '' : ''
  return (
    <tr data-run={run.id} data-job-line="">
      <th scope="row">
        {run.title}{more}
        {run.status !== 'built' && <small className={going ? undefined : 'calm-warn'}>{statusWord(run)}</small>}
        {run.error && <small className="calm-warn">{run.error}</small>}
        {run.note && <small>{run.note}</small>}
      </th>
      {!plan && <td key="kind">{kind}</td>}
      {!plan && <td key="when">{time}</td>}
      <td key="do" className={plan ? 'calm-open' : 'calm-act'} colSpan={plan ? 3 : 1}>
        {canRemove && !plan && !off && (
          <button type="button" data-open-removal="" disabled={busy} onClick={() => call(true)} aria-label={`Undo ${run.title}`}>{busy ? 'Checking…' : 'Undo'}</button>
        )}
        {!canRemove && <span className="calm-why">{run.status === 'building' ? 'Undo comes when it ends' : run.status === 'removing' ? '' : 'Nothing to undo'}</span>}
        {off && <span className="calm-why">{off}</span>}
        {plan && <RemovePlan plan={plan} created={run.created} busy={busy} off={ro || off} onYes={(ids) => call(false, ids)} onCancel={() => setPlan(null)} />}
        {error && <p role="alert" className="calm-why" style={{ color: error === WRITE_UNKNOWN ? COLORS.warn : COLORS.crit }}>{error}</p>}
      </td>
    </tr>
  )
}

// A demo server made on the Demo server page, shown as a change of its own.
const olderDemoRun = (d) => ({
  id: d.change, tenant: d.tenant, title: d.ip ? `Demo server ${d.ip}` : 'DNS server', created: d.created, status: d.status, error: d.error,
  objects: [{ id: d.change, kind: 'demo_server', label: 'demo server', state: d.status === 'removed' ? 'removed' : 'created' }],
})

// The demo servers made on the Demo server page that are still there.
export function OlderDemos({ api, ro, target }) {
  const older = api.data?.older_demos ?? []
  if (older.length === 0) return null
  return (
    <div data-older-demos="" className="mt-3">
      <h3 className="text-copy font-medium px-3">Demo servers made on Demos &gt; Demo server</h3>
      <p className="text-note text-muted px-3">Still running. Each is removed only when you press Remove.</p>
      <ul>
        {older.map((d) => (
          <RunRow key={d.change} run={olderDemoRun(d)} ro={ro} tenant={api.data?.tenant} demo={{ [d.change]: d }}
            target={target} removeBody={{ demo_change: d.change }} onChanged={api.refetch} />
        ))}
      </ul>
    </div>
  )
}
