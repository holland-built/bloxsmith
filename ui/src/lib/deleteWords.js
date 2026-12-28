// The words of Delete or Return in a ••• menu (UX round 5, the owner's pick A 1). The
// menu entry names the item and its IP space or DNS view, and the confirm step
// (DeleteCheck with `auto`) names both again before anything is sent.
//
// An entry is { key, kind, id, menu, ask: { lead, where, scope }, yes, done,
// from }: `kind` and `id` are what /api/made/delete checks; the step reads
// "{lead} in {where} {scope}?" with the scope in bold. `from` is what the page
// showed when it was picked. The step's own words come from the server's check
// (checkedEntry), and it stops when the two differ.
//
// An item whose IP space or DNS view is not known by name has `off`, the reason
// Delete cannot be picked. Its ID is never shown as if it were the name.
import { formatWhen } from './dates.js'
import { KIND_WORDS } from './kindWords.js'

const TYPES = { network: 'subnet', zone: 'dns_zone', space: 'ip_space', record: 'dns_record', address: 'address' }
const WHERE = { network: 'IP space', address: 'IP space', zone: 'DNS view', record: 'DNS view' }
const BLANKS = new Set(['', '—', '–', '-'])
const clean = (v) => (v == null ? '' : String(v).trim())
const wordOf = (kind) => KIND_WORDS[kind] || String(kind).replace(/_/g, ' ')
const cap = (s) => s[0].toUpperCase() + s.slice(1)

// The item as the server's check names it, in the answer that gives the confirm
// code: "network 10.30.0.0/24 (users)". '' when the check gave no name; its ID
// is not one. A confirm step shows this, never a name from an earlier read.
export function checkedName(kind, id, check) {
  const label = clean(check?.label)
  const name = clean(check?.item?.name)
  return label && label !== id ? `${wordOf(kind)} ${label}${name ? ` (${name})` : ''}` : ''
}
// Where it is, from that same answer: two DNS views can each hold a zone of one
// name, and two IP spaces a network of one address.
export function checkedPlace(kind, check) {
  const scope = clean(check?.item?.scope)
  return scope ? ` in ${clean(check.item.where) || (String(kind).startsWith('dns_') ? 'DNS view' : 'IP space')} ${scope}` : ''
}
const past = kind => kind === 'address' ? 'returned' : 'deleted'
export const noNameText = (kind) => `Infoblox did not say what this ${wordOf(kind)} is called, so it cannot be ${past(kind)} here.`

// The shared delete endpoint also handles returns. Keep the server's reason
// and any warning about an uncertain result.
export function returnMessage(text) {
  if (typeof text !== 'string') return text
  return text.replace('Nothing was deleted', 'The address was not returned')
    .replace('nothing was deleted', 'the address was not returned')
    .replace('cannot be deleted', 'cannot be returned')
    .replace('delete things here', 'return an address here')
    .replace('The delete was sent', 'The return was sent')
    .replace(/^delete failed/i, 'Return failed')
}

export function deleteEntry({ kind, q, id, scope, scopeId, name, recordType, off }) {
  const type = TYPES[kind]
  const value = clean(q)
  if (!type || !clean(id) || BLANKS.has(value)) return null
  const where = WHERE[kind] && clean(scope) ? WHERE[kind] : ''
  const said = where ? clean(scope) : ''
  const word = KIND_WORDS[type]
  const verb = kind === 'address' ? 'Return' : 'Delete'
  const place = where ? ` in ${where} ${said}` : ''
  // An IP space is named by its kind, since nothing around it says what it is.
  const thing = where ? value : `${word} ${value}`
  return {
    key: `delete-${id}`, kind: type, id,
    menu: `${verb} ${thing}${place}…`,
    checking: `Checking ${kind === 'address' ? 'whether you can return ' : ''}${thing}${place}…`,
    ask: { lead: `${verb} ${word} ${value}${kind !== 'address' && clean(name) ? ` (${clean(name)})` : ''}`, where, scope: said },
    yes: `${verb} ${thing}${where ? ` in ${said}` : ''}`,
    done: `${kind === 'address' ? value : `${cap(word)} ${value}`}${place} was ${past(kind)}.`,
    from: { kind, value, scope: said, scopeId: clean(scopeId), name: clean(name), named: kind === 'network' || name != null, recordType: clean(recordType) },
    ...(WHERE[kind] && !where ? { off: off || `Its ${WHERE[kind]} is not known, so it cannot be ${past(kind)} here` } : {}),
  }
}

