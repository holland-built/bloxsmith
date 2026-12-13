import { rowColour } from './chartList.js'
import { printed } from './chartLayout.js'

export default function ShareBar({ label, data = [] }) {
  const row = data[0]
  if (!row || !Number.isFinite(row.value) || !Number.isFinite(row.total) || row.value < 0 || row.total < row.value) return null
  return <div className="chart-drawing chart-share" role="img" aria-label={`${label} chart`} aria-description={`${row.name}: ${printed(row.value)} of ${printed(row.total)}.`}>
    <div className="chart-share-track">
      {row.value > 0 && <i className="chart-share-fill" data-state={row.state} style={{ width: `${row.value / row.total * 100}%`, background: rowColour(row, 'shareBar') }} />}
    </div>
  </div>
}
