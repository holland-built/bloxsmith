import Tip from '../components/Tip.jsx'
import { NoChartData } from './ChartExtras.jsx'
import { chartType, rowColour } from './chartList.js'
import { describeChartPoints, printed, statePercentages, unitWord, validRows } from './chartLayout.js'

export default function StateRows({ type, label, data = [], unit }) {
  const rows = validRows(data)
  if (!rows.length) return <NoChartData height={chartType(type).size} label={label} />
  const negative = rows.some(row => row.value < 0)
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  const percentages = negative ? rows.map(() => null) : statePercentages(rows)
  return <div className="chart-drawing chart-state-rows" role="group" aria-label={`${label} chart`} aria-description={describeChartPoints(data, unit)}>
    {negative && <NoChartData height={72} text="Parts include negative values" />}
    <div className="chart-sideways-rows">{rows.map((row, i) => <Tip key={i} as="div" className="chart-sideways-row"
      tip={`${row.name}: ${printed(row.value)}${unit ? ` ${unitWord(row.value, unit)}` : ''}${negative ? '' : ` (${percentages[i]}%)`}`}>
      <div className="chart-sideways-heading"><span>{row.name}</span><strong>{printed(row.value)}</strong><span className="chart-state-percent">{percentages[i] === null ? '—' : `${percentages[i]}%`}</span></div>
      {!negative && <div className="chart-sideways-track" aria-hidden="true">
        {row.value > 0 && <i className="chart-sideways-mark" data-state={row.state} style={{ width: `${row.value / total * 100}%`, background: rowColour(row, type) }} />}
      </div>}
    </Tip>)}</div>
  </div>
}
