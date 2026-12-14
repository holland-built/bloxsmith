import { useEffect } from 'react'
import { foldRun } from './regionalJob.js'
import { useSentMark } from './sentMark.js'
import { readDraft, saveDraft } from './wizardState.js'

// The sent mark (sentMark.js) for a build that streams its progress, from the
// full form under More options (Provision.jsx). The server keeps a record of
// its last site or regional build (regional_job.go), so a page that reads that
// record can end the mark too, also after a reload.
const store = (() => { try { return localStorage } catch { return null } })()
const markOf = (job, account) => readDraft(store, `sent-${job}`, account).sent

// The server's words for something that is there, or may be (provision.go).
const DOUBTFUL = /no clear answer|may or may not|may exist|was created, but|could not be removed|did NOT finish|emit_marshal_failed/i

/** How a live run ended: 'made', 'failed' for a clear reason, or '' when nobody knows. */
export function runEnd(s) {
  if (s.cut || [s, ...Object.values(s.rows)].some((r) => r.rollback?.outcome === 'unknown')) return ''
  if (s.error) return s.refused || s.rollback || !DOUBTFUL.test(s.error) ? 'failed' : ''
  return s.result ? 'made' : ''
}

const sorted = (list) => list.split(',').sort().join()
/**
 * The same, from the server's record: only for the run the mark `sent` was made
 * for. `at` is what begin() noted. A record from before the press is another's.
 */
export function serverEnd(job, at, sent) {
  if (!sent || sent !== at.sent || job?.kind !== 'make' || job.running || !job.ended) return ''
  if (sorted(job.site || (job.regions ?? []).join()) !== sorted(at.label || '') || Date.parse(job.started) < Number(at.value) - 5000) return ''
  return runEnd(foldRun(job))
}

export function useRunMark(job, account) {
  const sent = useSentMark(job, account, true)
  return { ...sent,
    // what: the site, or the regions, as the server's record names them.
    begin(what) {
      sent.begin()
      saveDraft(store, `run-${job}`, account, { sent: markOf(job, account), label: what, value: String(Date.now()) })
    } }
}

/** Ends the mark of the build in this record, once the record says how it ended. */
export function useServerEnd(job, account) {
  const id = job?.site ? 'branch' : 'demo'
  const { forget } = useSentMark(id, account, true)
  useEffect(() => {
    const how = serverEnd(job, readDraft(store, `run-${id}`, account), markOf(id, account))
    if (how === 'made') saveDraft(store, `job-${id}`, account, { completed: true })
    if (how) forget()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job, id, account])
}
