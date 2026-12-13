import { useEffect } from 'react'
import { ALL_PAGES, navPages, noviceMenu } from '../lib/navPages.js'
import Menu from './ax/Menu.jsx'
import { RefreshControl } from './ConnStatus.jsx'

// The same two menus as the side rail: five choices in Novice, with the way to
// the rest at the end, and every page in Advanced.
const menuGroups = ({ groups, tabs, allTabs, tab, view, onPick, onAllPages }) => view === 'novice'
  ? [{ key: 'novice', items: [
      ...noviceMenu(groups, tabs).map((e) => ({ key: e.id, label: e.label, 'aria-label': e.label, description: e.hint, href: e.href, current: e.pageId === tab || (e.here(tab) && 'true'), onClick: onPick })),
      { key: 'all-pages', label: ALL_PAGES, onClick: onAllPages, hasCloseOnSelect: false },
    ] }]
  : groups.map(group => ({ ...group, key: group.id, current: group.id === tab, onClick: onPick,
      items: navPages(group, allTabs).map(t => ({ key: t.id, label: t.label, heading: t.heading,
        href: t.href || `#${t.id}`, current: t.id === tab, onClick: onPick })),
    }))

// The footer remains outside role=menu: refresh is a separate control.
export default function PhoneMenu({ menuRef, anchor, onClose, onKeyDown, ...menu }) {
  // This file can arrive after the press that opened the menu, so the menu takes
  // the keyboard itself. `view` too: All pages swaps the five choices for the
  // full list in place.
  useEffect(() => { menuRef.current?.querySelector('a[role="menuitem"]')?.focus() }, [menuRef, menu.view])
  return <Menu ref={menuRef} label="All pages" anchor={anchor} onClose={onClose} onKeyDown={onKeyDown}
    className="absolute left-0 top-full mt-2 z-50"
    data-novice-menu={menu.view === 'novice' ? '' : undefined}
    groups={menuGroups(menu)}
    footer={<div className="frame-menu-foot"><span>Automatic refresh</span><RefreshControl /></div>} />
}
