import { lazy, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import { tooltipPosition } from './tooltipPosition.js'
import './Tooltip.css'

const AstryxTooltip = lazy(() => import('./TooltipLayer.jsx'))

// The trigger stays outside Suspense: neither a download nor a failed import
// replaces its DOM, focus, or the page's event handlers.
export default function Tooltip({ tip, children, className = '', as: Tag = 'span', prefix = 'ov', ...rest }) {
  const anchor = useRef(null)
  const body = useRef(null)
  const hideTimer = useRef(null)
  const pressingTip = useRef(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  // null follows hover/focus; a tap pins it; Escape holds it closed.
  const [pinned, setPinned] = useState(null)
  const open = pinned === true || (pinned !== false && (hovered || focused))
  const enter = () => { clearTimeout(hideTimer.current); setHovered(true) }
  const leave = () => {
    clearTimeout(hideTimer.current)
    if (pinned === false) { setHovered(false); setPinned(null); return }
    // Give the pointer time to cross the gap and select the tooltip text.
    hideTimer.current = setTimeout(() => setHovered(false), 100)
  }
  useEffect(() => () => clearTimeout(hideTimer.current), [])
  useEffect(() => {
    if (!tip || !open) return
    const escape = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setPinned(false)
    }
    const outside = event => {
      // Reading the surface can already have blurred the trigger. A later
      // press or focus elsewhere still ends that pinned tip.
      if (event.type === 'focusin' && event.target === document.body) return
      if (event.type === 'focusin' && pressingTip.current && event.target.contains(body.current)) return
      if (anchor.current?.contains(event.target) || body.current?.contains(event.target)) return
      pressingTip.current = false
      setPinned(null)
    }
    document.addEventListener('keydown', escape, true)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [tip, open])
  if (!tip) return <Tag className={className} {...rest}>{children}</Tag>
  const content = <span ref={body} className="ax-tip-content"
    onPointerEnter={event => { if (event.pointerType !== 'touch') enter() }}
    onPointerLeave={event => { if (event.pointerType !== 'touch') leave() }}
    onPointerDown={() => { pressingTip.current = true }}
    onPointerCancel={() => { pressingTip.current = false }}
    onClick={event => { event.stopPropagation(); pressingTip.current = false }}>{tip}</span>
  return <>
    <Tag ref={anchor} className={`${prefix}-tipwrap ${className}`} tabIndex={0}
      data-open={pinned === true || undefined} data-closed={pinned === false || undefined}
      onFocus={() => { pressingTip.current = false; setFocused(true) }}
      onBlur={() => {
        setFocused(false)
        // The separate surface can take focus on touch. Keep a tapped tip
        // pinned while its text is being read or selected.
        if (!pressingTip.current) setPinned(null)
      }}
      onPointerEnter={event => { if (event.pointerType !== 'touch') enter() }}
      onPointerLeave={event => { if (event.pointerType !== 'touch') leave() }}
      onClick={() => setPinned(p => p !== true)} {...rest}>{children}</Tag>
    <ControlBoundary fallback={<PlainTooltip anchor={anchor} open={open}>{content}</PlainTooltip>}>
      <AstryxTooltip anchorRef={anchor} content={content} isOpen={open}
        onOpenChange={next => { if (!next && open) setPinned(false) }} />
    </ControlBoundary>
  </>
}

function PlainTooltip({ anchor, open, children }) {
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
      const { left, top } = tooltipPosition(box, tip, innerWidth, innerHeight, panelTop)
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
  }, [anchor, open, children])
  return <span ref={surface} id={id} role="tooltip" popover="manual" className="ax-tip-plain">{children}</span>
}
