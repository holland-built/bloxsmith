import { useSyncExternalStore } from 'react'

// How many problems Overview lists, for the count beside Overview in the side
// menu. null until Overview has finished checking, and again after an account
// switch, so the menu never shows a number nobody worked out.
let count = null
const listeners = new Set()
const tell = () => listeners.forEach((l) => l())

export function setProblemCount(n) {
  const next = Number.isFinite(n) ? n : null
  if (next === count) return
  count = next
  tell()
}

if (typeof window !== 'undefined') window.addEventListener('bx:tenant-changed', () => setProblemCount(null))

const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l) }
export const useProblemCount = () => useSyncExternalStore(subscribe, () => count, () => null)
