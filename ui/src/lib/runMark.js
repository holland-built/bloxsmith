// The server's words for something that is there, or may be (provision.go).
const DOUBTFUL = /no clear answer|may or may not|may exist|was created, but|could not be removed|did NOT finish|emit_marshal_failed/i

/** How a live run ended: 'made', 'failed' for a clear reason, or '' when nobody knows. */
export function runEnd(s) {
  if (s.cut || s.rollback?.outcome === 'unknown') return ''
  if (s.error) return s.refused || s.rollback || !DOUBTFUL.test(s.error) ? 'failed' : ''
  return s.result ? 'made' : ''
}
