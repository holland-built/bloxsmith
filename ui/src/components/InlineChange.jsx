import { useEffect } from 'react'
import { useApi } from '../lib/api.js'
import { changeStop } from '../lib/realAccount.js'
import { useRefGate } from '../lib/refGate.js'
import { writeAfter, writeBefore } from '../lib/via.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import './InlineChange.css'

// Reset invalidates even a preview still in flight. Each edit has its own
// generation, including when the user types and then deletes a character.
export default function InlineChange({ target, url, input, title, verb, result, onClose, children, check, preview }) {
  const flow = useWriteFlow(url)
  const gate = useRefGate()
  const body = JSON.stringify(input)
  const way = useApi('/api/mcp/write-status')
  const done = flow.status === 'applied'
  const reply = flow.status === 'previewed' && !flow.stale ? flow.previewReply : null
  const stop = changeStop(target, flow.account)
  useEffect(() => {
    if (!input || target.blocked) return
    const timer = setTimeout(() => flow.runPreview(input, verb), 300)
    return () => clearTimeout(timer)
    // The flow object changes on each response. Only a different request needs a new preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, target.blocked, target.id])
  const ready = !stop && !gate.blocked && reply?.account && check(reply)
  return <section className="inline-change">
    <h3>{title}</h3>
    {children && <fieldset disabled={flow.applying || done} onChangeCapture={flow.reset}>{children}</fieldset>}
    <div role="status">
      {done ? flow.message : stop || flow.error || (flow.applying ? 'Sending…' : reply ? preview ? preview(reply) : children
        ? (!reply.account ? 'Could not verify the account.' : reply.duplicate_check === 'unavailable' ? 'Could not check for duplicates.' : '✓ No duplicate record found.')
        : null : input && 'Checking…')}
    </div>
    {!done && gate.box}
    <div className="inline-buttons">
      {!done && <button type="button" disabled={!ready} onClick={() => { if (ready) flow.runApply(input, result) }}>{verb}</button>}
      <button type="button" disabled={flow.applying} onClick={onClose}>{done ? 'Close' : 'Cancel'}</button>
      <span>{done ? writeAfter(flow.via) : writeBefore(way.data)}</span>
    </div>
  </section>
}
