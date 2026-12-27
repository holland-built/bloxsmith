// The words of a Delete in a ••• menu (UX round 5, the owner's pick A 1). The
// menu entry names the item and its IP space or DNS view, and the confirm step
// (DeleteCheck with `auto`) names both again before anything is sent.
//
// An entry is { key, kind, id, menu, ask: { lead, where, scope }, yes, done }:
// `kind` and `id` are what /api/made/delete checks; the step reads
// "{lead} in {where} {scope}?" with the scope in bold.
import { formatWhen } from './dates.js'
import { KIND_WORDS } from './kindWords.js'

const TYPES = { network: 'subnet', zone: 'dns_zone', space: 'ip_space', record: 'dns_record', address: 'address' }
const WHERE = { network: 'IP space', address: 'IP space', zone: 'DNS view', record: 'DNS view' }
const BLANKS = new Set(['', '—', '–', '-'])
const clean = (v) => (v == null ? '' : String(v).trim())
const cap = (s) => s[0].toUpperCase() + s.slice(1)

export function deleteEntry({ kind, q, id, scope, name }) {
  const type = TYPES[kind]
  const value = clean(q)
  if (!type || !clean(id) || BLANKS.has(value)) return null
  const where = WHERE[kind] && clean(scope) ? WHERE[kind] : ''
  const said = where ? clean(scope) : ''
  const word = KIND_WORDS[type]
  // An IP space is named by its kind, since nothing around it says what it is.
  const thing = where ? value : `${word} ${value}`
  return {
    key: `delete-${id}`, kind: type, id,
    menu: `Delete ${thing}${where ? ` in ${where} ${said}` : ''}…`,
    ask: { lead: `Delete ${word} ${value}${clean(name) ? ` (${clean(name)})` : ''}`, where, scope: said },
    yes: `Delete ${thing}${where ? ` in ${said}` : ''}`,
    done: `${cap(word)} ${value}${where ? ` in ${where} ${said}` : ''} was deleted.`,
  }
}

// One entry for each IP space that holds the address as an IPAM address, in
// the order the search read them. `names` is the account's IP spaces, or null
// until it is read: a space is then named by the end of its id.
export function addressEntries(ip, rows, names) {
  const seen = new Set()
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r?.cidr == null && r.address === ip && typeof r.id === 'string' && r.id.startsWith('ipam/address/') && !seen.has(r.id) && seen.add(r.id))
    .map((r) => {
      const space = typeof r.space === 'string' ? r.space : ''
      const scope = (Array.isArray(names) ? names.find((s) => s.id === space)?.name : '') || space.split('/').pop()
      return deleteEntry({ kind: 'address', q: ip, id: r.id, scope })
    })
    .filter(Boolean)
}

// Who made it, said after the question, and that it cannot be undone.
export function madeLine(p) {
  if (p.gone) return 'It is already gone.'
  const on = p.made_on && Number.isFinite(Date.parse(p.made_on)) ? ` on ${formatWhen(p.made_on)}` : ''
  const who = p.made && p.made_why === 'list' ? `It is in a list Bloxsmith made${on}.`
    : p.made ? `Bloxsmith made it${on}.`
      : p.changed ? `Bloxsmith made it${on}, but it has changed since.`
        : 'It was not made by Bloxsmith.'
  // Refused: nothing can be deleted yet, so the warning would be early.
  return p.blocked ? who : `${who} Deleting cannot be undone in Infoblox.`
}
