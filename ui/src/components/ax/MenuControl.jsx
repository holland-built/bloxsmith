import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DropdownMenu, DropdownMenuItem, DropdownMenuContext, useDropdownMenuContext } from '@astryxdesign/core/DropdownMenu'

function CompactItems({ children }) {
  const context = useDropdownMenuContext()
  return <DropdownMenuContext value={{ ...context, menuSize: 'sm' }}>{children(Item)}</DropdownMenuContext>
}

function Item(props) {
  // These menus already let Tab walk every link. Keep that path alongside
  // Astryx's arrow navigation (its default rows are removed from Tab order).
  return <DropdownMenuItem {...props} ref={element => { if (element) element.tabIndex = 0 }} />
}

function MenuFooter({ children, onReady }) {
  const marker = useRef(null)
  const [surface, setSurface] = useState(null)
  useLayoutEffect(() => {
    const menu = marker.current.closest('[role="menu"]')
    menu.tabIndex = -1
    setSurface(menu.closest('.astryx-popover'))
    queueMicrotask(() => { if (menu.isConnected) onReady(menu) })
  }, [onReady])
  // DropdownMenu's footer prop turns the surface into a modal dialog. These
  // menus are nonmodal; keep refresh/status beside the menu in its surface.
  return <><span hidden ref={marker} />{surface && createPortal(children, surface)}</>
}

export default function MenuControl({ label, children, header, footer, onClose, onReady }) {
  return <DropdownMenu isMenuOpen onOpenChange={open => { if (!open) onClose() }}
    presentation="popover" aria-label={label}
    menuWidth="max-content" menuMaxHeight={window.innerHeight - 132}
    renderTrigger={({ ref }) => <span ref={ref} aria-hidden="true" className="ax-menu-anchor" />}
    className="ax-menu">
    {header}<CompactItems>{children}</CompactItems><MenuFooter onReady={onReady}>{footer}</MenuFooter>
  </DropdownMenu>
}
