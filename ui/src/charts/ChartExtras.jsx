import { ChartTip } from '../components/ui.jsx'
import { chartType } from './chartList.js'
import { formatNumber, validRows } from './chartLayout.js'
import { chartA11y, describePoints } from '../lib/chartSummary.js'

// The same eight shapes repeat on the slice and its 10px legend square. Unlike
// outside labels, patterns cannot collide when several slices are very small.
const SHAPES = ['M0 5h10', 'M5 0v10', 'M0 10 10 0', 'M0 0 10 10', 'M0 5h10M5 0v10', 'M0 0 10 10M0 10 10 0', 'M3 3h4v4H3Z', 'M5 1 9 5 5 9 1 5Z']
export function SeriesMark({ color, index }) {
  return <><rect width="10" height="10" fill={color} /><path d={SHAPES[index % SHAPES.length]} fill="none" stroke="var(--color-card)" strokeWidth="1.5" /></>
}

export function ChartLegend({ items, patterned = false, numbers = false }) {
  if (!numbers && items.length < 2) return null
  return <div className="chart-legend">{items.map((d, i) => <span key={d.name} style={numbers ? { maxWidth: '100%', alignItems: 'baseline' } : undefined}>
    {patterned ? <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" style={numbers ? { flex: 'none' } : undefined}><SeriesMark color={d.color} index={i} /></svg> : <i aria-hidden="true" style={{ background: d.color }} />}{numbers ? <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{d.name} <em className="not-italic text-muted tabular-nums">{formatNumber(d.value)}</em></span> : d.name}
  </span>)}</div>
}

export function NoChartData({ height = '100%', label, text = 'No data' }) {
  return <div className="chart-no-data" style={{ height }} role={label ? 'img' : undefined} aria-label={label ? `${label} chart: ${text}` : undefined}><i aria-hidden="true" />{text}</div>
}

export function ApprovedTip({ width, ...props }) {
  return <div style={{ maxWidth: width, overflowWrap: 'anywhere', whiteSpace: 'normal' }}><ChartTip {...props} /></div>
}

export function ChartNumber({ type, label, data, unit }) {
  const rows = validRows(data)
  const spec = chartType(type)
  if (!rows.length) return <NoChartData height={spec.size} label={label} text={spec.empty} />
  return <div role="img" aria-label={`${label} chart`} aria-description={describePoints(rows.map(row => ({ label: row.name, value: row.value })), unit)} className="flex flex-col items-center justify-center gap-1" style={{ height: spec.size }}>
    <strong className="text-figure font-semibold tabular-nums">{formatNumber(rows[0].value)}</strong>
    <span className="text-note text-muted text-center">{unit}</span>
  </div>
}

export function ChartTable({ type, label, data, unit }) {
  const rows = validRows(data)
  if (!rows.length) return <NoChartData height={chartType(type).size} label={label} text={chartType(type).empty} />
  const a11y = chartA11y(label, describePoints(rows.map(row => ({ label: row.name, value: row.value })), unit))
  return <table aria-label={a11y['aria-label']} aria-description={a11y.desc} className="w-full text-copy">
    <thead><tr><th scope="col" className="text-left text-muted font-semibold py-1">Name</th><th scope="col" className="text-right text-muted font-semibold py-1 pl-3">{unit}</th></tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i} className="border-t border-line">
      <th scope="row" className="text-left font-normal py-1" style={{ overflowWrap: 'anywhere' }}>{row.name}</th><td className="text-right py-1 pl-3 tabular-nums whitespace-nowrap">{formatNumber(row.value)}</td>
    </tr>)}</tbody>
  </table>
}
