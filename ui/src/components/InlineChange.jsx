import { useDraftAccount } from '../lib/draftAccount.js'
import { useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { changeStop } from '../lib/realAccount.js'
import { useRefGate } from '../lib/refGate.js'
import { writeAfter, writeBefore } from '../lib/via.js'
import { plainJobError } from '../lib/wizardState.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import JobStop from './JobStop.jsx'
import './InlineChange.css'

// Reset invalidates even a preview still in flight. Each edit has its own
// generation, including when the user types and then deletes a character.
//
// Only for Add a record (AddRecord.jsx): `onReply` hands over each check's
// answer, `onRestart` opens an empty form, `checkOnly` still checks on a look
// only account, where the button stays off, and `after` is drawn under a check
// or a finished change.
export default function InlineChange({ job, onApplying, target, url, input, title, verb, result, onClose, children, check, preview, className = '', onReply, onRestart, checkOnly, after }) {
  const flow = useWriteFlow(url, job, useDraftAccount() || target.id?.split('/')[0])
  const [edit, setEdit] = useState(0)
  useEffect(() => {
    onApplying(flow.applying)
    return () => onApplying(false)
  }, [flow.applying, onApplying])
  const status = useRef(null)
  const next = useRef(0) // the check waiting to start
  const gate = useRefGate()
  const body = JSON.stringify(input)
  const way = useApi('/api/mcp/write-status')
  const done = flow.status === 'applied'
  // Only the check of exactly what Create would send counts, however the answers changed.
  const reply = flow.covers(input) ? flow.previewReply : null
  const stop = changeStop(target, flow.account)
  const moved = stop && !target.blocked
  // The server words a refusal for the forms with a Preview button; here it is Try again.
  const again = (words) => words?.replace('Press Preview again', 'Try again')
  const error = again(plainJobError(flow.error))
  const off = target.blocked && !(checkOnly && target.readOnly && !target.partOff)
  // A failed refresh drops the old preview, so recovery waits for a fresh check.
  // So does a permission that changed: Create follows a check made with it.
  useEffect(() => {
    if (!flow.applying && !done) flow.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.blocked])
  useEffect(() => { if (reply) onReply?.(reply) }, [reply, onReply])
  // The button that was pressed is gone, so the keyboard goes to how it ended.
  useEffect(() => { if (done) status.current?.focus() }, [done])
  useEffect(() => {
    if (!input || off || flow.doubt || flow.applying || done) return
    next.current = setTimeout(() => flow.runPreview(input, verb), 300)
    return () => clearTimeout(next.current)
    // Depend on raw edits too. Whitespace can leave the normalized body unchanged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit, body, off, target.blocked, target.id, flow.doubt])
  const unchecked = reply?.duplicate_check === 'unavailable'
  const ready = !unchecked && !flow.doubt && !stop && !gate.blocked && reply?.account && check(reply)
  const checked = !reply ? null : preview ? preview(reply) : children
    ? (!reply.account ? 'Could not verify the account.' : unchecked ? 'Could not check for duplicates.' : '✓ No duplicate record found.') : null
  // An earlier change may have been made: nothing is sent until that is looked at.
  const stuck = flow.stuck && onRestart && !flow.applying && !done
  return <section className={`inline-change ${className}`}>
    <h3>{title}</h3>
    {children && <fieldset disabled={flow.applying || done} onChangeCapture={() => { flow.reset(); setEdit(n => n + 1) }}>{children}</fieldset>}
    <div role="status" ref={status} tabIndex={-1}>
      {done ? flow.message : flow.applying ? 'Sending…' : stuck ? null : flow.doubt || (stop ? <>{error && <>{error} </>}{again(stop)}{checkOnly && target.readOnly && reply ? <> {checked}</> : null}</>
        : error || (reply ? checked : input && 'Checking…'))}
    </div>
    {stuck && <JobStop flow={flow} onRestart={onRestart} />}
    {!done && !stuck && gate.box}
    <div className="inline-buttons">
      {(unchecked || (error && !flow.doubt && !flow.applying)) && (!stop || moved) && <button type="button" onClick={() => { status.current?.focus(); flow.reset(); setEdit(n => n + 1) }}>Try again</button>}
      {!done && !stuck && <button type="button" className="inline-go" disabled={!ready} onClick={() => { if (!ready) return; clearTimeout(next.current); flow.runApply(input, result) }}>{verb}</button>}
      {done && onRestart && <button type="button" onClick={onRestart}>Add another</button>}
      {onClose && <button type="button" disabled={flow.applying} onClick={onClose}>{done ? 'Close' : 'Cancel'}</button>}
      <span>{done ? writeAfter(flow.via) : writeBefore(way.data)}</span>
    </div>
    {after?.({ reply, done })}
  </section>
}
