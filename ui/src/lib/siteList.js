// Reads domains out of pasted text or a CSV file for Site lists.
//
// Pasted text: one domain per line, or separated by commas or spaces.
// CSV: the first cell of each row that looks like a domain; a first row that
// holds no domain is taken as the header and skipped. Everything else that is
// not a domain is returned in `bad`, so the page can say what it left out
// instead of dropping it quietly. The server checks every domain again.

export const MAX_SITES = 50000

// Same rule as the server's isFQDN: two or more labels, a letters-only TLD.
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/
export function isDomain(s) {
  if (!s || s.length > 253) return false
  const labels = s.split('.')
  if (labels.length < 2) return false
  const tld = labels[labels.length - 1]
  if (!/^[a-z]{2,63}$/.test(tld)) return false
  return labels.every((l) => LABEL.test(l))
}

const clean = (s) => String(s).trim().replace(/^["']|["']$/g, '').trim().toLowerCase().replace(/\.$/, '')

function collect(cells) {
  const seen = new Set()
  const domains = []
  const bad = []
  const again = [] // every repeat, so the page can say it was counted once
  for (const c of cells) {
    const d = clean(c)
    if (!d) continue
    if (isDomain(d)) {
      if (seen.has(d)) again.push(d)
      else { seen.add(d); domains.push(d) }
    } else bad.push(String(c).trim())
  }
  return { domains, bad, again }
}

export function parsePasted(text) {
  return collect(String(text || '').split(/[\s,;]+/))
}

export function parseCsv(text) {
  const rows = String(text || '').split(/\r?\n/).filter((r) => r.trim())
  const first = (row) => clean(row.split(/[,;\t]/)[0])
  const cells = rows.map(first)
  if (cells.length && !isDomain(cells[0])) cells.shift()
  return collect(cells)
}

// Split domains into those to keep and those on the never-add list, the same
// rule as the server (go/internal/dashboard/busiest.go NeverAdd): a domain is
// left out when it is a never-add site, is under one, or has one under it,
// because a list entry also covers the names under it.
export function neverAdd(domains, never) {
  const nv = never.map((n) => n.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean)
  const under = (a, b) => a === b || a.endsWith(`.${b}`)
  const keep = []
  const left = []
  for (const d of domains) (nv.some((n) => under(d, n) || under(n, d)) ? left : keep).push(d)
  return { keep, left }
}

// The two top lists side by side: in both, only in the first, only in the second,
// each in the order of the list it came from.
export function compareTop(a, b) {
  const inA = new Set(a)
  const inB = new Set(b)
  return { both: a.filter((d) => inB.has(d)), onlyA: a.filter((d) => !inB.has(d)), onlyB: b.filter((d) => !inA.has(d)) }
}

// What a run that stopped part way did, from the server's reply to it
// (go/internal/dashboard/lists.go, ApplyList), or null when the reply does not
// say. The sites went in the order of `to_add`, up to a thousand at a time, so
// the ones before the stop landed. The rest were refused (`refused`), or got no
// clear answer and are not called either way. `rule` is the policy's part.
export function partialRun(reply) {
  const list = reply?.steps?.list
  const sites = reply?.to_add
  if (!list || !Array.isArray(sites) || !['partial', 'refused', 'rejected', 'unknown', 'unverified'].includes(reply.outcome)) return null
  const stopped = Number.isInteger(list.added_before_failure)
  if (!stopped && !Number.isInteger(list.added)) return null
  const landed = stopped ? list.added_before_failure : list.added
  // Neither Infoblox's answer nor a place: the policy had changed, so the rule was never sent.
  const step = reply.steps.policy
  const sent = !!step && (step.ok || step.status !== undefined || step.position !== undefined)
  const rule = !reply.policy?.adds_rule ? 'none' : !sent ? 'not-tried' : step.ok && step.checked !== false ? 'made' : 'not-made'
  return {
    name: reply.list?.name ?? '', listId: Number.isInteger(reply.list?.id) ? reply.list.id : null,
    landed: stopped || landed === sites.length ? sites.slice(0, landed) : null, landedCount: landed,
    rest: stopped ? sites.slice(landed) : landed === sites.length ? [] : null, restCount: sites.length - landed,
    sure: stopped && reply.refused === true, rule, policy: reply.policy?.name ?? '',
  }
}
