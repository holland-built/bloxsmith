import { lazy, useCallback, useRef } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import MenuContents from './MenuContents.jsx'
import './Menu.css'

const AstryxMenu = lazy(() => import('./MenuControl.jsx'))

function PlainItem({ icon, label, description, href, endContent, isDisabled, hasCloseOnSelect: _hasCloseOnSelect, ...props }) {
  const Tag = href ? 'a' : 'button'
  // A disabled entry stays focusable, as Astryx's does, so its reason is read out.
  return <Tag {...props} href={href} type={href ? undefined : 'button'} role="menuitem"
    aria-disabled={isDisabled ? 'true' : undefined} onClick={isDisabled ? undefined : props.onClick}>
    {icon}<span>{label}{description && <small>{description}</small>}</span>{endContent}
  </Tag>
}

// Position and dismissal stay with the caller. The anchor has no visible box;
// it lets DropdownMenu use its own viewport fitting without another trigger.
export default function Menu({ ref, label, groups, header, footer, onClose, anchor, onKeyDown, ...props }) {
  const host = useRef(null)
  const initialFocus = useRef(true)
  const onReady = useCallback(menu => {
    if (initialFocus.current) menu.querySelector('[role="menuitem"]')?.focus()
  }, [])
  const fallback = <div className="ax-menu-fallback ax-menu-surface" data-ax-menu-surface="">
    <div className="ax-menu" role="menu" aria-label={label} onKeyDown={onKeyDown}>
      {header}<MenuContents groups={groups} Item={PlainItem} />
    </div>
    {footer}
  </div>
  return <div {...props} ref={element => {
    host.current = element
    if (typeof ref === 'function') ref(element)
    else if (ref) ref.current = element
  }} className={`ax-menu-host ${props.className || ''}`} onKeyDown={event => event.stopPropagation()} onFocusCapture={() => { initialFocus.current = false }}
    onKeyDownCapture={event => {
      if (event.key === 'Tab') event.stopPropagation()
      if (props['data-item-menu'] && event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        const rows = [...event.currentTarget.querySelectorAll('[role="menuitem"]')]
        const index = rows.indexOf(document.activeElement)
        rows[(index + (event.shiftKey ? -1 : 1) + rows.length) % rows.length]?.focus()
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        anchor?.focus()
      }
    }}>
    <ControlBoundary fallback={fallback} focusRoot={host}>
      <AstryxMenu label={label} header={header} footer={footer} onClose={onClose} onReady={onReady}>
        {Item => <MenuContents groups={groups} Item={Item} />}
      </AstryxMenu>
    </ControlBoundary>
  </div>
}
