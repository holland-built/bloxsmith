import { useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { keyLines } from '../lib/zoneSigning.js'

// Status is a per-zone read. Only ask for rows in view, never every zone
// in a large account. The detail pane and list share that read.
export default function ZoneKeys({ zone, compact = false }) {
  const ref = useRef(null)
  const [visible, setVisible] = useState(!compact)
  useEffect(() => {
    if (!compact) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [compact])
  return <span ref={ref} className="block text-copy text-muted">
    {visible ? <KeyStatus zone={zone} /> : 'Checking keys…'}
  </span>
}

function KeyStatus({ zone }) {
  const url = zone.id ? '/api/item/zone-keys?id=' + encodeURIComponent(zone.id) : null
  const feed = useApi(url, { poll: 60000, adoptIfFresherThan: 30000 })
  const lines = keyLines(zone, url ? feed : {})
  return <>
    {lines.map(line => <span className="block" key={line}>{line}</span>)}
  </>
}
