import { useEffect, useRef } from 'react'
import { FOCUS_RING } from './ui.jsx'

// A long list stops at a set height and scrolls inside (owner, 2026-12-11:
// lists should be "a certain size and then a scroll in that"). The height comes
// in as a Tailwind class, max-h-[420px] by default and max-h-[320px] in small
// panels, so every row stays reachable without the page growing forever.
//
// Like DataTable's box, it becomes a keyboard stop only while its content
// overflows, so arrow keys can scroll it without a mouse. A box that fits is
// left alone: a stop that scrolls nothing is one more Tab press. Printed, the
// box lets go of its height so paper shows every row.
//
// The observer watches the box and its children. Rows arriving, a group
// opening, or a narrower window wrapping text all resize a child, so all of
// them arrive here. Children are re-observed after each render because a list
// can swap its child element; observing an element twice is a no-op.
export default function ScrollBox({ label, className = 'max-h-[420px]', children, ...rest }) {
  const ref = useRef(null)
  const observer = useRef(null)

  useEffect(() => {
    const box = ref.current
    if (!box || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => {
      if (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1) {
        box.tabIndex = 0
        box.setAttribute('role', 'group')
        box.setAttribute('aria-label', label)
        // Hold the wheel only along an axis that has something to scroll; a
        // short list that is only too wide lets the page keep scrolling down.
        box.style.overscrollBehaviorY = box.scrollHeight > box.clientHeight + 1 ? 'contain' : ''
        box.style.overscrollBehaviorX = box.scrollWidth > box.clientWidth + 1 ? 'contain' : ''
      } else {
        box.removeAttribute('tabindex')
        box.removeAttribute('role')
        box.removeAttribute('aria-label')
        box.style.overscrollBehaviorY = ''
        box.style.overscrollBehaviorX = ''
      }
    })
    ro.observe(box)
    observer.current = ro
    return () => { ro.disconnect(); observer.current = null }
  }, [label])

  useEffect(() => {
    const box = ref.current
    if (!box || !observer.current) return
    for (const child of box.children) observer.current.observe(child)
  })

  return (
    <div ref={ref} data-scroll-box="" className={`overflow-auto outline-none print:max-h-none print:overflow-visible ${FOCUS_RING} ${className}`} {...rest}>
      {children}
    </div>
  )
}
