import { createContext } from 'react'

// Where a page's title and its title-line controls are drawn (owner's pick,
// UX round 3, B 1: the title sits in the top bar on every page).
// TitleSlot: the top bar's title place (App.jsx). TabsEndSlot: the right end
// of the page's tab row (PageTabs.jsx), where a search box such as Find a
// change goes, so it lands in the same place on every page with tabs.
export const TitleSlot = createContext(null)
export const TabsEndSlot = createContext(null)
