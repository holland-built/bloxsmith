import Button from './ax/Button.jsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { COLORS, FOCUS_RING } from './ui.jsx'
import { authFetch, vpost } from '../lib/authFetch.js'
import { useRefGate } from '../lib/refGate.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { changeStop } from '../lib/realAccount.js'
import { labDoing, labGoing, labRemoval } from '../lib/labResult.js'

import RealAccount from './RealAccount.jsx'

async function call(url, body) {
  const res = await (body ? vpost(url, body) : authFetch(url))
  const j = { ...(res.data || {}) }
  if (j.error === 'network error') {
    j.error = body ? 'Bloxsmith did not get an answer. Reload this page to see how far it got before trying again.' : 'Bloxsmith could not reach its server.'
  } else if (!res.ok && !j.error) j.error = 'The server refused that.'
  return j
}

function Problem({ text }) {
  return text ? <p role="alert" className="text-copy my-3 break-words" style={{ color: COLORS.crit }}>{text}</p> : null
}

function List({ mark, title, items }) {
  return items.length > 0 && (
    <div data-lab-result={mark} className="mb-3">
      <p className="font-semibold mb-1">{title}: {items.length}</p>
      <ul className="list-disc pl-5 break-words">{items.map((x) => <li key={x}>{x}</li>)}</ul>
    </div>
  )
}

// What a tear down did, from the saved record, so a reload shows the same.
function Removed({ build, label }) {
  const r = labRemoval(build, label)
  return (
    <div className="text-copy" aria-live="polite">
      <List mark="deleted" title="Deleted, or already gone" items={r.deleted} />
      <List mark="kept" title="Kept on purpose" items={r.kept} />
      <List mark="left" title="Left in place" items={r.left} />
      <List mark="untouched" title="Not deleted yet" items={r.untouched} />
      {build.status === 'remove-failed' && <p className="mb-3">Press Tear down again to delete only what is still there.</p>}
    </div>
  )
}

export default function OldLabs() {
  const refGate = useRefGate()
  const [state, setState] = useState(null)
  const [build, setBuild] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [removal, setRemoval] = useState(null)
  const tenant = useReadOnly('automation')
  const turn = useRef(0) // only the newest read of the list counts
  const load = useCallback(async () => {
    const mine = ++turn.current
    const j = await call('/api/lab/state')
    if (mine !== turn.current) return
    // A failed refresh keeps the last list and says so.
    setState((old) => (old && !j.builds ? { ...old, error: j.error || 'The list of labs could not be read again.' } : j))
    setBuild((b) => (b && (j.builds || []).find((x) => x.id === b.id)) || b)
  }, [])
  useEffect(() => { load() }, [load])

  // A lab job runs on the server whether or not this page is open, so it is
  // followed until it ends.
  const going = labGoing(state?.builds)
  const goingId = going?.id
  useEffect(() => {
    if (!goingId || busy) return undefined
    const t = setInterval(load, 20000)
    return () => clearInterval(t)
  }, [goingId, busy, load])

  function open(b) {
    setBuild(b)
    setRemoval(null)
    setError('')
  }
  async function remove() {
    turn.current++
    setBusy('remove'); setError(''); setRemoval(null)
    const j = await call('/api/lab/teardown', { id: build.id })
    setBusy('')
    if (j.build) open(j.build)
    setError(j.error || '')
    load()
  }

  async function listRemoval() {
    setBusy('list'); setError('')
    const j = await call('/api/lab/teardown', { id: build.id, dry: true })
    setBusy('')
    if (j.plan) setRemoval({ ...j.plan, account: j.account })
    else setError(j.error || 'The list could not be made.')
  }

  const wait = state?.why || (going ? `${labDoing(going)}. Wait until it ends.` : changeStop(tenant))
  const removeStop = wait || (removal ? changeStop(tenant, removal.account) : '')

  const standing = state?.builds || []
  const cloud = build?.cloud || build?.input.cloud || 'aws'
  return <>
    <Problem text={state?.error || error} />
    {!standing.length && !state?.error && <p>{state ? 'No labs recorded.' : 'Checking labs…'}</p>}
    <ul>
      {standing.map((b) => (
        <li key={b.id} className="flex flex-wrap gap-2">
          <button type="button" className={`underline underline-offset-2 ${FOCUS_RING}`} style={{ color: COLORS.link }} disabled={!!busy} onClick={() => open(b)}>{b.input.customer}</button>
          <span className="text-muted">{b.cidr}, {b.status}</span>
        </li>
      ))}
    </ul>

    {build && <section>
      <h3>{build.input.customer} · {build.cidr}</h3>
      <Problem text={build.error} />
      {!removal && wait && <p role="status" className="text-warn">{wait}</p>}
      {busy === 'remove' && <p role="status">Removing…</p>}
      {['removed', 'remove-failed'].includes(build.status) && <Removed build={build} label={{ aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud' }[cloud] || cloud} />}
      {removal && (
        <div className="border border-card-border rounded-surface p-3 mb-3 text-copy">
          <p className="font-semibold mb-1">Tear down removes these:</p>
          <ul className="list-disc pl-5 mb-2 break-words">{removal.removes.map((x) => <li key={x}>{x}</li>)}</ul>
          {removal.left.length > 0 && (<>
            <p className="font-semibold mb-1" style={{ color: COLORS.warn }}>Not removed, because the build did not make everything there:</p>
            <ul className="list-disc pl-5 mb-2 break-words">{removal.left.map((x) => <li key={x}>{x}</li>)}</ul>
          </>)}
          <p className="text-muted mb-3">{removal.keeps}</p>
          <RealAccount tenant={tenant} />
          {refGate.box}
          {removeStop && <p role="status" data-lab-wait className="text-warn mb-3">{removeStop}</p>}
          <div className="flex items-center gap-3">
            <Button variant="destructive" disabled={!!busy || !!removeStop || refGate.blocked} onClick={remove} label="Delete these" />
            <Button label="Cancel" onClick={() => setRemoval(null)} />
          </div>
        </div>
      )}
      {build.status !== 'removed' && !removal && (
        <div className="flex gap-3 flex-wrap">
          <Button variant="destructive" disabled={!!busy || !!going} onClick={listRemoval} label={busy === 'list' ? 'Listing…' : 'Tear down'} />
        </div>
      )}
    </section>}
  </>
}
