import { useCallback, useEffect, useRef, useState } from 'react'
import { useDraftAccount } from './draftAccount.js'
import { useSentMark } from './sentMark.js'
import { useOnAccountChange } from './useKept.js'
import { holdPage } from './wizardState.js'

// A change made to one row of a list (Edit a DNS record, Return an IP). While it
// is on its way, and while its result is on screen, the page stays the account's
// it was made on, so an account switched meanwhile cannot take the result away.
// One with no clear answer is remembered (sentMark.js) and blocks the next.

/** One read of a list that says whether it worked: `feed` is a ref holding a useApi result. */
export async function reloadList(feed, waitMs = 20000) {
  const { error, readAtRef, refetch } = feed.current
  const was = readAtRef.current
  refetch()
  const until = Date.now() + waitMs
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 50))
    if (readAtRef.current !== was) return true
    if (feed.current.error && feed.current.error !== error) return false
  }
  return false
}

/** result: { what, tone: 'ok' | 'warn' | 'crit', text } */
export function useListChange(job) {
  const sent = useSentMark(job, useDraftAccount(), true)
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState(null)
  const [switched, setSwitched] = useState(false)
  const keep = sending || !!result
  const keepRef = useRef(keep)
  keepRef.current = keep
  const moved = useRef(false)
  const pending = useRef(false)
  useEffect(() => (keep ? holdPage() : undefined), [keep])
  useOnAccountChange(() => { if (keepRef.current) { moved.current = true; setSwitched(true) } })
  const clear = useCallback(() => { if (!pending.current) setResult(null) }, [])
  return {
    sending, result, switched, stuck: sent.stuck, clear, forget: sent.forget,
    /** Whether the account was switched since this change was pressed. */
    moved: () => moved.current,
    /** At the press: false when nothing may go out. */
    start() {
      if (pending.current || sent.check()) return false
      pending.current = true
      setSending(true)
      setResult(null)
      return true
    },
    /** Just before the change itself goes out. */
    begin: sent.begin,
    /** How it ended. clear: false when there was no clear answer. */
    end(outcome, { made = false, clear: known = true, went = true } = {}) {
      pending.current = false
      if (went) { if (known) sent.end(made); else sent.keep() }
      setSending(false)
      setResult(outcome)
    },
  }
}
