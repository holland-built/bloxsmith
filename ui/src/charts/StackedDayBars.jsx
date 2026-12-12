import { ApprovedBars } from './CategoryBars.jsx'
import { NoChartData, ChartLegend } from './ChartExtras.jsx'
import { useThemeColors } from '../lib/theme.jsx'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import { chartA11y, describePoints } from '../lib/chartSummary.js'
import { BAR_HOVER } from './hoverCursor.js'

// Security's blocked/allowed-per-day chart, in its own module so recharts stays
// off that tab's critical path. See charts/HostStatusDonut.jsx for the
// measurement.
//
// NOT FOLDED INTO CategoryBars, deliberately. This one stacks two named series
// with two colours, a two-key tooltip and a hover cursor. Expressing that
// as flags on the single-series chart
// would mean four more props that only this caller ever sets, and a component
// whose body is mostly branches — the version of "reuse" that costs more than
// the duplication it removes.
export default function StackedDayBars(props) {
  return props.type ? <ApprovedBars {...props} /> : <LegacyStackedDayBars {...props} />
}

// Old-prop compatibility path; remove after the remaining pages move to Chart.
function LegacyStackedDayBars({ label, data, blockedColor, allowedColor, tickFormat, height = 150, horizontal = false }) {
  const { markRadius } = useThemeColors()
  if (!data?.some(d => Number.isFinite(d.blocked) || Number.isFinite(d.allowed))) return <NoChartData height={height} />
  // Two runs over the same days, one sentence each, in the tooltip's order.
  const run = (key) => (data ?? []).map((d) => ({ label: tickFormat ? tickFormat(d.day) : d.day, value: d[key] }))
  const summary = `${describePoints(run('blocked'), 'blocked')} ${describePoints(run('allowed'), 'allowed')}`
  return (
    <>
    <ChartLegend items={[{ name: 'Blocked', color: blockedColor }, { name: 'Allowed', color: allowedColor }]} />
    <ResponsiveContainer width="100%" height={height}>
      <BarChart layout={horizontal ? 'vertical' : 'horizontal'} data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} {...chartA11y(label, summary)}>
        <CartesianGrid stroke="var(--color-chart-grid)" strokeDasharray="3 3" vertical={false} />
        {horizontal ? <><XAxis type="number" hide /><YAxis type="category" dataKey="day" width={90} tick={{ fill: 'var(--color-chart-tick)', className: 'text-note' }} axisLine={false} tickLine={false} /></> : <>
        <XAxis
          dataKey="day"
          tickFormatter={tickFormat}
          tick={{ fill: 'var(--color-chart-tick)', className: 'text-note' }}
          axisLine={{ stroke: 'var(--color-chart-axis)' }}
          tickLine={false}
          minTickGap={30}
        />
        <YAxis hide />
        </>}
        {/* Both outcomes for the day in one hover: "Jul 31 / Blocked
            438,914 / Allowed 21,420". The colours come from the bars, so
            the tooltip and the totals above it read the same. */}
        <Tooltip
          content={<ChartTip names={{ blocked: 'Blocked', allowed: 'Allowed' }} />}
          cursor={BAR_HOVER}
        />
        {/* Stacked, so the column height is the day's whole matched
            volume and the split is visible inside it. Allowed sits on
            top and carries the rounded cap. */}
        <Bar dataKey="blocked" stackId="day" stroke="var(--color-card)" strokeWidth={1} fill={blockedColor} isAnimationActive={false} />
        {horizontal ? (
          <Bar dataKey="allowed" stackId="day" stroke="var(--color-card)" strokeWidth={1} radius={[0, markRadius, markRadius, 0]} fill={allowedColor} isAnimationActive={false} />
        ) : (
          <Bar dataKey="allowed" stackId="day" stroke="var(--color-card)" strokeWidth={1} radius={[markRadius, markRadius, 0, 0]} fill={allowedColor} isAnimationActive={false} />
        )}
      </BarChart>
    </ResponsiveContainer>
    </>
  )
}
