import { chartType, rowColour, shapeLimits } from './chartList.js'
import { compact, describeChartPoints, printed, ringRows } from './chartLayout.js'
import { tipFit } from './hoverCursor.js'
import { useTheme } from '../lib/theme.jsx'
import { useId } from 'react'
import { NoChartData, SeriesMark, ChartLegend } from './ChartExtras.jsx'
import { Cell, PieChart, Pie, Tooltip } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import { chartA11y } from '../lib/chartSummary.js'

// The optional ring in Build a chart. State charts use SplitBar instead.
export default function StatusDonut({ type, label, data = [], unit, firstColour }) {
  const id = useId()
  const { effective } = useTheme()
  const spec = chartType(type)
  const rows = ringRows(data).map((row, i, all) => ({ name: row.name, value: row.value, color: rowColour(row, type, all.slice(0, i).filter(r => r.name !== 'Other').length, firstColour) }))
  const patterned = rows.length > shapeLimits[effective]
  if (!rows.length) return <NoChartData height={spec.size} label={label} text={spec.empty} />
  const sum = rows.reduce((value, row) => value + row.value, 0)
  const negative = data.some(row => row.value < 0)
  const summary = describeChartPoints(data, unit)
  return <div className="chart-drawing">
    <div style={{ marginBottom: 14 }}><ChartLegend items={rows} patterned={patterned} numbers /></div>
    {negative ? <NoChartData height={spec.size} label={label} text="Parts include negative values" /> : <div style={{ width: spec.size, maxWidth: '100%', height: spec.size, position: 'relative', marginInline: 'auto' }}>
      <PieChart width={spec.size} height={spec.size} {...chartA11y(label, summary)}>
        {patterned && <defs>{rows.map((row, i) => <pattern key={i} id={`${id}-${i}`} width="10" height="10" patternUnits="userSpaceOnUse"><SeriesMark color={row.color} index={i} /></pattern>)}</defs>}
        {sum === 0 && <circle cx={spec.size / 2} cy={spec.size / 2} r={spec.size * 0.39} fill="none" stroke="var(--color-chart-no-data)" strokeWidth={spec.size * 0.2} />}
        <Pie data={rows} dataKey="value" cx="50%" cy="50%" innerRadius={spec.size * 0.29} outerRadius={spec.size * 0.49} startAngle={90} endAngle={-270} stroke="var(--color-card)" strokeWidth={rows.length > 1 ? 3 : 0} isAnimationActive={false}>
          {rows.map((row, i) => <Cell key={i} fill={patterned ? `url(#${id}-${i})` : row.color} />)}
        </Pie>
        <Tooltip wrapperStyle={tipFit(spec.size)} content={<ChartTip name={unit} valueFormat={printed} labelFormat={(_label, payload) => payload?.[0]?.name ?? ''} />} position={{ y: spec.size * 0.75 }} allowEscapeViewBox={{ x: false, y: true }} />
      </PieChart>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none" aria-label={`${printed(sum)} ${unit ?? ''}`}>
        <strong className="chart-ring-number">{compact(sum)}</strong>
        <span className="text-note text-muted text-center" style={{ maxWidth: spec.size * 0.55, overflowWrap: 'anywhere' }}>{unit}</span>
      </div>
    </div>}
  </div>
}
