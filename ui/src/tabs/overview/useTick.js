import { useEffect, useState } from 'react'

/** Draws again every 15 seconds. A read with the same answer changes no data, so its new time needs this to show. */
export function useTick() {
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 15000)
    return () => clearInterval(id)
  }, [])
}
