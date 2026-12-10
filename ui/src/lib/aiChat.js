// The Ask AI chat, one per Infoblox account, kept for this browser tab so going
// to another page and back keeps it. Keyed by the id the server gives for where
// a change would land, `<connection>/<account>`: a name can be shared by two
// accounts, and a portal account switch moves the account without moving the
// connection.

const KEY = 'bx:ai-chat:'
// Before 2026-12-01 there was one chat for every account. Whose it was cannot
// be told, so it is dropped.
const OLD_KEY = 'bx:ai-chat'

/** The id of the account in use, or '' when that can't be told. */
export async function readAccount() {
  try {
    const r = await fetch('/api/vault/write-target', { cache: 'no-store' })
    const d = r.ok ? await r.json() : null
    return d && d.known === true && typeof d.tenant === 'string' ? d.tenant : ''
  } catch {
    return ''
  }
}

export function readChat(account) {
  try {
    sessionStorage.removeItem(OLD_KEY)
    const v = account ? JSON.parse(sessionStorage.getItem(KEY + account) || '[]') : []
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

export function saveChat(account, items) {
  if (!account) return
  try { sessionStorage.setItem(KEY + account, JSON.stringify(items.slice(-40))) } catch { /* storage full or off */ }
}

// Leave one line of space below the card; its title can wrap at any width.
export function fitChatHeight(viewport, top, bottom, controls = 0) {
  return Math.max(controls + 240, viewport - top - bottom - 16)
}
