import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { COLORS, FOCUS_RING, GREYED } from './ui.jsx'
import { useRefGate } from '../lib/refGate.js'
import { useHold } from '../lib/useHold.js'
import { failureText } from '../lib/api.js'
import { dialogKeyDown } from '../lib/focusTrap.js'
import { restoreFailureHeading, restoreItem, restoreOmissions, restoreSummary } from '../lib/madeRestore.js'

function StatusIcon({ tone }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" style={{ color: COLORS[tone] }}>
    {tone === 'warn' ? <><path d="M10 2.5 18 16.5H2z" /><path d="M10 8v4M10 14.3v.2" /></> : <><circle cx="10" cy="10" r="8" />{tone === 'ok' ? <path d="m6.5 10.2 2.4 2.4 4.6-5" /> : <path d="m7.2 7.2 5.6 5.6M12.8 7.2l-5.6 5.6" />}</>}
  </svg>
}

// `switched`: the page moved to another account while this ran or after it
// ended. Its result stays, and nothing more can be started from it.
export default function RestoreCheck({ item, ro, switched = false, onClose, onShow }) {
  const titleId = useId()
  const panel = useRef(null)
  const cancel = useRef(null)
  const showResult = useRef(null)
  const pending = useRef(false)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const gate = useRefGate()
  const identity = { run: item.deletion.run, kind: item.kind, id: item.deletion.object.id }

  // With the result itself: any later, and an Escape in between gives the focus back
  // to the list only for this to take it away again.
  useLayoutEffect(() => {
    if (result) (result.ok ? showResult.current : cancel.current)?.focus()
  }, [result])

  useEffect(() => {
    let live = true
    cancel.current?.focus()
    panel.current?.scrollIntoView({ block: 'nearest' })
    restoreItem(identity, true).then((r) => {
      if (!live) return
      setBusy(false)
      if (!r.ok || r.data?.ok !== true || !r.data?.confirm) setError(r.data?.error || failureText(r.status, 'check this restore'))
      else setPreview(r.data)
    })
    return () => { live = false }
  // The parent keys this card by tenant/run/object; a new selection starts fresh.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  function checkAgain() {
    setPreview(null)
    setError(null)
    setResult(null)
    setBusy(true)
    setAttempt((n) => n + 1)
  }

  function close() {
    if (!pending.current) onClose()
  }

  async function apply() {
    if (pending.current || busy || ro || switched || gate.blocked || !preview?.confirm || result) return
    pending.current = true
    setBusy(true)
    const r = await restoreItem(identity, false, preview.confirm)
    setBusy(false)
    pending.current = false
    // Only another ID than the deleted one proves that the item came back.
    const newId = typeof r.data?.new_id === 'string' ? r.data.new_id.trim() : ''
    if (r.ok && r.data?.ok === true && newId && newId !== identity.id) setResult({ ok: true, id: newId })
    else {
      const reason = r.data?.error || 'Bloxsmith could not read the restore result. Check Infoblox before trying again.'
      setResult({ ok: false, reason, serverReason: !!(r.status && r.data?.error), heading: restoreFailureHeading(r.status, reason) })
    }
  }

  // Named by the preview that gave the confirm code, once it answers.
  const name = preview?.label || item.name
  const summary = restoreSummary(item.kind, preview?.would_create)
  const omissions = restoreOmissions(preview?.not_restored)
  const applying = busy && !!preview
  useHold(applying)
  const sure = result?.heading === 'Nothing was restored.'
  const disabled = switched || busy || ro || gate.blocked
  return (
    <div ref={panel} role="dialog" aria-labelledby={titleId} tabIndex={-1} data-restore-card=""
      onKeyDown={(e) => dialogKeyDown(e, panel.current, close)}
      className={`mt-4 max-w-xl min-w-0 rounded-surface border border-card-border bg-card shadow-[var(--shadow-overlay)] p-4 flex flex-col gap-3 text-copy break-words [overflow-wrap:anywhere] ${FOCUS_RING}`}>
      <h2 id={titleId} className={result ? 'sr-only' : 'font-semibold text-copy'}>Bring back {name}?</h2>
      {switched && <p>The Infoblox account was switched. {result ? 'This is how the restore ended in the account it was made in.' : 'The restore in the account before is still on its way.'}</p>}
      {busy && !preview && <p role="status">Checking what can come back…</p>}
      {error && <div role="alert" className="flex items-start gap-2"><StatusIcon tone="crit" /><p><b>Cannot bring this back:</b> {error}</p></div>}
      {preview && !result && <>
        <dl className="flex flex-col gap-2">
          <div><dt className="inline font-semibold">What comes back: </dt><dd className="inline">{summary.what}</dd></div>
          {omissions.length > 0 && <div>
            <dt className="flex items-start gap-2 font-semibold"><StatusIcon tone="warn" /><span id={`${titleId}-omissions`}>Not brought back:</span></dt>
            <dd className="ml-7"><ul aria-labelledby={`${titleId}-omissions`} className="list-disc pl-5">{omissions.map((note, i) => <li key={i}>{note}</li>)}</ul></dd>
          </div>}
          <div><dt className="inline font-semibold">Where: </dt><dd className="inline">{summary.where}</dd></div>
        </dl>
        <div className="flex items-start gap-2"><StatusIcon tone="warn" /><p><b>Heads up.</b> It gets a new ID. Anything that pointed at the old one will not point at this one.</p></div>
        {!ro && <div className="[&_.text-note]:text-copy">{gate.box}</div>}
        {ro && <p className="text-muted">{ro}, so Restore is off. You can still see what would come back.</p>}
      </>}
      {result && <div role={result.ok ? 'status' : 'alert'} className="flex items-start gap-2">
        <StatusIcon tone={result.ok ? 'ok' : sure ? 'crit' : 'warn'} />
        {result.ok ? <div><p><b>Done.</b> Brought back {name} with a new ID.</p>
          <p className="mt-2"><span className="text-muted">New ID:</span> <span data-new-id="">{result.id}</span></p>
          <p className="mt-2 text-muted">Anything that pointed at the old item still points at the deleted ID. Change those links by hand.</p></div> : <div><p className="font-semibold">{result.heading}</p><p className="mt-2 text-muted">{result.serverReason ? 'Infoblox said: ' : ''}{result.reason}</p>{!sure && <p className="mt-2">Check Infoblox before trying again.</p>}</div>}
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        {preview && !result && <button type="button" disabled={disabled} onClick={apply}
          className={`rounded-control px-3 py-2 font-medium disabled:cursor-not-allowed ${FOCUS_RING}`}
          style={disabled ? GREYED : { background: 'var(--color-action-solid)', color: 'var(--color-on-action)' }}>{busy ? 'Restoring…' : 'Restore it'}</button>}
        {result?.ok && !switched && <button ref={showResult} type="button" onClick={() => onShow(result.id)} className={`underline underline-offset-2 py-2 ${FOCUS_RING}`} style={{ color: COLORS.link }}>Show it in the list</button>}
        {result && !result.ok && sure && !switched && <button type="button" onClick={checkAgain} className={`rounded-control px-3 py-2 font-medium ${FOCUS_RING}`} style={{ background: 'var(--color-action-solid)', color: 'var(--color-on-action)' }}>Try again</button>}
        {(!result?.ok || switched) && <button ref={cancel} type="button" disabled={applying} onClick={close} className={`rounded-control px-3 py-2 disabled:cursor-not-allowed disabled:text-muted ${FOCUS_RING}`}>{result || error ? 'Close' : 'Cancel'}</button>}
      </div>
    </div>
  )
}
