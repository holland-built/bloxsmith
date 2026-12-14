import { useEffect, useRef, useState } from 'react'

// The threat events to show. The server answers 200 with availability "error"
// when Infoblox refuses them, and that keeps the last good reading, as a failed
// request does. A good reading never outlives its account.
export function useLastGood(feed) {
  const good = useRef(null)
  const [dropped, setDropped] = useState(null)
  if (feed.data?.availability === 'ok') good.current = feed.data
  else if (feed.data?.availability !== 'error') good.current = null
  useEffect(() => {
    const drop = () => setDropped(good.current)
    window.addEventListener('bx:tenant-changed', drop)
    return () => window.removeEventListener('bx:tenant-changed', drop)
  }, [])
  if (feed.data?.availability === 'ok') return feed.data
  return good.current === dropped ? null : good.current
}
