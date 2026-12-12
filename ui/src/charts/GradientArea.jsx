import { useChartWidth } from './useChartWidth.js'
import { useId } from 'react'
import { chartType, seriesColour } from './chartList.js'
import { axisNames, compact, describeChartPoints, printed, labelIndices, numberScale } from './chartLayout.js'
import { NoChartData, ChartLegend } from './ChartExtras.jsx'
import { Area, AreaChart, Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import { chartA11y } from '../lib/chartSummary.js'
import { AREA_HOVER, tipFit } from './hoverCursor.js'

// Filled and unfilled lines over time, loaded after the page by
// components/Chart.jsx. The gradient's id comes from useId because an SVG id
// belongs to the whole page: two charts sharing one would share a colour.
export default function GradientArea({ type, label, data = [], unit, tickFormat, series, firstColour }) {
  const id = useId()
  const { ref, width, measure } = useChartWidth()
  const spec = chartType(type)
  const lines = (series ?? [{ key: 'value', name: unit }]).map((line, i) => ({ ...line, color: seriesColour(i, firstColour) }))
  const hasData = data.some(row => lines.some(line => Number.isFinite(row[line.key])))
  const rows = data.map(row => ({ ...row, ...Object.fromEntries(lines.map(line => [line.key, Number.isFinite(row[line.key]) ? row[line.key] : undefined])) }))
  const name = value => String(tickFormat ? tickFormat(value) : value)
  const { domain, ticks } = numberScale(rows.flatMap(row => lines.map(line => row[line.key])))
  const axisWidth = Math.max(...ticks.map(value => measure(compact(value)))) + 10
  const axis = axisNames(rows.map(row => name(row.name)), width - axisWidth - 16, measure)
  const plain = type === 'line'
  const Plot = plain ? LineChart : AreaChart
  const Mark = plain ? Line : Area
  const summary = lines.map(line => describeChartPoints(rows.map(row => ({ name: name(row.name), value: row[line.key] })), line.name)).join(' ')
  const dot = line => {
    const selected = labelIndices(rows.map(row => ({ value: row[line.key] })), width - axisWidth - 16, measure, true, true, false)
    return ({ cx, cy, index }) => {
      if (!selected.includes(index) || !Number.isFinite(cy)) return <g key={index} />
      const text = compact(rows[index][line.key])
      const half = measure(text) / 2
      return <g key={index}><circle cx={cx} cy={cy} r={6} fill={line.color} stroke="var(--color-card)" strokeWidth={3} /><text className="chart-number-label" textAnchor="middle" x={Math.max(axisWidth + half, Math.min(width - half, cx))} y={cy - 13}>{text}</text></g>
    }
  }
  return <div ref={ref} className="chart-drawing" style={{ minWidth: 0, minHeight: spec.size }}>
    {lines.length > 1 && rows.length > 0 && <div style={{ marginBottom: 8 }}><ChartLegend items={lines} /></div>}
    {!hasData ? <NoChartData height={spec.size} label={label} text={spec.empty} /> : width > 0 && <ResponsiveContainer width="100%" height={spec.size}>
      <Plot data={rows} margin={{ top: 26, right: 12, left: 0, bottom: 0 }} {...chartA11y(label, summary)}>
        {!plain && <defs>{lines.map((line, i) => <linearGradient key={line.key} id={`${id}-${i}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={line.color} stopOpacity={i ? .35 : .55} /><stop offset="1" stopColor={line.color} stopOpacity={0} /></linearGradient>)}</defs>}
        <CartesianGrid stroke="var(--color-chart-grid)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="name" height={24} interval={axis.nameEvery - 1} tick={({ x, y, payload }) => {
          const text = axis.names[rows.findIndex(row => row.name === payload.value)] ?? name(payload.value)
          const half = measure(text) / 2
          return <text x={Math.max(axisWidth + half, Math.min(width - half - 6, x))} y={y + 6} textAnchor="middle" fill="var(--color-chart-tick)" className="recharts-cartesian-axis-tick-value chart-axis-label">{text}</text>
        }} axisLine={{ stroke: 'var(--color-chart-axis)' }} tickLine={false} />
        <YAxis width={axisWidth} domain={domain} ticks={ticks} minTickGap={1} tickFormatter={compact} tick={{ fill: 'var(--color-chart-tick)', className: 'text-note' }} axisLine={false} tickLine={false} />
        <Tooltip wrapperStyle={tipFit(width)} content={<ChartTip name={unit} names={series ? Object.fromEntries(lines.map(line => [line.key, line.name])) : undefined} valueFormat={printed} labelFormat={tickFormat} />} cursor={AREA_HOVER} />
        {lines.map((line, i) => <Mark key={line.key} type="linear" dataKey={line.key} stroke={line.color} strokeWidth={4} fill={plain ? 'none' : `url(#${id}-${i})`} fillOpacity={1} baseValue={0} dot={dot(line)} isAnimationActive={false} />)}
      </Plot>
    </ResponsiveContainer>}
  </div>
}