// What the server's check says the item is now, against what was picked.
// { entry } words the step from the check; { stop } says why there is no Delete.
export function checkedEntry(entry, check) {
  const { from } = entry
  const word = KIND_WORDS[entry.kind]
  const where = WHERE[from.kind]
  const now = check?.item
  const notDone = entry.kind === 'address' ? 'The address was not returned.' : 'Nothing was deleted.'
  if (!clean(now?.value)) return { stop: `${noNameText(entry.kind)} ${notDone}` }
  if (where && !clean(now.scope)) return { stop: `Infoblox did not say which ${where} this ${word} is in, so it cannot be ${past(entry.kind)} here. ${notDone}` }
  const same = (a, b) => clean(a).replace(/\.$/, '').toLowerCase() === clean(b).replace(/\.$/, '').toLowerCase()
  const changed = []
  if (!same(now.value, from.value)) changed.push(`it is now ${clean(now.value)}, not ${from.value}`)
  if (from.named && clean(now.name) !== from.name) changed.push(`its name is now ${clean(now.name) || 'blank'}, not ${from.name || 'blank'}`)
  if (from.recordType && clean(now.type) !== from.recordType) changed.push(`its type is now ${clean(now.type) || 'blank'}, not ${from.recordType}`)
  if (where && from.scope && clean(now.scope) !== from.scope) changed.push(`its ${where} is now ${clean(now.scope)}, not ${from.scope}`)
  else if (where && from.scopeId && clean(now.scope_id) !== from.scopeId) changed.push(from.scope ? `it is now in another ${where} called ${from.scope}` : `it is now in ${where} ${clean(now.scope)}`)
  if (changed.length) return { stop: `This ${word} is not as you picked it: ${changed.join(', and ')}. ${notDone} Refresh the page to see it as it is now.` }
  return { entry: deleteEntry({ kind: from.kind, q: now.value, id: entry.id, scope: now.scope, scopeId: now.scope_id, name: now.name }) }
}

// One entry for each IP space that holds the address as an IPAM address, in
// the order the search read them. `names` is the account's IP spaces, or null
// until it is read; `reading` says it is on its way. An address in a space with
// no name known is listed with the reason it cannot be returned.
export function addressEntries(ip, rows, names, reading = false) {
  const seen = new Set()
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r?.cidr == null && r.address === ip && typeof r.id === 'string' && r.id.startsWith('ipam/address/') && !seen.has(r.id) && seen.add(r.id))
    .map((r) => {
      const space = typeof r.space === 'string' ? r.space : ''
      const scope = Array.isArray(names) ? names.find((s) => s.id === space)?.name : ''
      return deleteEntry({ kind: 'address', q: ip, id: r.id, scope, scopeId: space, off: reading ? 'Checking which IP space it is in' : '' })
    })
    .filter(Boolean)
}

// Who made it, said after the question, and that it cannot be undone.
export function madeLine(p, kind) {
  if (p.gone) return 'It is already gone.'
  const on = p.made_on && Number.isFinite(Date.parse(p.made_on)) ? ` on ${formatWhen(p.made_on)}` : ''
  const who = p.made && p.made_why === 'list' ? `It is in a list Bloxsmith made${on}.`
    : p.made ? `Bloxsmith made it${on}.`
      : p.changed ? `Bloxsmith made it${on}, but it has changed since.`
        : 'It was not made by Bloxsmith.'
  // Refused: nothing can be deleted yet, so the warning would be early.
  return p.blocked ? who : `${who} ${kind === 'address' ? 'Returning the address' : 'Deleting'} cannot be undone in Infoblox.`
}
