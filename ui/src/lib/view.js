import { useSyncExternalStore } from 'react'

// How much of a page shows at once: "novice" (the first answer, with the other
// panels closed behind their names) or "advanced" (every panel open). The menu
// calls it "Show every panel". The same pages, data and forms either way.
//
// Kept in this browser, the same way as the theme. Everybody starts with the
// short page, also someone who had picked the full one in the old look.

const STORAGE_KEY = 'bloxsmith.panels'
export const VIEWS = ['novice', 'advanced']
export const DEFAULT_VIEW = 'novice'

export function normalizeView(raw) {
  return VIEWS.includes(raw) ? raw : DEFAULT_VIEW
}

function start() {
  try {
    return normalizeView(localStorage.getItem(STORAGE_KEY))
  } catch {
    return DEFAULT_VIEW
  }
}

let current = start()
const listeners = new Set()

export const getView = () => current

export function setView(next) {
  const view = normalizeView(next)
  try {
    localStorage.setItem(STORAGE_KEY, view)
  } catch {
    // Unusable storage costs remembering it, not the change.
  }
  if (view === current) return
  current = view
  for (const l of listeners) l()
}

export function subscribeView(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The current view, re-rendering the caller when it changes. */
export const useView = () => useSyncExternalStore(subscribeView, getView, getView)
