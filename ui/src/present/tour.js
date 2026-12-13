// Where the presentation is, as plain data, so it can be saved and tested
// without a browser. Time runs only on a stop that is not paused: `used` holds
// what is already counted and `since` is when the clock last started.

export const FRESH = { screen: 'ready', stop: 0, used: 0, since: null, paused: false, begun: false, pick: 0, open: false, failed: false, complete: false }

/** The picked row, or the first one when the saved pick is not in the list. */
export const rowAt = (rows, pick) => (pick in rows ? pick : 0)

export const usedTime = (s, now) => s.used + (s.since === null ? 0 : Math.max(0, now - s.since))
export const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

const halt = (s, now) => ({ ...s, used: usedTime(s, now), since: null })
/** Arriving at a stop: the first row is picked; `opens` says if a phone starts on its detail. */
const at = (s, stop, stops) => ({ ...s, screen: 'stop', stop, pick: 0, open: !!stops[stop].opens, failed: false })

export function move(s, action, stops) {
  const { now } = action
  switch (action.type) {
    case 'start': return at({ ...FRESH, begun: true, since: now }, action.stop ?? 0, stops)
    case 'resume': return { ...halt(s, now), screen: 'stop', paused: false, since: now }
    case 'go': // from the menu or the list of stops: keeps the time already used
      if (!s.begun) return move(s, { ...action, type: 'start' }, stops)
      return at(s.screen === 'stop' ? s : { ...s, paused: false, since: now }, action.stop, stops)
    case 'pause': return s.paused ? { ...s, paused: false, since: now } : { ...halt(s, now), paused: true }
    case 'next': return s.stop + 1 < stops.length ? at(s, s.stop + 1, stops) : move(s, { ...action, type: 'end' }, stops)
    case 'back': return s.stop > 0 ? at(s, s.stop - 1, stops) : move(s, { type: 'leave', now }, stops)
    case 'leave': return { ...halt(s, now), screen: 'ready', paused: true }
    case 'fail': return { ...s, failed: true }
    // Complete means the last stop was reached and shown. `ok` says its samples passed.
    case 'end': return {
      ...halt(s, now), screen: 'ended', paused: true, begun: false,
      complete: s.stop === stops.length - 1 && action.ok === true && !s.failed,
    }
    case 'pick': return { ...s, pick: action.row, open: true }
    case 'close': return { ...s, open: false }
    default: return s
  }
}

/** Time between `seen`, when the page was last on screen, and `now` is not presenting time. */
export const skipAway = (s, seen, now) => (s.since === null || !(seen >= s.since && seen <= now) ? s : { ...s, since: s.since + now - seen })

/**
 * The saved presentation as the page opens. A reload goes on as if nothing
 * happened. Coming back with the browser's Back keeps the stop. Opening the demo
 * again from a link shows its first page, with Resume. `seen` is when it was left.
 */
export function reopen(s, how, seen, now, stops) {
  if (how === 'reload') return s
  const back = skipAway(s, seen, now)
  return how === 'navigate' && s.screen === 'stop' ? move(back, { type: 'leave', now }, stops) : back
}

/** Saved state back into a state that makes sense, or a fresh one. */
export function restore(text, stops) {
  let s
  try { s = JSON.parse(text) } catch { return FRESH }
  const time = (v) => Number.isFinite(v) && v >= 0
  if (!s || !['ready', 'stop', 'ended'].includes(s.screen) || !Number.isInteger(s.stop) || !stops[s.stop]
    || !time(s.used) || !(s.since === null || time(s.since))) return FRESH
  const running = s.screen === 'stop' && !s.paused && s.since !== null
  return {
    screen: s.screen, stop: s.stop, used: s.used, since: running ? s.since : null, paused: !running,
    begun: s.screen === 'stop' || (s.screen === 'ready' && !!s.begun),
    pick: Number.isInteger(s.pick) && s.pick >= 0 ? s.pick : 0, open: !!s.open, failed: false, complete: s.screen === 'ended' && s.complete === true,
  }
}
