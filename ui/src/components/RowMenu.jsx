import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { dialogKeyDown } from '../lib/focusTrap.js'
import Menu from './ax/Menu.jsx'
import './RowMenu.css'

// One ••• button per table row that opens that row's actions (owner's pick,
// UX round 3, A 1: one menu per row in place of a column of links). Mouse,
// keyboard and touch all open it: Enter, Space or the down arrow open it with
// focus on the first entry; the arrows, Home and End move; Escape or a press
// outside closes it and puts focus back on the button.
//
// `items`: { key, label, href?, onClick?, disabled?, note? }. A disabled entry
// stays listed, greyed, with its reason under it, so a touch screen that has
// no hover still says why.
//
// Rendered into <body> with fixed position, under the button's right edge, so
// a table cell's overflow cannot clip it, and kept inside the window.
export default function RowMenu({ label, items, disabled = false, className = '' }) {
  const button = useRef(null)
  const [at, setAt] = useState(null)
  const open = () => {
    const r = button.current.getBoundingClientRect()
    setAt({ right: r.right, top: r.bottom + 4, bottom: r.top - 4 })
  }
  const close = (refocus = true) => {
    setAt(null)
    if (refocus) button.current?.focus()
  }
  return <>
    <button ref={button} type="button" className={`row-menu-btn ${className}`} data-row-menu=""
      aria-label={label} aria-haspopup="menu" aria-expanded={!!at} disabled={disabled}
      onClick={() => (at ? close() : open())}
      onKeyDown={(e) => { if (e.key === 'ArrowDown' && !at) { e.preventDefault(); open() } }}>
      <span aria-hidden="true">•••</span>
    </button>
    {at && <RowMenuList label={label} items={items} at={at} anchor={button.current} onClose={close} />}
  </>
}

function RowMenuList({ label, items, at, anchor, onClose }) {
  const ref = useRef(null)
  const [pos, setPos] = useState({ left: Math.max(8, at.right - 214), top: at.top })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = (el.querySelector('[data-ax-menu-surface], [popover]') || el).getBoundingClientRect()
    const left = Math.max(8, Math.min(at.right - r.width, window.innerWidth - r.width - 8))
    const top = at.top + r.height + 8 > window.innerHeight ? Math.max(8, at.bottom - r.height) : at.top
    setPos({ left, top })
  }, [at.right, at.top, at.bottom])

  useEffect(() => {
    ref.current?.querySelector('[role="menuitem"]:not([aria-disabled="true"])')?.focus()
  }, [])

  // A press anywhere else, the window changing size or the page changing closes it.
  useEffect(() => {
    const onDown = (e) => { if (!ref.current?.contains(e.target) && !anchor?.contains(e.target)) onClose(false) }
    const onMove = () => onClose(false)
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('resize', onMove)
    window.addEventListener('hashchange', onMove)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('resize', onMove)
      window.removeEventListener('hashchange', onMove)
    }
  }, [onClose, anchor])

  const onKeyDown = (e) => {
    e.stopPropagation()
    const rows = [...(ref.current?.querySelectorAll('[role="menuitem"]') ?? [])]
    const i = rows.indexOf(document.activeElement)
    const go = (n) => { e.preventDefault(); rows[(n + rows.length) % rows.length]?.focus() }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(rows.length - 1)
    else dialogKeyDown(e, ref.current, () => onClose())
  }

  return createPortal(
    <Menu ref={ref} label={label} anchor={anchor} onClose={() => onClose()} data-item-menu="row" data-row-menu-list=""
      onKeyDown={onKeyDown}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{ position: 'fixed', left: pos.left, top: pos.top }}
      className="z-50"
      groups={[{ key: 'actions', items: items.map((it) => ({
        key: it.key, 'data-action': it.key, label: it.label, description: it.note,
        href: it.disabled ? undefined : it.href, isDisabled: !!it.disabled,
        hasCloseOnSelect: true,
        onClick: it.disabled ? undefined : () => { onClose(!it.href); it.onClick?.() },
      })) }]}
    />,
    document.body,
  )
}
