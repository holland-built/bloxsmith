import { useSyncExternalStore } from 'react'

// Which view the app is drawn in: "novice" (five plain menu choices) or
// "advanced" (every page in six groups). It changes what the menu shows and
// nothing else: the same pages, data, forms and permission checks in both.
//
// Kept in this browser, the same way as the theme and lib/purpose.js. A first
// visit starts in Novice. Someone who already used Bloxsmith here keeps the
// full menu they know, and is offered the simpler view once.

const STORAGE_KEY = 'bloxsmith.view'
export const VIEWS = ['novice', 'advanced']
export const DEFAULT_VIEW = 'novice'
// Any of these saved means this browser was used before the switch existed.
const USED_BEFORE = ['bloxsmith.nav.open', 'density', 'theme', 'purpose']

export function normalizeView(raw) {
  return VIEWS.includes(raw) ? raw : DEFAULT_VIEW
}

function save(view) {
  try {
    localStorage.setItem(STORAGE_KEY, view)
  } catch {
    // Unusable storage costs remembering it, not the change.
  }
}

function start() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved !== null) return { view: normalizeView(saved), offer: false }
    if (USED_BEFORE.some((key) => localStorage.getItem(key) !== null)) return { view: 'advanced', offer: true }
  } catch {
    return { view: DEFAULT_VIEW, offer: false }
  }
  // Saved now, because opening a menu group or picking a theme saves one of those
  // keys, and the next visit would take that for someone who used the app before.
  save(DEFAULT_VIEW)
  return { view: DEFAULT_VIEW, offer: false }
}

let { view: current, offer } = start()
const listeners = new Set()
const tell = () => { for (const l of listeners) l() }

export const getView = () => current
export const getOffer = () => offer

export function setView(next) {
  const view = normalizeView(next)
  const same = view === current && !offer
  current = view
  offer = false
  save(view)
  if (!same) tell()
}

let seen = false
/** The note is on screen, so the next visit must not show it again. A view
 *  another tab saved since this one opened is an answer, so it is taken up here
 *  and never written over. */
export function offerSeen() {
  if (!offer || seen) return
  seen = true
  let saved
  try {
    saved = localStorage.getItem(STORAGE_KEY)
  } catch {
    return
  }
  if (saved === null) return save(current)
  current = normalizeView(saved)
  offer = false
  tell()
}

export function subscribeView(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The current view, re-rendering the caller when it changes. */
export const useView = () => useSyncExternalStore(subscribeView, getView, getView)
export const useOffer = () => useSyncExternalStore(subscribeView, getOffer, getOffer)
