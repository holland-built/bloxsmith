// What a refused IP space, DNS view or address block still holds, as rows for
// the screen (the check's `inside` list, go/internal/server/made.go). Plain
// data in, data out, so insideRows.test.js runs it without a browser. The list
// only offers Delete: each row opens its own check, and nothing here deletes.
import { KIND_WORDS } from './kindWords.js'

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/** The rows to show: a name ("Address block 10.250.0.0/16"), who made it, and the ids a Delete needs. */
export function insideRows(data) {
  const raw = Array.isArray(data?.inside) ? data.inside : []
  const items = raw
    .filter((x) => x && typeof x.kind === 'string' && typeof x.id === 'string')
    .map((x) => {
      const word = cap(KIND_WORDS[x.kind] || x.kind.replace(/_/g, ' '))
      const name = x.label && x.label !== x.id ? `${word} ${x.label}` : word
      return { key: `${x.kind}\u0000${x.id}`, kind: x.kind, id: x.id, name, made: x.made === true, tag: x.made === true ? 'Made by Bloxsmith' : 'Not made by Bloxsmith' }
    })
  const more = Number.isInteger(data?.more) && data.more > 0 ? data.more : 0
  // The server read only the first page of a search: the count is a lower bound.
  return { items, more, moreAtLeast: data?.more_at_least === true && more > 0 }
}

/** "1 address block(s)" from the refusal text ("This IP space still holds 1 address block(s), so it was not deleted. ..."), or ''. */
export function holdsText(blocked) {
  const m = /still holds (.+?), so it was not deleted/.exec(String(blocked || ''))
  return m ? m[1] : ''
}
