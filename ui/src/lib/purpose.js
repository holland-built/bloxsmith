import { useSyncExternalStore } from 'react'
import { useGroups } from './groups.js'

// What this Bloxsmith is for, asked in Finish setting up and in Settings:
// "network" (My real network) or "demo" (Demos and practice). Demo adds a demo
// space named after the person and examples on Automate's jobs.
//
// Kept in this browser, the same way as the theme and the spacing
// (lib/density.js): the server has no general place for app settings, and this
// one only changes what the pages show. An install that never answered, and
// storage that cannot be read, are on My real network, so nothing appears that
// nobody asked for.

const STORAGE_KEY = 'purpose'
export const PURPOSES = ['network', 'demo']
export const PURPOSE_NAMES = { network: 'My real network', demo: 'Demos and practice' }
export const DEFAULT_PURPOSE = 'network'

export function normalizePurpose(raw) {
  return PURPOSES.includes(raw) ? raw : DEFAULT_PURPOSE
}

function readStored() {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

let current = normalizePurpose(readStored())
const listeners = new Set()

export function getPurpose() {
  return current
}

export function setPurpose(next) {
  const purpose = normalizePurpose(next)
  if (purpose === current) return
  current = purpose
  try {
    localStorage.setItem(STORAGE_KEY, purpose)
  } catch {
    // Unusable storage costs remembering it, not the change.
  }
  for (const l of listeners) l()
}

export function subscribePurpose(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The current purpose, re-rendering the caller when it changes. */
export function usePurpose() {
  const picked = useSyncExternalStore(subscribePurpose, getPurpose, getPurpose)
  // Demo data and examples are part of the Demo switch.
  return useGroups().demos ? picked : DEFAULT_PURPOSE
}
