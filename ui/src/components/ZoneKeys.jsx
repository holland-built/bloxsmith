import { useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { useLastGood } from '../lib/useKept.js'
import { keyLines } from '../lib/zoneSigning.js'

// Status is a per-zone read. Only ask for rows in view, never every zone
// in a large account. The detail pane and list share that read.
export default function ZoneKeys({ zone, compact = false }) {
  const ref = useRef(null)
  const [visible, setVisible] = useState(compact ? null : true)
  useEffect(() => {
    if (!compact) return
    const observer = new IntersectionObserver(entries => {
      // Once seen, keep the lines in place while the row is off screen.
      const shown = entries.at(-1).isIntersecting
      setVisible(was => !shown && was === null ? null : shown)
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [compact])
  return <span ref={ref} className="block text-copy text-muted">
    {visible === null ? 'Checking keys…' : <KeyStatus zone={zone} visible={visible} />}
  </span>
}

function KeyStatus({ zone, visible }) {
  const url = visible && zone.id ? '/api/item/zone-keys?id=' + encodeURIComponent(zone.id) : null
  const feed = useApi(url, { poll: 60000, adoptIfFresherThan: 30000 })
  const { value } = useLastGood(feed, visible && !feed.loading, { scope: zone.id })
  const lines = keyLines(zone, zone.id ? value : {})
  return <>
    {lines.map(line => <span className="block" key={line}>{line}</span>)}
  </>
}
