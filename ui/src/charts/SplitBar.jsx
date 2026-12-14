import Tip from '../components/Tip.jsx'
import { NoChartData } from './ChartExtras.jsx'
import { chartType, rowColour } from './chartList.js'
import { describeChartPoints, printed, splitWidths, statePercentages, unitWord, validRows } from './chartLayout.js'
import { useChartWidth } from './useChartWidth.js'

// State rings now use this same drawing. Normal text keeps the values readable
// when printing or when the system replaces the chart's colours.
export default function SplitBar({ type, label, data = [], unit, total, totalLabel }) {
  const { ref, width } = useChartWidth()
  const rows = validRows(data)
  const negative = rows.some(row => row.value < 0)
  const sum = rows.reduce((value, row) => value + row.value, 0)
  const widths = negative ? [] : splitWidths(rows.map(row => row.value), width)
  const percentages = negative ? rows.map(() => null) : statePercentages(rows)
  return <div ref={ref} className="chart-drawing chart-split" role="group" aria-label={`${label} chart`} aria-description={describeChartPoints(data, unit)}>
    {!rows.length ? <NoChartData height={chartType(type).size} label={label} /> : <>
      {Number.isFinite(total) && <span className="sr-only">{printed(total)} {totalLabel ?? unit}</span>}
      {negative ? <NoChartData height={72} text="Parts include negative values" /> : <div className="chart-split-track">
        {width > 0 && rows.map((row, i) => widths[i] > 0 && <Tip key={i} className="chart-split-part" data-state={row.state} data-unfinished={row.unfinished || undefined} style={{ width: widths[i], background: row.unfinished ? 'transparent' : rowColour(row, 'splitBar'), ...(row.unfinished && { borderColor: rowColour(row, 'splitBar') }) }} tip={`${row.name}${row.unfinished ? ' so far' : ''}: ${printed(row.value)}${unit ? ` ${unitWord(row.value, unit)}` : ''} (${percentages[i]}%)`} aria-label={`${row.name}: ${printed(row.value)}`} />)}
        {sum === 0 && <span className="chart-split-zero">0 {unit}</span>}
      </div>}
      <div className="chart-split-key">{rows.map((row, i) => <div key={i} className="chart-split-item" style={{ borderTopColor: rowColour(row, 'splitBar') }}>
        <strong>{printed(row.value)}</strong><span>{row.name}</span><span className="text-muted">{percentages[i] === null ? '—' : `${percentages[i]}%`}</span>
      </div>)}</div>
    </>}
  </div>
}
