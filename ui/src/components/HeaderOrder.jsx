import { Children, useEffect, useLayoutEffect, useRef, useState } from 'react'

// On a phone Settings moves in beside Search, because the rest of the row is
// full. Tab follows the markup, so the parts are put in the markup in the order
// they read, instead of being moved with CSS order. The width is frame.css's own.
const PHONE = '(max-width: 767px)'
const ORDER = {
  phone: ['lead', 'find', 'settings', 'search', 'ask', 'updates', 'view', 'theme'],
  wide: ['lead', 'search', 'find', 'ask', 'updates', 'view', 'theme', 'settings'],
}
const widthNow = () => window.matchMedia(PHONE).matches ? 'phone' : 'wide'

/** The header's upper row. Each child carries a key from ORDER. */
export default function HeaderOrder({ children }) {
  const [width, setWidth] = useState(widthNow)
  // A browser drops focus from a part that is moved, so it is put back.
  const focused = useRef(null)
  useEffect(() => {
    const on = () => { focused.current = document.activeElement; setWidth(widthNow()) }
    const mq = window.matchMedia(PHONE)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  useLayoutEffect(() => {
    const el = focused.current
    focused.current = null
    if (el?.isConnected && document.activeElement === document.body) el.focus({ preventScroll: true })
  }, [width])
  // React writes a child's key "find" as ".$find".
  const at = (part) => ORDER[width].indexOf(part.key.slice(2))
  return Children.toArray(children).sort((a, b) => at(a) - at(b))
}
