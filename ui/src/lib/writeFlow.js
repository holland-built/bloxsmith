import { useRef, useState } from 'react'
import { tokenFetch } from './authFetch.js'
import { failureText } from './api.js'
import { isUnclear, WRITE_UNKNOWN, writeFailureText } from './writeFailure.js'
import { DOUBT, useSentMark } from './sentMark.js'
import { useHold } from './useHold.js'
import { useOnPartOff } from './groups.js'

// Shared Preview -> Apply driver for both cards. Preview posts with dry:true so
// the server does the validating; apply re-posts the same body with dry:false
// and the account the preview was made for, which the server refuses on any other.
// Every field setter goes through markStale, and covers(body) says whether the
// preview was made for exactly this body, however its fields were changed.
// While a change is on its way nothing else starts here.
// `job` and `draftAccount`: the job whose drafts remember a change that was sent
// (sentMark.js). Pages with no such draft leave them out.
export function useWriteFlow(url, job = '', draftAccount = '') {
  const sent = useSentMark(job, draftAccount)
  const [doubt, setDoubt] = useState(null)
  const [status, setStatus] = useState('idle')
  // The request under way is the change itself, not a check of it.
  const [live, setLive] = useState(false)
  const [stale, setStale] = useState(false)
  const [preview, setPreview] = useState(null)
  // The whole preview answer, for notes the preview body does not carry.
  const [previewReply, setPreviewReply] = useState(null)
  const account = previewReply?.account
  const applying = live && status === 'busy'
  useHold(applying)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  // The whole reply to a change that did not finish, for what did land.
  const [failed, setFailed] = useState(null)
  // Which way the change went (the reply's `_via`), for the line after it.
  const [via, setVia] = useState(null)
  // An edit made while Preview is still loading must leave that preview stale,
  // or Apply would send fields the preview never checked.
  const editedWhileBusy = useRef(false)
  const generation = useRef(0)
  // Refs, because a second press comes before the page is drawn again.
  const checked = useRef(null)
  const sending = useRef(false)

  function reset() {
    if (sending.current) return
    generation.current++
    editedWhileBusy.current = false
    setStatus('idle')
    setStale(false)
    setPreview(null)
    setPreviewReply(null)
    setMessage(null)
    setError(null)
    setFailed(null)
    setVia(null)
  }

  useOnPartOff('automation', () => { if (status === 'previewed' || (status === 'busy' && !live)) reset() })

  function markStale() {
    if (status === 'previewed') setStale(true)
    if (status === 'busy') editedWhileBusy.current = true
  }

  // A change that failed: whether the answer was clear.
  function answered(clear) {
    if (clear) sent.end(false)
    else { sent.keep(); if (job) setDoubt(DOUBT) }
  }

  function post(body, dry) {
    const mine = ++generation.current
    editedWhileBusy.current = false
    setStatus('busy')
    setLive(!dry)
    setError(null)
    setFailed(null)
    setMessage(null)
    return tokenFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, dry }),
    })
      .then(async (r) => {
        const data = await r.json().catch(() => null)
        if (dry && mine !== generation.current) return null
        const j = data ?? {}
        if (!r.ok || j.error || j.ok === false || (!dry && data === null)) {
          // A preview changes nothing, so only a real write can have an unknown outcome.
          const text = dry ? j.error || failureText(r.status, 'complete this change') : writeFailureText(r.status, data, 'complete this change')
          setError(text)
          if (!dry) { setFailed(data); answered(!isUnclear(data, text)) }
          setStatus('idle')
          setPreview(null)
          return null
        }
        if (!dry) { sent.end(true); setDoubt(null) }
        return j
      })
      .catch((e) => {
        if (dry && mine !== generation.current) return null
        setError(dry ? String(e?.message || e) : WRITE_UNKNOWN)
        if (!dry) answered(false)
        setStatus('idle')
        setPreview(null)
        return null
      })
  }

  function runPreview(body, applyVerb) {
    if (sending.current || sent.check()) return
    checked.current = JSON.stringify(body)
    post(body, true).then((j) => {
      if (!j) return
      // Allocate answers with addresses (and, with a DNS name, the record it
      // would make); the addresses are what it takes, so they lead.
      setPreview(j.addresses || j.record || j)
      setPreviewReply(j)
      setStale(editedWhileBusy.current)
      setStatus('previewed')
      setMessage(`Preview only — nothing has been committed. Review it, then ${applyVerb}.`)
    })
  }

  function runApply(body, doneMsg) {
    if (sending.current || sent.check()) return
    sending.current = true
    if (job) sent.begin()
    post({ ...body, account }, false).then((j) => {
      sending.current = false
      if (!j) return
      setPreview(null)
      setStale(false)
      setVia(j._via ?? null)
      setStatus('applied')
      setMessage(doneMsg(j))
    })
  }

  const covers = (body) => status === 'previewed' && !stale && checked.current === JSON.stringify(body)

  return { status, applying, stale, covers, preview, previewReply, account, message, error, failed, via, reset, markStale, runPreview, runApply,
    stuck: sent.stuck, doubt: sent.stuck ? DOUBT : doubt,
    // Start another: the change in doubt has been looked at.
    forget() { sent.forget(); setDoubt(null) } }
}
