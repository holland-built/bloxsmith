import { Children, useEffect, useLayoutEffect, useRef, useState } from 'react'

// The header wraps into two rows on a narrow window, and Tab has to follow the
// rows as they read. Tab follows the markup, so the parts are put in the markup
// in the order frame.css lays them out, instead of being moved with CSS order.
// The widths are frame.css's own.
const PHONE = '(max-width: 767px)'
const MIDDLE = '(min-width: 768px) and (max-width: 1100px)'
const ORDER = {
  phone: ['lead', 'search', 'find', 'ask', 'tools', 'account', 'view'],
  middle: ['lead', 'account', 'view', 'tools', 'search', 'find', 'ask'],
  wide: ['lead', 'account', 'search', 'find', 'ask', 'view', 'tools'],
}
const widthNow = () => window.matchMedia(PHONE).matches ? 'phone' : window.matchMedia(MIDDLE).matches ? 'middle' : 'wide'

/** Each child carries a key from ORDER. */
export default function HeaderOrder({ children }) {
  const [width, setWidth] = useState(widthNow)
  // A browser drops focus from a part that is moved, so it is put back.
  const focused = useRef(null)
  useEffect(() => {
    const on = () => { focused.current = document.activeElement; setWidth(widthNow()) }
    const queries = [PHONE, MIDDLE].map((q) => window.matchMedia(q))
    queries.forEach((mq) => mq.addEventListener('change', on))
    return () => queries.forEach((mq) => mq.removeEventListener('change', on))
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
