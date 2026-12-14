import { useEffect, useState } from 'react'
import { useApi } from './api.js'

// A shared read that never shows one Infoblox account's answer under the next.
// On a change everything read so far is left out and the read counts as loading
// until a later answer lands. Asking again is the shared refresh's job
// (noteTenant in api.js), so this sends nothing itself: mounting the panel
// afresh instead would ask a second time.
export function useAccountApi(url, options) {
  const api = useApi(url, options)
  const { data, error } = api
  const [before, setBefore] = useState(null)
  useEffect(() => {
    const changed = () => setBefore({ data, error })
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [data, error])
  if (!before || !url) return api
  const mine = data === before.data ? null : data
  const problem = error === before.error ? null : error
  return { ...api, data: mine, error: problem, loading: api.loading || (!mine && !problem) }
}
