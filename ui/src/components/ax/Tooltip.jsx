import { lazy, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import { tipOptions, tooltipPosition } from './tooltipPosition.js'
import './Tooltip.css'

const AstryxTooltip = lazy(() => import('./TooltipLayer.jsx'))

// The tip's own surface: Astryx's layer, or the plain stand-in's popover.
const surfaceOf = body => body?.closest('[role="tooltip"]') ?? body

// True while the point is on the trigger, on the tip, or in the gap between
// them, so the pointer can rest anywhere on the way to the tip (WCAG 1.4.13).
function onTipOrTrigger(anchor, surface, x, y) {
  const within = r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  const a = anchor?.getBoundingClientRect()
  if (!a) return false
  if (within(a)) return true
  const s = surface?.getBoundingClientRect()
  if (!s?.width) return false
  if (within(s)) return true
  const left = Math.min(a.left, s.left)
  const right = Math.max(a.right, s.right)
  if (s.top >= a.bottom) return within({ left, right, top: a.bottom, bottom: s.top })
  if (s.bottom <= a.top) return within({ left, right, top: s.bottom, bottom: a.top })
  return false
}

// The trigger stays outside Suspense, and in the same place whether or not it
// has tip text: neither a download, a failed import nor a tip that comes and
// goes replaces its DOM, focus, or the page's event handlers.
export default function Tooltip({ tip, children, className = '', as: Tag = 'span', prefix = 'ov', ...rest }) {
  const anchor = useRef(null)
  const body = useRef(null)
  const stopTracking = useRef(null)
  const pressingTip = useRef(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  // Where this tip sits, read from data-tip-* attributes when it opens.
  const [place, setPlace] = useState(() => tipOptions(null))
  // null follows hover/focus; a tap pins it; Escape holds it closed.
  const [pinned, setPinned] = useState(null)
  const hasTip = !!tip
  const open = hasTip && (pinned === true || (pinned !== false && (hovered || focused)))
  const locate = () => setPlace(tipOptions(anchor.current))
  const untrack = () => { stopTracking.current?.(); stopTracking.current = null }
  const enter = () => { untrack(); locate(); setHovered(true) }
  const leave = event => {
    untrack()
    if (pinned === false) { setHovered(false); setPinned(null); return }
    // Leaving also ends an Escape hold, as leaving the trigger does above.
    const hide = () => { untrack(); setHovered(false); setPinned(p => (p === false ? null : p)) }
    const inside = (x, y) => onTipOrTrigger(anchor.current, surfaceOf(body.current), x, y)
    if (!inside(event.clientX, event.clientY)) { hide(); return }
    // Follow the pointer across the gap and over the tip; close once it is off both.
    const move = e => { if (e.pointerType !== 'touch' && !inside(e.clientX, e.clientY)) hide() }
    const out = e => { if (!e.relatedTarget) hide() }
    document.addEventListener('pointermove', move, true)
    document.addEventListener('pointerout', out, true)
    stopTracking.current = () => {
      document.removeEventListener('pointermove', move, true)
      document.removeEventListener('pointerout', out, true)
    }
  }
  useEffect(() => () => stopTracking.current?.(), [])
  useEffect(() => {
    if (!open) return
    const escape = event => {
      if (event.key !== 'Escape') return
      // A dialog that opened over the page covers this tip, so Escape is the dialog's.
      if (document.querySelector('[aria-modal="true"]') && !anchor.current?.closest('[aria-modal="true"]')) return
      event.preventDefault()
      event.stopPropagation()
      setPinned(false)
    }
    const outside = event => {
      const surface = surfaceOf(body.current)
      if (event.type === 'pointerdown' && surface?.contains(event.target)) { pressingTip.current = true; return }
      // Reading the surface can already have blurred the trigger. A later
      // press or focus elsewhere still ends that pinned tip.
      if (event.type === 'focusin' && event.target === document.body) return
      if (event.type === 'focusin' && pressingTip.current && event.target.contains(body.current)) return
      if (anchor.current?.contains(event.target) || surface?.contains(event.target)) return
      pressingTip.current = false
      setPinned(null)
    }
    const released = () => { pressingTip.current = false }
    document.addEventListener('keydown', escape, true)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('pointercancel', released, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('pointercancel', released, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [open])
  const content = <span ref={body} className="ax-tip-content"
    data-tip-narrow={place.narrow || undefined} data-tip-card={place.card || undefined}
    onClick={event => { event.stopPropagation(); pressingTip.current = false }}>{tip}</span>
  const triggerProps = hasTip ? {
    className: `${prefix}-tipwrap ${className}`, tabIndex: 0,
    'data-open': pinned === true || undefined, 'data-closed': pinned === false || undefined,
    // Only keyboard focus opens the tip, as :focus-visible did before: the
    // focus a click leaves behind must not reopen a tip the click closed.
    onFocus: event => { pressingTip.current = false; locate(); setFocused(event.currentTarget.matches(':focus-visible')) },
    onBlur: () => {
      setFocused(false)
      // A press on the tip (to read or select its text) moves focus off the
      // trigger. Pin the tip so it stays open; otherwise blur ends any pin.
      setPinned(pressingTip.current ? true : null)
    },
    onPointerEnter: event => { if (event.pointerType !== 'touch') enter() },
    onPointerLeave: event => { if (event.pointerType !== 'touch') leave(event) },
    onClick: () => { locate(); setPinned(p => p !== true) },
  } : { className }
  return <>
    <Tag ref={anchor} {...triggerProps} {...rest}>{children}</Tag>
    {hasTip && <ControlBoundary fallback={<PlainTooltip anchor={anchor} open={open} place={place}>{content}</PlainTooltip>}>
      <AstryxTooltip anchorRef={anchor} content={content} isOpen={open} place={place}
        onOpenChange={next => { if (!next && open) setPinned(false) }} />
    </ControlBoundary>}
  </>
}

function PlainTooltip({ anchor, open, place, children }) {
  const id = useId()
  const surface = useRef(null)
  useLayoutEffect(() => {
    const trigger = anchor.current
    const previous = trigger.getAttribute('aria-describedby')
    trigger.setAttribute('aria-describedby', [previous, id].filter(Boolean).join(' '))
    return () => {
      const remaining = (trigger.getAttribute('aria-describedby') || '').split(/\s+/).filter(value => value !== id).join(' ')
      if (remaining) trigger.setAttribute('aria-describedby', remaining)
      else trigger.removeAttribute('aria-describedby')
    }
  }, [anchor, id])
  useLayoutEffect(() => {
    const el = surface.current
    if (!open) { el.hidePopover(); return }
    el.showPopover()
    const position = () => {
      const box = anchor.current.getBoundingClientRect()
      const tip = el.getBoundingClientRect()
      const panelTop = anchor.current.closest('[data-panel-id]')?.getBoundingClientRect().top
      const { left, top } = tooltipPosition(box, tip, document.documentElement.clientWidth, innerHeight, panelTop, place)
      el.style.left = `${left}px`
      el.style.top = `${top}px`
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [anchor, open, place, children])
  return <span ref={surface} id={id} role="tooltip" popover="manual" className="ax-tip-plain">{children}</span>
}
