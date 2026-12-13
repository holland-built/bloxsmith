import { useState } from 'react'
import { SLOW_COLD_TIMEOUT_MS, useApi } from './api.js'

// The two reads of Cloud: planned vs built (tabs/CloudPlan.jsx), kept by the
// page so switching between Novice and Advanced does not send them again.
export function useCloudPlan(space) {
  const [round, setRound] = useState(0)
  const spaces = useApi('/api/ipam/cloud-plan/spaces', { coldMs: SLOW_COLD_TIMEOUT_MS })
  const report = useApi(space ? `/api/ipam/cloud-plan?space=${encodeURIComponent(space)}&round=${round}` : null, { coldMs: SLOW_COLD_TIMEOUT_MS })
  return { spaces, report, refresh: () => setRound((n) => n + 1) }
}
