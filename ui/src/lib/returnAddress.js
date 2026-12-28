// Return an IP: the checks before the button, shared by the network's own row
// (tabs/ReturnIp.jsx) and the Return an IP page (tabs/SelfService.jsx). The
// address is read again, then the delete check says who made it and gives the
// code; its words come from that same answer (deleteWords.js checkedEntry).
import { isNoPermission, NO_PERMISSION } from './api.js'
import { checkedEntry, deleteEntry, returnMessage } from './deleteWords.js'
import { checkDelete } from './madeDelete.js'
import { historyAddress } from './historyAddress.js'
import { isUnclear, writeFailureText } from './writeFailure.js'

/**
 * The one address of a network, as Infoblox holds it now.
 * { row }, { none: true } when no such address is in use, or { status } when it could not be read.
 */
export async function readAddress(subnet, address, id) {
  let status = 0
  const j = await fetch(`/api/ipam/addresses?subnet=${encodeURIComponent(subnet)}&_limit=200&q=${encodeURIComponent(address ?? '')}`, { cache: 'no-store' })
    .then((r) => { status = r.status; return r.ok ? r.json() : null })
    .catch(() => null)
  if (!j) return { status }
  // An IPv6 address has many spellings. One that is no address is compared as typed.
  const spell = (a) => historyAddress(String(a ?? '')) || String(a ?? '').toLowerCase()
  const row = (j.addresses || []).find((x) => (id ? x.id === id : spell(x.address) === spell(address)))
  return row ? { row } : { none: true }
}

/**
 * Whether this address can be returned. `picked`: the row as it was picked;
 * scope and scopeId: the IP space it was picked in.
 * { gone: true }, { stop: why not }, or { check, is, fresh }: the answer that
 * gave the code, the item it names, and the row just read.
 */
export async function checkReturn(subnet, picked, { scope, scopeId, read }) {
  const now = read ?? await readAddress(subnet, picked.address, picked.id)
  if (now.none) return { gone: true }
  if (!now.row) return { stop: isNoPermission({ status: now.status }) ? `${NO_PERMISSION} The address was not returned.` : "Couldn't re-check that address, so it wasn't returned. Try again." }
  const c = await checkDelete('address', picked.id)
  if (!c.ok || c.data?.blocked) return { stop: returnMessage(c.data?.blocked || c.data?.error) || "Couldn't check that address, so it wasn't returned. Try again." }
  if (c.data?.gone) return { gone: true }
  const { stop } = checkedEntry(deleteEntry({ kind: 'address', q: picked.address, id: picked.id, scope, scopeId, name: picked.name || '' }), c.data)
  return stop ? { stop } : { check: c.data, is: c.data.item, fresh: now.row }
}

/** A refused delete keeps the server's reason and says the item was not changed. */
export function deleteFailure(status, data, what, notDone) {
  if (isNoPermission({ status })) {
    const said = (data?.error || '').trim()
    if (!said || /^delete failed \(status 40[13]\)/.test(said)) return `${NO_PERMISSION} ${notDone}`
    return `${said}${/[.!?]$/.test(said) ? '' : '.'} ${notDone}`
  }
  return writeFailureText(status, data, what)
}

// A failed change: whether Infoblox gave a clear answer decides how it is said.
export const changeFailure = (what, text, data) => { const clear = !isUnclear(data, text); return [{ what, tone: clear ? 'crit' : 'warn', text }, { clear }] }
