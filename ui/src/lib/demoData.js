import { useEffect } from 'react'
import { useApi } from './api.js'

// The person's demo data (GET /api/demo-data), read only in demo mode. Setup
// and Remove say when they changed it, so the examples on Automate and the
// rows in Settings and Finish setting up all read it again.

const CHANGED = 'bx:demo-data'

export function demoDataChanged() {
  window.dispatchEvent(new Event(CHANGED))
}

/** { data, error, loading, refetch } for /api/demo-data, or nothing read when off. */
export function useDemoData(on = true) {
  const api = useApi(on ? '/api/demo-data' : null)
  const { refetch } = api
  useEffect(() => {
    if (!on) return undefined
    const again = () => refetch()
    window.addEventListener(CHANGED, again)
    return () => window.removeEventListener(CHANGED, again)
  }, [on, refetch])
  // A failed read is told apart from "not set up": it says why, and offers nothing to run.
  const data = api.error && !api.data ? { ok: false, error: api.error.message || String(api.error) } : api.data
  return { ...api, data }
}
