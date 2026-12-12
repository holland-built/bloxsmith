import { useMemo } from 'react'
import Chart from './Chart.jsx'
import { useCubeNames } from '../lib/cubeNames.js'
import { chartData, chartKind, chartOrientation, chartTypeFor, fieldName } from '../lib/chartBuilder.js'

// The chart Build a chart draws for a set of picks, shared by the builder and
// by every chart saved onto a page (SavedChart.jsx), so a saved chart looks
// exactly like the one that was saved.

/** The chart for one set of picks. label names it for a screen reader ("<label> chart"). */
export default function ChartView({ label, opts, picks, rows, barHref, onSideways }) {
  const cube = useCubeNames()
  const data = useMemo(() => chartData(opts, picks, rows, cube, Date.now()), [opts, picks, rows, cube])
  const type = chartTypeFor(picks)
  const stacked = chartKind(picks) === 'stacked'
  const unit = type === 'number' ? data[0].name : fieldName(opts, opts.counts.find((c) => c.id === picks.count).measure, cube)
  const series = stacked ? [
    { key: 'blocked', name: 'Blocked' },
    { key: 'allowed', name: 'Allowed' },
  ] : undefined
  const chartRows = type === 'table' && stacked
    ? data.flatMap(d => [{ name: `${d.name} · Blocked`, value: d.blocked }, { name: `${d.name} · Allowed`, value: d.allowed }])
    : data
  return (
    <Chart
      type={type}
      label={label}
      data={chartRows}
      unit={unit}
      series={series}
      orientation={chartOrientation(picks, data)}
      firstColour={picks.colour}
      barHref={barHref}
      onSideways={onSideways}
    />
  )
}
