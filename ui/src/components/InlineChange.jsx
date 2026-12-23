import { useDraftAccount } from '../lib/draftAccount.js'
import { useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { changeStop } from '../lib/realAccount.js'
import { useRefGate } from '../lib/refGate.js'
import { writeAfter, writeBefore } from '../lib/via.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import './InlineChange.css'

// Reset invalidates even a preview still in flight. Each edit has its own
// generation, including when the user types and then deletes a character.
export default function InlineChange({ job, onApplying, target, url, input, title, verb, result, onClose, children, check, preview }) {
  const flow = useWriteFlow(url, job, useDraftAccount() || target.id?.split('/')[0])
  const [edit, setEdit] = useState(0)
  useEffect(() => {
    onApplying(flow.applying)
    return () => onApplying(false)
  }, [flow.applying, onApplying])
  const status = useRef(null)
  const gate = useRefGate()
  const body = JSON.stringify(input)
  const way = useApi('/api/mcp/write-status')
  const done = flow.status === 'applied'
  const reply = flow.status === 'previewed' && !flow.stale ? flow.previewReply : null
  const stop = changeStop(target, flow.account)
  // A failed refresh drops the old preview, so recovery waits for a fresh check.
  useEffect(() => {
    if (target.blocked && !flow.applying && !done) flow.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.blocked])
  useEffect(() => {
    if (!input || target.blocked || flow.doubt || flow.applying || done) return
    const timer = setTimeout(() => flow.runPreview(input, verb), 300)
    return () => clearTimeout(timer)
    // Depend on raw edits too. Whitespace can leave the normalized body unchanged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit, body, target.blocked, target.id, flow.doubt])
  const unchecked = reply?.duplicate_check === 'unavailable'
  const ready = !unchecked && !flow.doubt && !stop && !gate.blocked && reply?.account && check(reply)
  return <section className="inline-change">
    <h3>{title}</h3>
    {children && <fieldset disabled={flow.applying || done} onChangeCapture={() => { flow.reset(); setEdit(n => n + 1) }}>{children}</fieldset>}
    <div role="status" ref={status} tabIndex={-1}>
      {done ? flow.message : flow.doubt || stop || flow.error || (flow.applying ? 'Sending…' : reply ? preview ? preview(reply) : children
        ? (!reply.account ? 'Could not verify the account.' : unchecked ? 'Could not check for duplicates.' : '✓ No duplicate record found.')
        : null : input && 'Checking…')}
    </div>
    {!done && gate.box}
    <div className="inline-buttons">
      {unchecked && !stop && <button type="button" onClick={() => { status.current?.focus(); flow.reset(); setEdit(n => n + 1) }}>Try again</button>}
      {!done && <button type="button" disabled={!ready} onClick={() => { if (ready) flow.runApply(input, result) }}>{verb}</button>}
      <button type="button" disabled={flow.applying} onClick={onClose}>{done ? 'Close' : 'Cancel'}</button>
      <span>{done ? writeAfter(flow.via) : writeBefore(way.data)}</span>
    </div>
  </section>
}
