import { useCallback, useRef, useState } from 'react'
import { authFetch } from './authFetch.js'

// The words for a failed run are fetched when one fails. If they cannot be, the
// safe thing to say is that nobody knows.
const UNREAD = 'No clear answer came back. Check Undo a job before trying again.'

// Preview and Build for one job. Preview posts dry:true and records nothing;
// Build posts the same input with dry:false. Changing any answer clears the
// preview, so a Build always matches what was last shown. The Build carries the
// account its preview was made for, and the server refuses it on any other.
export function useDeskFlow(job, onBuilt) {
  const [status, setStatus] = useState('idle')
  const [live, setLive] = useState(false) // the request under way is the change itself
  const [preview, setPreview] = useState(null)
  const [message, setMessage] = useState(null)
  const [via, setVia] = useState(null)
  const [error, setError] = useState(null)
  // The whole answer to the change, and for one that failed what its record says
  // is still there. `unclear`: no answer came back, so it may have happened.
  const [reply, setReply] = useState(null)
  const [left, setLeft] = useState(null)
  // Bumped whenever an answer changes. A reply to an older request is dropped,
  // so a slow Preview cannot show results for answers that are no longer there.
  const gen = useRef(0)

  const reset = useCallback(() => {
    gen.current++
    setStatus('idle')
    setPreview(null)
    setMessage(null)
  }, [])

  async function post(input, dry, account) {
    const mine = ++gen.current
    setStatus('busy')
    setLive(!dry)
    setError(null)
    setMessage(null)
    setReply(null)
    setLeft(null)
    const r = await authFetch('/api/desk/run', { method: 'POST', body: JSON.stringify({ job, input, dry, account }) })
    const j = r.data || {}
    if (mine !== gen.current && dry) return null
    if (!r.ok || j.ok === false || (j.error && !j.run) || (!dry && r.data == null)) {
      const why = await import('./deskFailure.js').then((m) => m.deskFailure(r, j, dry), () => ({ error: UNREAD, left: dry ? null : { unclear: true } }))
      setLeft(why.left)
      setError(why.error)
      setStatus('idle')
      setPreview(null)
      if (j.run) onBuilt?.()
      return null
    }
    return j
  }

  return {
    status, applying: live && status === 'busy', preview, account: preview?.account, message, error, reset, via, reply, left,
    async runPreview(input) {
      const j = await post(input, true)
      if (!j) return
      setPreview(j)
      setStatus('previewed')
    },
    async runBuild(input, doneMsg) {
      const j = await post(input, false, preview?.account)
      if (!j) return
      setPreview(null)
      setVia(j._via ?? null)
      setReply(j)
      setStatus('applied')
      setMessage(doneMsg(j))
      onBuilt?.()
    },
  }
}
