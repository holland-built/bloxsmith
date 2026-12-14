import { formatTime, formatWhen } from './dates.js'

const today = (at) => at.toDateString() === new Date().toDateString()

/** "2:05 PM" for a read made today, with its date for an older one. */
export const readTime = (at) => (today(at) ? formatTime(at) : formatWhen(at))

/**
 * What numbers still on screen say after a refresh of theirs failed. Null when
 * nothing failed, or when nothing is left on screen to date. `feed` is what
 * useApi returns.
 */
export function staleText(feed) {
  if (!feed?.error || !feed.data) return null
  const at = feed.readAtRef?.current
  return `Couldn't refresh${at ? `, from ${readTime(at)}` : ''}`
}
