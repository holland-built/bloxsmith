import { useCallback, useRef, useState } from 'react'
import { authFetch } from './authFetch.js'

// The words for a failed run are fetched when one fails. If they cannot be, the
// safe thing to say is that nobody knows.
const UNREAD = 'No clear answer came back. Check Undo a job before trying again.'

// Said beside the button until a later try gets through.
const DOUBT = 'The last try may have worked. Check before you make it again.'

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
  const [doubt, setDoubt] = useState(null)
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
    // Infoblox made it, even when Bloxsmith could not save its record (a 500 with
    // no run): it ends as made, so the same change is never offered again.
    if (!dry && j.result?.ok === true) return j
    if (!r.ok || j.ok === false || (j.error && !j.run) || (!dry && r.data == null)) {
      const why = await import('./deskFailure.js').then((m) => m.deskFailure(r, j, dry), () => ({ error: UNREAD, left: dry ? null : { unclear: true } }))
      setLeft(why.left)
      if (why.left?.unclear) setDoubt(DOUBT)
      setError(why.error)
      setStatus('idle')
      setPreview(null)
      if (j.run) onBuilt?.()
      return null
    }
    return j
  }

  return {
    status, applying: live && status === 'busy', preview, account: preview?.account, message, error, reset, via, reply, left, doubt,
    async runPreview(input) {
      const j = await post(input, true)
      if (!j) return
      setPreview(j)
      setStatus('previewed')
    },
    async runBuild(input, doneMsg) {
      const answer = await post(input, false, preview?.account)
      if (!answer) return
      // With what its preview promised, so the result can name any difference.
      const j = { ...answer, previewed: preview }
      setDoubt(null)
      setPreview(null)
      setVia(j._via ?? null)
      setReply(j)
      setStatus('applied')
      setMessage(j.ok === false && j.error ? j.error : doneMsg(j))
      onBuilt?.()
    },
  }
}
