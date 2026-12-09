// The change reference a tenant may require on every live change (Settings,
// Write access). The last one typed is kept for this browser session, per
// tenant, so a run of changes under one ticket asks for it once. The server
// does the real check (go/internal/server/changeref.go); this only spares a
// round trip and tells the person what is wrong before Apply.

const RE = /^[A-Za-z0-9_-]{1,64}$/
export const validRef = (v) => RE.test(String(v || '').trim())

let tenant = ''
const listeners = new Set()
const notify = () => listeners.forEach((f) => f())

// One shared store: every box and every button reads the same value, so what a
// box shows is always what the next Apply sends (useSyncExternalStore).
export function subscribeRef(f) {
  listeners.add(f)
  return () => listeners.delete(f)
}

// Which tenant the remembered reference belongs to; set from /api/vault/write-target.
export function setRefTenant(id) {
  const next = id || ''
  if (next === tenant) return
  tenant = next
  notify()
}

const key = () => `bx:changeRef:${tenant}`

export function getRef() {
  try {
    return globalThis.sessionStorage?.getItem(key()) || ''
  } catch {
    return ''
  }
}

export function setRef(v) {
  try {
    globalThis.sessionStorage?.setItem(key(), v)
  } catch { /* a sandboxed frame: the box still works for this one change */ }
  notify()
}
