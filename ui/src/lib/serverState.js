import { hostWord } from './hostTriage.js'
import { isWaiting, statusBucket } from './statusBucket.js'

// A reason short enough for the Servers list's State column: "DNS not running".
export function shortReason(reason) {
  if (!reason) return 'Review'
  const stopped = reason.match(/^A service on it is not running: (.+)$/)
  if (stopped) return `${stopped[1]} not running`
  const quiet = reason.match(/^Service status not reported: (.+)$/)
  return quiet ? `${quiet[1]} status not reported` : reason
}

/**
 * The State word and its colour: red for not online, amber for anything to
 * check, grey for a server that is fine. A working server with a warning says
 * both, "Active · Memory 85%", as its own page does (UX round 4).
 */
export function serverState(h) {
  const bucket = statusBucket(h.status)
  const word = hostWord(h.status)
  // Waiting to be set up is not a fault: grey, by its own name.
  if (isWaiting(h.status)) return { word, cls: 'text-muted' }
  if (bucket === 'offline') return { word, cls: 'text-crit' }
  if (bucket === 'active') return h.reasons.length ? { word: [word, shortReason(h.reasons[0])].filter(Boolean).join(' · '), cls: 'text-warn' } : { word, cls: 'text-muted' }
  if (bucket === 'degraded' || bucket === 'unknown' || h.reasons.length) return { word, cls: 'text-warn' }
  return { word, cls: 'text-muted' }
}
