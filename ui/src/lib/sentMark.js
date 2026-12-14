import { useEffect, useRef, useState } from 'react'
import { draftKey, readDraft, saveDraft } from './wizardState.js'

// A change that was sent and has no clear answer yet, kept beside the account's
// drafts: a reload, another job, tab or form of the same job must not send it a
// second time. It has a draft of its own, so saving answers cannot rub it out.
export const DOUBT = 'The last try may have worked. Check before you make it again.'
const NEWS = 'bx:sent'
// A change sent this short a time ago may still be on its way, in another tab or
// on the server after a reload.
const ON_ITS_WAY = 120000
// Null when the browser blocks storage; nothing is remembered then.
const store = (() => { try { return localStorage } catch { return null } })()

/**
 * stuck: somebody's change is in doubt, and stays so here until forget() (Start
 * another), because this form may still hold the answers that were sent.
 * loose: a form with no such answers, let go as soon as the answer is clear.
 */
export function useSentMark(job, account, loose) {
  const id = `sent-${job}`
  const mine = useRef(0)
  const saved = () => readDraft(store, id, account)
  const mark = () => saved().sent
  const put = (v) => { saveDraft(store, id, account, v); window.dispatchEvent(new Event(NEWS)) }
  const others = () => !!mark() && mark() !== mine.current
  const [stuck, setStuck] = useState(others)
  useEffect(() => {
    const look = (e) => { if (!e?.key || e.key === draftKey(id, account)) setStuck((v) => others() || (!loose && v)) }
    setStuck(others())
    for (const news of ['storage', NEWS]) window.addEventListener(news, look)
    return () => { for (const news of ['storage', NEWS]) window.removeEventListener(news, look) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, account])
  return {
    stuck,
    // Read at the press: true when it must not go out.
    check() { const on = stuck || others(); setStuck(on); return on },
    // Just before the change goes out. Without room to save it, it still goes.
    // what, list: its name and the list it is in, said when it stays in doubt.
    begin(what, list) {
      const sent = 1 + Math.random()
      mine.current = sent
      put({ sent, sentWhat: what, sentList: list, sentAt: Date.now() })
      if (mark() !== sent) mine.current = 0
    },
    // A clear answer. A change that was made takes its answers with it, also
    // when the form that sent it is gone.
    end(made) {
      const was = mine.current
      mine.current = 0
      if (was && mark() !== was) return
      if (made && job) saveDraft(store, `job-${job}`, account, { completed: true })
      if (was) put({})
    },
    // No clear answer.
    keep() {
      if (mine.current && mark() === mine.current) put({ ...saved(), sentAt: 0 })
      setStuck(!!mine.current)
      mine.current = 0
    },
    forget() { put({}); setStuck(false) },
    // What is in doubt: { sent, sentWhat, sentList, sentAt }. An older one may have no name.
    saved,
    // Its list was read again after `seen`. False when that change may still be
    // on its way, or another one was sent meanwhile: it stays.
    settle(seen) {
      const now = saved()
      const age = Date.now() - now.sentAt
      if (now.sent !== seen.sent || (now.sentAt && age >= 0 && age < ON_ITS_WAY)) return false
      put({})
      setStuck(false)
      return true
    },
  }
}
