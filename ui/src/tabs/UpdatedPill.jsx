import { useMemo } from 'react'
import { formatTime } from '../lib/dates.js'

// Said on the title line only when a page's own read failed: "Couldn't refresh ·
// 11:02 PM". The time a page was last read is on the bottom line
// of every page. `api` is that read, from useApi, useData or useReportRun, whose
// `at` is when it was read; the time is the read's, never the clock's.
export default function UpdatedPill({ api, unavailable = 'Information is unavailable' }) {
  // A new payload object is a read that arrived; a re-render is not.
  const arrived = useMemo(() => (api.data ? new Date() : null), [api.data])
  const at = api.at === undefined ? arrived : api.at
  if (!api.error || api.loading) return null
  return <span role="status" className="text-copy text-warn" data-updated="">{at ? `Couldn't refresh · ${formatTime(at)}` : unavailable}</span>
}
