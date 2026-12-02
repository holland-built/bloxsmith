// checkedWords turns a preview's "checked" and "skipped" fields into plain
// sentences: what the free check proved, which candidates it passed over and
// why, and how old the read was when it came from the 2-minute cache
// (go/internal/freecheck). Site, block and seed results name their list
// skipped_picks, because "skipped" there already says whether the site was
// skipped. Null when there is nothing to say, including a check that failed,
// which shows its own message.
//
// shared is one warning per offered network or address that something only
// in ANOTHER IP space overlaps (the response's "warnings"): it is offered, not
// hidden, and the warning says why it may still be the wrong pick.

const MAX_SKIPS = 3
// Under this many seconds the read is fresh, so no age is given; the same line
// freecheck's Counts.Age draws.
const FRESH_SECONDS = 5

const sentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`)

// about names what the preview would make and where: { what, where }. what is
// an address, a network, or a list of them; where is a subnet or "IP space x".
// The sentence says nothing there uses it (owner's pick, mockup A 1,
// 2026-12-02), which is what the free check proved. The counts of what was
// read are left out, because "0 DHCP ranges" read as a fault.
export function checkedWords(res, about = {}) {
  const c = res?.checked
  if (!c || typeof c !== 'object' || res.check_failed) return null

  const list = Array.isArray(res.skipped) ? res.skipped : Array.isArray(res.skipped_picks) ? res.skipped_picks : []
  const skips = list.slice(0, MAX_SKIPS).map((s) => sentence(`Skipped ${s?.candidate} because ${s?.reason}`))
  const extra = list.length - skips.length

  let age = ''
  const secs = Number(c.age_seconds)
  if (Number.isFinite(secs) && secs >= FRESH_SECONDS) {
    age = secs < 120 ? `Checked ${secs} seconds ago.` : `Checked ${Math.floor(secs / 60)} minutes ago.`
  }

  return {
    checked: checkedSentence(c, about),
    skips,
    more: extra > 0 ? `And ${extra} more.` : '',
    age,
    shared: sharedWords(res.warnings),
  }
}

function checkedSentence(c, { what, where, also } = {}) {
  const items = (Array.isArray(what) ? what : [what]).filter(Boolean)
  const kinds = `${Number(c.networks) > 0 ? 'network, ' : ''}DHCP range, reservation or host`
  const them = items.length > 1 ? 'them' : 'it'
  // Something in another IP space may use it (the amber warning above it), so
  // the sentence keeps to this space.
  const place = where || (Number(c.shared) > 0 ? 'this IP space' : '')
  const thing = items.length ? joinWith(items, 'or') : 'it'
  const lead = place ? `Nothing in ${place} uses ${thing}` : `Nothing else uses ${thing}`
  return `${lead}: no ${kinds} overlaps ${them}.${also ? ` ${also}` : ''}`
}

// "a", "a and b", "a, b and c" (or "or")
const joinWith = (xs, word) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${word} ${xs[xs.length - 1]}`)
const listOf = (xs) => joinWith(xs, 'and')
const unique = (xs) => [...new Set(xs)]

function sharedWords(warnings) {
  const byCandidate = new Map()
  for (const w of Array.isArray(warnings) ? warnings : []) {
    if (!w?.candidate) continue
    if (!byCandidate.has(w.candidate)) byCandidate.set(w.candidate, [])
    byCandidate.get(w.candidate).push(w)
  }
  return [...byCandidate].map(([candidate, ws]) => {
    const verb = ws.every((w) => w.contains) ? 'sits inside' : 'overlaps'
    const spaces = unique(ws.map((w) => w.space))
    const thing = String(candidate).includes('/') ? 'network' : 'address'
    return `Also used in another IP space. ${candidate} ${verb} ${listOf(unique(ws.map((w) => w.object)))} ` +
      `in ${spaces.length > 1 ? 'IP spaces' : 'IP space'} ${listOf(spaces)}. ` +
      "That's fine if the two spaces are kept apart, like a separate lab. " +
      `If devices in one can reach the other, pick a different ${thing}.`
  })
}
