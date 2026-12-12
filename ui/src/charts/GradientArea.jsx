import { useChartWidth } from './useChartWidth.js'
import { useId } from 'react'
import { chartType, seriesColour } from './chartList.js'
import { compact, numberScale } from './chartLayout.js'
import { NoChartData, ChartLegend } from './ChartExtras.jsx'
import { Area, AreaChart, Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import { chartA11y, describePoints } from '../lib/chartSummary.js'
import { AREA_HOVER, tipFit } from './hoverCursor.js'

// The gradient-filled area chart Dns draws twice — queries per second, and
// query volume by day — in its own module so recharts stays off that tab's
// critical path. See charts/HostStatusDonut.jsx for the measurement.
//
// `gradientId` IS A REQUIRED PROP AND NOT A DETAIL. The <linearGradient> is
// referenced by `fill="url(#id)"`, and an SVG id is document-global. Both of
// this tab's charts can be on screen at once, so a hardcoded id here would have
// the second chart paint itself with the first one's colour. The two callers
// keep the ids they already had (`qpsFill`, `volFill`).
//
// The colour arrives as a prop rather than being read from the theme context,
// so this lazily-loaded chunk can render the moment it lands instead of waiting
// on a provider. Axis styling reads the CSS custom properties directly, which
// is the same value `useThemeColors()` resolves (lib/theme.jsx:77-78) by a
// shorter route, and follows a theme switch without a re-render.
export default function GradientArea(props) {
  return props.type ? <ApprovedTrend {...props} /> : <LegacyGradientArea {...props} />
}

// Old-prop compatibility path; remove after the remaining pages move to Chart.
function LegacyGradientArea({
  label,
  data,
  color,
  gradientId,
  unit,
  height = 200,
  tickFormat,
  yDomain,
  plainLine = false,
  series,
}) {
  const lines = series ?? [{ key: 'value', name: unit, color }]
  if (!data?.some(d => lines.some(s => Number.isFinite(d[s.key])))) return <NoChartData height={height} />
  const summary = lines.map(s => describePoints(
    data.map(d => ({ label: tickFormat ? tickFormat(d.label) : d.label, value: d[s.key] })), s.name,
  )).join(' ')
  const Plot = plainLine ? LineChart : AreaChart
  const Mark = plainLine ? Line : Area
  return (
    <>
    {series && <ChartLegend items={lines.map(s => ({ name: s.name, color: s.color }))} />}
    <ResponsiveContainer width="100%" height={height}>
      <Plot data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} {...chartA11y(label, summary)}>
        {!plainLine && <defs>
          {lines.map((s, i) => <linearGradient key={s.key} id={`${gradientId}-${i}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={s.color} stopOpacity={0.35} />
            <stop offset="100%" stopColor={s.color} stopOpacity={0} />
          </linearGradient>)}
        </defs>}
        <CartesianGrid stroke="var(--color-chart-grid)" strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="label"
          tickFormatter={tickFormat}
          tick={{ fill: 'var(--color-chart-tick)', className: 'text-note' }}
          axisLine={{ stroke: 'var(--color-chart-axis)' }}
          tickLine={false}
          minTickGap={40}
        />
        <YAxis hide domain={yDomain} />
        <Tooltip content={<ChartTip name={unit} names={series ? Object.fromEntries(lines.map(s => [s.key, s.name])) : undefined} />} cursor={AREA_HOVER} />
        {lines.map((s, i) => <Mark key={s.key} type="monotone" dataKey={s.key} stroke={s.color} strokeWidth={1.8} fill={plainLine ? 'none' : `url(#${gradientId}-${i})`} dot={plainLine ? { r: 2 } : undefined} isAnimationActive={false} />)}
      </Plot>
    </ResponsiveContainer>
    </>
  )
}


function ApprovedTrend({ type, label, data = [], unit, tickFormat, series, firstColour }) {
  const id = useId()
  const { ref, width, measure } = useChartWidth()
  const spec = chartType(type)
  const lines = (series ?? [{ key: 'value', name: unit }]).map((line, i) => ({ ...line, color: seriesColour(i, firstColour) }))
  const rows = data.filter(row => lines.some(line => Number.isFinite(row[line.key])))
  const name = value => String(tickFormat ? tickFormat(value) : value)
  const { domain, ticks } = numberScale(rows.flatMap(row => lines.map(line => row[line.key])))
  const axisWidth = Math.max(...ticks.map(value => measure(compact(value)))) + 10
  const every = Math.max(1, Math.ceil((Math.max(0, ...rows.map(row => measure(name(row.name)))) + 30) / ((width - axisWidth) / Math.max(1, rows.length))))
  const plain = type === 'line'
  const Plot = plain ? LineChart : AreaChart
  const Mark = plain ? Line : Area
  const summary = lines.map(line => describePoints(rows.map(row => ({ label: name(row.name), value: row[line.key] })), line.name)).join(' ')
  const dot = color => ({ cx, cy, index }) => index === rows.length - 1 && Number.isFinite(cy) ? <circle key={index} cx={cx} cy={cy} r={4} fill={color} stroke="var(--color-card)" strokeWidth={2} /> : <g key={index} />
  return <div ref={ref} style={{ minWidth: 0, minHeight: spec.size }}>
    {lines.length > 1 && rows.length > 0 && <div style={{ marginBottom: 8 }}><ChartLegend items={lines} /></div>}
    {!rows.length ? <NoChartData height={spec.size} label={label} text={spec.empty} /> : width > 0 && <ResponsiveContainer width="100%" height={spec.size}>
      <Plot data={rows} margin={{ top: 10, right: 4, left: 0, bottom: 0 }} {...chartA11y(label, summary)}>
        {!plain && <defs>{lines.map((line, i) => <linearGradient key={line.key} id={`${id}-${i}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={line.color} stopOpacity={0.3} /><stop offset="1" stopColor={line.color} stopOpacity={0} /></linearGradient>)}</defs>}
        <CartesianGrid stroke="var(--color-chart-grid)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="name" height={22} interval={every - 1} tick={({ x, y, payload }) => {
          const text = name(payload.value)
          const half = measure(text) / 2
          return <text x={Math.max(axisWidth + half, Math.min(width - half - 6, x))} y={y + 6} textAnchor="middle" fill="var(--color-chart-tick)" className="recharts-cartesian-axis-tick-value text-note">{text}</text>
        }} axisLine={{ stroke: 'var(--color-chart-axis)' }} tickLine={false} />
        <YAxis width={axisWidth} domain={domain} ticks={ticks} tickFormatter={compact} tick={{ fill: 'var(--color-chart-tick)', className: 'text-note' }} axisLine={false} tickLine={false} />
        <Tooltip wrapperStyle={tipFit(width)} content={<ChartTip name={unit} names={series ? Object.fromEntries(lines.map(line => [line.key, line.name])) : undefined} labelFormat={tickFormat} />} cursor={AREA_HOVER} />
        {lines.map((line, i) => <Mark key={line.key} type="linear" dataKey={line.key} stroke={line.color} strokeWidth={2} fill={plain ? 'none' : `url(#${id}-${i})`} fillOpacity={1} baseValue={0} dot={dot(line.color)} isAnimationActive={false} />)}
      </Plot>
    </ResponsiveContainer>}
  </div>
}
