import { NoChartData, ChartLegend } from './ChartExtras.jsx'
import { Area, AreaChart, Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import { chartA11y, describePoints } from '../lib/chartSummary.js'
import { AREA_HOVER } from './hoverCursor.js'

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
export default function GradientArea({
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
