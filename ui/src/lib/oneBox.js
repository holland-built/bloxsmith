import { classifyIndicator, isBadNetwork, isIPv4 } from './indicator.js'

// "Reserve an IP" is asked for the same way as an address. "IP 10.0.0.1" and
// "IP spaces" are about something else, so they stay questions.
const WANTS_ADDRESS = /\b(give|get|need|allocate|reserve|assign)\b.*\b(address(es)?|ips?(?![\s-]+(\d|(space|range|block|histor|conflict|usage)\w*)))\b/i
const WANTS_CHART = /\b(chart|graph|plot)\b/i

// One word of letters, digits, hyphens and underscores, with a digit or an
// inner hyphen: printer-02, sw1. "dhcp" or "why?" stays a question.
const isDeviceWord = (q) => /^[a-z0-9][\w-]{0,61}[a-z0-9]$/i.test(q) && /[\d-]/.test(q) && /[a-z]/i.test(q)

/**
 * Where the search-or-ask box sends what was typed, as a hash (no '#').
 * An IP, a CIDR or a host name is looked up, and so is one word that reads like
 * a device (a digit or a hyphen in it, as in printer-02); asking for an address opens
 * Addresses, where each network's row reserves one; asking for a chart opens the chart builder; anything else is a
 * question for the AI, which arrives typed in but not sent. A network that is
 * not valid goes nowhere: its hash is null and `says` is the reason.
 * `opens` says whether an address is switched on (Settings); one that is off is
 * never offered.
 */
export function oneBoxTarget(input, opens = () => true) {
  const q = String(input ?? '').trim()
  if (!q) return null
  const routes = []
  if (classifyIndicator(q) || isDeviceWord(q)) routes.push({ hash: `dossier?q=${encodeURIComponent(q)}`, says: 'Look it up' })
  else if (isBadNetwork(q)) return { hash: null, says: isIPv4(q.split('/')[1]) ? 'Use a size such as /24' : 'Not a valid network' }
  if (WANTS_ADDRESS.test(q)) routes.push({ hash: 'network', says: 'Open Addresses' })
  if (WANTS_CHART.test(q)) routes.push({ hash: 'chart', says: 'Open Build a chart' })
  routes.push({ hash: `ai?q=${encodeURIComponent(q)}`, says: 'Ask the AI' })
  return routes.find((r) => opens(r.hash)) ?? { hash: null, says: 'No match' }
}

/** The question a `#ai?q=…` link carries, or ''. */
export function questionFromHash(hash) {
  const qs = String(hash ?? '').split('?')[1] || ''
  return new URLSearchParams(qs).get('q') || ''
}
