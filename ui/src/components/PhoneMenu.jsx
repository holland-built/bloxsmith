import { useEffect, useRef } from 'react'
import { ALL_PAGES, groupPage, noviceMenu, pagesUnder } from '../lib/navPages.js'
import { PAGE_NAMES } from '../lib/pageNames.js'
import { trapTab } from '../lib/focusTrap.js'
import Menu from './ax/Menu.jsx'
import { LastRead, RefreshControl } from './ConnStatus.jsx'
import { GROUP_ICONS, NavIcon } from './JobNav.jsx'
import './drawer.css'

// The same two menus as the side rail: five choices in Novice, with the way to
// the rest at the end, and every page in Advanced.
const menuGroups = ({ groups, tabs, tab, view, onPick, onAllPages }) => view === 'novice'
  ? [{ key: 'novice', items: [
      ...noviceMenu(groups, tabs).map((e) => ({ key: e.id, icon: <NavIcon name={e.icon} size={18} />, label: e.label, 'aria-label': e.label, description: e.hint, href: e.href, current: e.pageId === tab || (e.here(tab) && 'true'), onClick: onPick })),
      { key: 'all-pages', icon: <NavIcon name="menu" size={18} />, label: ALL_PAGES, onClick: onAllPages, hasCloseOnSelect: false },
    ] }]
  : groups.map(group => {
    const own = groupPage(group, tabs), pages = pagesUnder(group, tabs)
    return { ...group, key: group.id, icon: <NavIcon name={GROUP_ICONS[group.id]} size={18} />, href: own.href, current: own.id === tab && !pages.some(p => p.id === tab), onClick: onPick,
      items: pages.map(t => ({ key: t.id, label: t.label, heading: t.heading,
        href: t.href || `#${t.id}`, current: t.id === tab, onClick: onPick })) }
  })

// The drawer over the page on a phone, as dark as the side rail. What the phone
// header has no room for is at its foot, which stays outside role=menu: those
// are separate controls, not pages.
export default function PhoneMenu({ menuRef, anchor, onClose, onKeyDown, brand, onHelp, onSettings, settingsNote, ...menu }) {
  // This file can arrive after the press that opened the menu, so the menu takes
  // the keyboard itself. `view` too: All pages swaps the five choices for the
  // full list in place.
  useEffect(() => { menuRef.current?.querySelector('a[role="menuitem"]')?.focus() }, [menuRef, menu.view])
  // The page behind is covered, so Tab goes round inside the drawer.
  const drawer = useRef(null)
  return <div ref={drawer} className="contents" onKeyDownCapture={(e) => trapTab(e, drawer.current)}>
    <div className="drawer-shade" data-drawer-shade="" />
    <Menu ref={menuRef} label="All pages" anchor={anchor} onClose={onClose} onKeyDown={onKeyDown}
      className="drawer"
      data-novice-menu={menu.view === 'novice' ? '' : undefined}
      groups={menuGroups(menu)}
      header={<p className="drawer-brand" aria-hidden="true">{brand}Bloxsmith</p>}
      footer={<div className="frame-menu-foot">
        <div className="drawer-refresh"><LastRead /><RefreshControl /></div>
        {menu.tabs.some((t) => t.id === 'ai') && <a href="#ai" className="frame-foot-row" aria-current={menu.tab === 'ai' ? 'page' : undefined} onClick={menu.onPick}><NavIcon name="ask" size={18} />{PAGE_NAMES.ai}</a>}
        {onHelp && <button type="button" className="frame-foot-row" aria-label="Help for this page" aria-haspopup="dialog" onClick={onHelp}><NavIcon name="help" size={18} />Help</button>}
        <button type="button" className="frame-foot-row" aria-label="Open Settings" aria-description={settingsNote || undefined} aria-haspopup="dialog" onClick={onSettings}><NavIcon name="settings" size={18} />{settingsNote && <span aria-hidden="true" className="frame-dot" />}Settings</button>
      </div>} />
  </div>
}
