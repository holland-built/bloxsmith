export const FRESH_RUN = { status: 'idle', stale: false, log: [], result: null, error: null, rollback: null, live: false, cut: false, refused: false }

export function streamStore() {
  let state = FRESH_RUN
  const heard = new Set()
  return {
    es: null,
    changed: false,
    get: () => state,
    set(patch) { state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; heard.forEach((fn) => fn()) },
    subscribe(fn) { heard.add(fn); return () => heard.delete(fn) },
  }
}

// One message of a run, added to what is known of it.
export function applyFrame(s, j) {
  const next = { ...s, log: [...s.log, j] }
  // `rollback` is absent on frames from an older server — that is an
  // unknown answer, held as null so it renders as nothing at all rather
  // than as a confident all-clear.
  if (j?.error) return { ...next, error: j.error, rollback: j.rollback ?? null, refused: j.outcome === 'not-sent' }
  // A done frame with check_failed is a preview that could not check what
  // is free: a failed preview, so its message shows and Apply stays off.
  if (j?.done) return j.check_failed ? { ...next, error: j.message || "Couldn't check which addresses are free, so nothing is offered." } : { ...next, result: j }
  return next
}
