import { useEffect, useRef, useState } from 'react'
import { draftKey, readDraft, saveDraft } from './wizardState.js'

// A change that was sent and has no clear answer yet, kept beside the account's
// drafts: a reload, another job, tab or form of the same job must not send it a
// second time. It has a draft of its own, so saving answers cannot rub it out.
export const DOUBT = 'The last try may have worked. Check before you make it again.'
const NEWS = 'bx:sent'
const key = (job) => `sent-${job}`
const markOf = (job, account) => { try { return readDraft(localStorage, key(job), account).sent } catch { return undefined } }
const write = (id, account, v) => { try { saveDraft(localStorage, id, account, v) } catch { /* Storage may be blocked. */ } }
const tell = () => window.dispatchEvent(new Event(NEWS))

/**
 * stuck: somebody's change is in doubt, and stays so here until forget() (Start
 * another), because this form may still hold the answers that were sent.
 * loose: a form with no such answers, let go as soon as the answer is clear.
 */
export function useSentMark(job, account, loose = false) {
  const mine = useRef('')
  const others = () => { const mark = markOf(job, account); return !!mark && mark !== mine.current }
  const [stuck, setStuck] = useState(others)
  useEffect(() => {
    const look = (e) => { if (!e?.key || e.key === draftKey(key(job), account)) setStuck((v) => others() || (!loose && v)) }
    setStuck(others())
    window.addEventListener('storage', look)
    window.addEventListener(NEWS, look)
    return () => { window.removeEventListener('storage', look); window.removeEventListener(NEWS, look) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job, account])
  return {
    stuck,
    // Read at the press: true when it must not go out.
    check() { const on = stuck || others(); setStuck(on); return on },
    // Just before the change goes out. Without room to save it, it still goes.
    begin() {
      mine.current = `${Date.now()}-${Math.random()}`
      write(key(job), account, { sent: mine.current })
      if (markOf(job, account) !== mine.current) mine.current = ''
      tell()
    },
    // A clear answer. A change that was made takes its answers with it, also
    // when the form that sent it is gone.
    end(made) {
      const was = mine.current
      mine.current = ''
      if (was && markOf(job, account) !== was) return
      if (made && job) write(`job-${job}`, account, { completed: true })
      if (was) { write(key(job), account, {}); tell() }
    },
    // No clear answer.
    keep() { setStuck(!!mine.current); mine.current = '' },
    forget() { mine.current = ''; write(key(job), account, {}); setStuck(false); tell() },
  }
}
