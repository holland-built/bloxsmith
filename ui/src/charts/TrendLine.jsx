import { chartType } from './chartList.js'
import { describeChartPoints, validRows } from './chartLayout.js'

export default function TrendLine({ label, data = [], unit }) {
  const rows = validRows(data)
  if (!rows.length) return null
  const height = chartType('trendLine').size
  const low = Math.min(...rows.map(row => row.value))
  const high = Math.max(...rows.map(row => row.value))
  const points = data.map((row, i) => Number.isFinite(row.value) ? {
    x: data.length === 1 ? 50 : i / (data.length - 1) * 100,
    y: high === low ? height / 2 : height - 4 - (row.value - low) / (high - low) * (height - 8),
  } : null)
  const path = points.map((point, i) => point ? `${points[i - 1] ? 'L' : 'M'}${point.x} ${point.y}` : '').filter(Boolean).join(' ')
  const latest = points.findLast(Boolean)
  return <div className="chart-drawing chart-trend" role="img" aria-label={`${label} chart`} aria-description={describeChartPoints(data, unit)}>
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {rows.length > 1 && <path d={path} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
    </svg>
    <i className="chart-trend-dot" aria-hidden="true" style={{ left: `${latest.x}%`, top: latest.y }} />
  </div>
}
