import { useEffect, useState } from 'react'
import SavedChart from './SavedChart.jsx'
import { loadSavedCharts } from '../lib/savedCharts.js'

// Kept apart from SavedChart.jsx so that file exports only components (fast
// refresh, and oxlint --deny-warnings in CI).

export function useSavedChartPanels(tab) {
  const [charts, setCharts] = useState([])
  useEffect(() => {
    let live = true
    loadSavedCharts(tab).then((c) => live && setCharts(c))
    return () => { live = false }
  }, [tab])
  // A failed refresh after a successful delete would also drop the other charts.
  const removed = id => setCharts(current => current.filter(c => c.id !== id))
  return charts.map((c) => <SavedChart key={c.id} panelId={`saved-${c.id}`} chart={c} onRemoved={removed} />)
}
