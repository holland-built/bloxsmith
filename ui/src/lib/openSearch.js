import { useSyncExternalStore } from 'react'

// Whether the Cmd+K search is open. It listens from the moment the app's file
// runs, so a press during the first paint, or before Palette.jsx has arrived,
// still opens it. What is typed and the Enter pressed while that file is on its
// way are kept here and handed over.
let search = null
const listeners = new Set()
const set = (next) => {
  search = next
  for (const l of listeners) l()
}
const subscribe = (l) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The header's Search button, the same as Cmd+K. */
export const openSearch = () => set({ opener: document.activeElement, text: '', enter: false })
export const closeSearch = () => search && set(null)
/** Closed without picking anything: the keyboard goes back to what opened it. */
export const leaveSearch = () => {
  const from = search?.opener
  closeSearch()
  from?.focus?.({ preventScroll: true })
}
export const useSearch = () => useSyncExternalStore(subscribe, () => search)

window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (search) leaveSearch()
    else openSearch()
  } else if (e.key === 'Escape' && search) leaveSearch()
})
