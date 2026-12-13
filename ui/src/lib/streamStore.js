// The state of one streamed job (Provision.jsx). A real change is kept here
// while it runs, by its address, so leaving its page and coming back shows the
// same run instead of an empty form that could start it twice. A preview is not
// kept: it is made again.
const FRESH = { status: 'idle', stale: false, log: [], rows: {}, partials: [], result: null, error: null, rollback: null, live: false, about: null, cut: false, refused: false }
const kept = new Map()

function makeStore() {
  let state = FRESH
  const heard = new Set()
  return {
    es: null,
    changed: false,
    get: () => state,
    set(patch) { state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; heard.forEach((fn) => fn()) },
    subscribe(fn) { heard.add(fn); return () => heard.delete(fn) },
  }
}
export const FRESH_RUN = FRESH

// One message of a run, added to what is known of it.
export function applyFrame(s, j) {
  const next = { ...s, log: [...s.log, j] }
  // A site that stopped part way says what it had deleted. Its own error
  // follows, and a regional run goes on with the next site.
  if (j?.incomplete) return { ...next, partials: [...s.partials, j] }
  if (j?.template) next.rows = { ...s.rows, [j.template]: { phase: j.phase, error: j.error, rollback: j.rollback ?? s.rows[j.template]?.rollback } }
  // `rollback` is absent on frames from an older server — that is an
  // unknown answer, held as null so it renders as nothing at all rather
  // than as a confident all-clear.
  if (j?.error && !j.template) return { ...next, error: j.error, rollback: j.rollback ?? null, refused: j.outcome === 'not-sent' }
  // A done frame with check_failed is a preview that could not check what
  // is free: a failed preview, so its message shows and Apply stays off.
  if (j?.done) return j.check_failed ? { ...next, error: j.message || "Couldn't check which addresses are free, so nothing is offered." } : { ...next, result: j }
  return next
}

export const SEED_REGIONS = { amer: 'Americas', emea: 'Europe', apac: 'Asia Pacific' }
// The clouds are off by default, so a run nobody changed seeds what it always did.
export const SEED_CLOUDS = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud' }
export const streamStore = (key) => (key && kept.get(key)) || makeStore()
export const holdStream = (key, store) => { if (key) kept.set(key, store) }
// Leaving the page. A change still on its way stays, with its connection.
export function leaveStream(key, store) {
  const s = store.get()
  if (key && s.live && s.status === 'busy') return
  if (key && kept.get(key) === store) kept.delete(key)
  store.es?.close()
  store.es = null
}
