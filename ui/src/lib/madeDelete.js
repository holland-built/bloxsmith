// Delete through Made with Bloxsmith (go/internal/server/made.go): first a
// check that says whether Bloxsmith made the item, then the delete, which
// needs the code the check gave. The server refuses a delete without it, so
// the "are you sure" step cannot be skipped.
import { authFetch } from './authFetch.js'
import { formatWhen } from './dates.js'
import { KIND_WORDS } from './kindWords.js'

export { KIND_WORDS, canDelete } from './kindWords.js'

// Kinds the "Delete another item" finder offers. A site in a list is found
// on Site lists instead, under the list.
export const FIND_KINDS = Object.keys(KIND_WORDS).filter((k) => k !== 'list_item')


export function checkDelete(kind, id) {
  return authFetch('/api/made/delete', { method: 'POST', body: JSON.stringify({ kind, id, dry: true }) })
}

// account is the one the check named; the server refuses on any other.
export function confirmDelete(kind, id, { confirm, account } = {}) {
  return authFetch('/api/made/delete', { method: 'POST', body: JSON.stringify({ kind, id, dry: false, confirm, account }) })
}

export function when(iso) {
  const t = Date.parse(iso)
  if (!t) return ''
  return formatWhen(t)
}

// The one sentence the "are you sure" step shows.
export function whoMade(p) {
  if (p.gone) return 'It is already gone.'
  const on = p.made_on ? ` on ${when(p.made_on)}` : ''
  // Refused: nothing can be deleted yet, so no "safe to delete" or "are you sure".
  if (p.blocked) return p.made ? `Made by Bloxsmith${on}.` : 'Not made by Bloxsmith.'
  if (p.made && p.made_why === 'list') return `In a list Bloxsmith made${on}. Safe to delete.`
  if (p.made) return `Made by Bloxsmith${on}. Safe to delete.`
  if (p.changed) return `Made by Bloxsmith${on}, but it has changed since. Are you sure?`
  return 'Not made by Bloxsmith. Are you sure?'
}
