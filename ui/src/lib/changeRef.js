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

export const getRefTenant = () => tenant

const key = () => `bx:changeRef:${tenant}`

// The value lives in memory first, so it works where storage throws or is
// missing; sessionStorage only remembers it across a reload of this tab.
const mem = new Map()
// For tests: forget what was typed.
export const forgetRefs = () => mem.clear()

export function getRef() {
  const k = key()
  if (mem.has(k)) return mem.get(k)
  try {
    return globalThis.sessionStorage?.getItem(k) || ''
  } catch {
    return ''
  }
}

export function setRef(v) {
  const k = key()
  mem.set(k, v)
  try {
    globalThis.sessionStorage?.setItem(k, v)
  } catch { /* storage is off: the value stays in memory */ }
  notify()
}
