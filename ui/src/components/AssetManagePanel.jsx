import { useOnPartOff } from '../lib/groups.js'
import { useEffect, useId, useRef, useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { useRefGate } from '../lib/refGate.js'
import { useChangeRef, useReadOnly } from '../lib/writeTarget.js'
import ChangeRefField from './ChangeRefField.jsx'
import ViaLine from './ViaLine.jsx'
import { licenceLine, namesOf, resultGroups } from '../lib/assetList.js'

// This write has no MCP tool. Like the other API fallbacks, say why beside it.
// "1 device", "2 devices".
const countDevices = (n) => `${n} ${n === 1 ? 'device' : 'devices'}`

const API_REASON = 'the MCP has no tool to manage or unmanage devices'

export default function AssetManagePanel({ action, rows, onClose, onChanged }) {
  const id = useId()
  const panel = useRef(null)
  const resultLine = useRef(null)
  const errorLine = useRef(null)
  const pending = useRef(false)
  const changedBefore = useRef([])
  const [preview, setPreview] = useState(null)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState('preview')
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  // The account this change was sent to, kept once another one is picked.
  const [movedFrom, setMovedFrom] = useState('')
  const moved = !!movedFrom
  const sentTo = useRef('')
  const gate = useRefGate()
  const reference = useChangeRef()
  const referenceBlocked = gate.blocked || (!!reference.ref.trim() && !reference.valid)
  const { readOnly, blocked, off, name: tenantName } = useReadOnly()
  const tooMany = rows.length > 100
  const label = action === 'manage' ? 'Manage' : 'Unmanage'
  const n = preview?.change_count ?? rows.filter(row => row.managed === (action === 'unmanage')).length

  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
    panel.current?.scrollIntoView({ block: 'nearest' })
    if (tooMany) { setBusy(''); return }
    const controller = new AbortController()
    authFetch('/api/csp/assets/preview', {
      method: 'POST', body: JSON.stringify({ action, cqids: rows.map(row => row.cqid) }), signal: controller.signal,
    }).then(response => {
      if (controller.signal.aborted) return
      setBusy('')
      if (!response.ok || !response.data?.ok) setError(response.data?.error || 'Could not preview this change.')
      else setPreview(response.data)
    })
    return () => controller.abort()
  }, [action, rows, tooMany])

  // After Apply or Undo the pressed button is gone, so focus moves to what
  // replaced it: the result line, or the error when there is one.
  useEffect(() => {
    if (error) errorLine.current?.focus({ preventScroll: true })
    else resultLine.current?.focus({ preventScroll: true })
  }, [result, error])

  // Another Infoblox account: a preview was about the last one's devices, so it
  // goes. A change already sent stays, with where it was made, so its result is
  // not lost; nothing more can be sent from it.
  const finished = useRef(null)
  useEffect(() => { finished.current = { sent: attempted, moved, close: onClose } })
  useEffect(() => {
    const changed = () => {
      if (finished.current.sent) setMovedFrom(sentTo.current || 'the account before')
      else finished.current.close()
    }
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [])

  useOnPartOff('automation', () => { if (!attempted) onClose() })

  async function send(undo = false) {
    if (moved || pending.current || busy || blocked || referenceBlocked || !preview?.plan_id || (attempted && !undo)) return
    pending.current = true
    sentTo.current = tenantName
    setAttempted(true)
    setBusy(undo ? 'undo' : 'apply')
    setError('')
    const response = await authFetch(`/api/csp/assets/${undo ? 'undo' : 'apply'}`, {
      method: 'POST', body: JSON.stringify({ plan_id: preview.plan_id }),
    })
    pending.current = false
    setBusy('')
    if (response.data?.outcome) {
      const { confirmed } = resultGroups(undo ? changedBefore.current : preview.assets, response.data)
      if (!undo) changedBefore.current = confirmed
      setResult({ ...response.data, undo })
      // After an account switch the page's list and ticks are the new account's.
      if (!finished.current.moved) onChanged(confirmed)
    } else {
      setError(response.data?.error || 'The result could not be read. Check the inventory before trying again.')
      // A lost response cannot prove nothing changed. Never offer to repeat it.
      setResult(previous => previous ? { ...previous, undo_available: false } : null)
    }
  }

  const writing = busy === 'apply' || busy === 'undo'
  const refBox = <ChangeRefField value={reference.ref} onChange={reference.change} optional={!reference.on}
    hint={`${reference.on ? 'Required for this account.' : 'Optional.'} Recorded in Audit with this device change.`} />
  // An undo sends only what the change before it confirmed.
  const covered = resultGroups(result?.undo ? changedBefore.current : preview?.assets, result)
  // Undo is a job of its own, so it lists only what it left out itself.
  const leftOut = [...((!result?.undo && preview?.left_out) || []), ...(result?.left_out || [])]
  return (
    <section ref={panel} tabIndex={-1} aria-labelledby={id} className="as-manage-panel" data-asset-manage-preview="">
      <h3 id={id}>{result?.undo ? 'Undo device change' : `${label} ${countDevices(n)}`}</h3>
      {tooMany && <p role="alert" className="text-warn">No more than 100 devices can be {action}d in one go. {rows.length} are selected.</p>}
      {busy === 'preview' && !tooMany && <p role="status">Checking the selected devices…</p>}
      {error && <p ref={errorLine} tabIndex={-1} role="alert" className="text-crit">{error}</p>}
      {preview && !attempted && <>
        <dl className="as-manage-facts">
          <dt>Will change</dt><dd className="as-names">{namesOf(preview.assets || []) || 'None'}</dd>
          <dt>License</dt><dd>{licenceLine(action, preview.change_count)}</dd>
          <dt>Left out</dt><dd>{preview.left_out?.length ? <ul>{preview.left_out.map(row => <li key={row.cqid} className="text-warn">{row.name || rows.find(selected => selected.cqid === row.cqid)?.name || row.cqid}: {row.reason}</li>)}</ul> : 'None'}</dd>
          <dt>Change reference</dt><dd className="as-manage-ref">{refBox}</dd>
        </dl>
      </>}
      {attempted && result?.undo_available && !moved && refBox}
      {moved && <p role="status" className="text-warn">This change was made in {movedFrom}. Bloxsmith is now on another account, so it cannot be undone from here.</p>}
      {off && <p className="text-note text-muted">{readOnly ? `${tenantName} is look only` : off}. Changes are off.</p>}
      {writing && <p role="status" className="mt-3">{busy === 'undo' ? 'Undoing the change' : 'Applying the change'} and checking the inventory. This can take up to 60 seconds.</p>}
      {result && !writing && <div ref={resultLine} tabIndex={-1} role="status" className="mt-3">
        <p>{result.outcome === 'verified' ? `${result.undo ? 'Undo verified' : 'Verified'}: ${countDevices(result.changed_count)} changed.`
          : result.outcome === 'unverified' ? `Not confirmed yet: ${countDevices(result.not_confirmed_count)}. ${result.changed_count} confirmed changed.`
          : result.message || result.error || 'The change was refused.'}</p>
        {result.outcome !== 'rejected' && <ol className="as-manage-checks" aria-label="Inventory checks">
          {[1, 2, 3].map(check => <li key={check} className={check <= result.checks ? 'text-ok' : 'text-muted'}>Check {check} {check <= result.checks ? '✓' : '…'}</li>)}
        </ol>}
        {(covered.confirmed.length > 0 || covered.unconfirmed.length > 0) && <dl className="as-manage-facts mt-3" data-change-covers="">
          {covered.confirmed.length > 0 && <><dt>Confirmed</dt><dd className="as-names">{namesOf(covered.confirmed)}</dd></>}
          {covered.unconfirmed.length > 0 && <><dt>Not confirmed</dt><dd className="as-names text-warn">{namesOf(covered.unconfirmed)}</dd></>}
        </dl>}
        {!covered.named && <p className="mt-2">Infoblox&apos;s answer does not say which ones.</p>}
        {result.undo_available && result.not_confirmed_count > 0 && <p className="mt-2">Undo covers only the confirmed ones.</p>}
        {leftOut.length > 0 && <dl className="as-manage-facts mt-3"><dt>Left out</dt><dd><ul>{leftOut.map(row => <li key={row.cqid} className="text-warn">{row.name || rows.find(selected => selected.cqid === row.cqid)?.name || row.cqid}: {row.reason}</li>)}</ul></dd></dl>}
      </div>}
      <div className="as-manage-actions">
        <button type="button" className="as-manage-button" disabled={writing} onClick={onClose}>{attempted ? 'Close' : 'Cancel'}</button>
        {preview && !attempted && <button type="button" className="as-manage-button as-manage-primary" disabled={!!busy || blocked || referenceBlocked || !n} onClick={() => send()}>{label} {countDevices(n)}</button>}
        {result?.undo_available && !moved && <button type="button" className="as-manage-button" disabled={!!busy || blocked || referenceBlocked} onClick={() => send(true)}>Undo</button>}
      </div>
      <ViaLine text={`${attempted ? 'Used' : 'Through'} the Infoblox API: ${API_REASON}`} />
    </section>
  )
}
