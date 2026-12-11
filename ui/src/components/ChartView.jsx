import { lazy, Suspense, useMemo, useId } from 'react'
import { Skeleton, useChartTheme } from './ui.jsx'
import { chartSeries, rotatePalette } from '../lib/chartSeries.js'
import { ChartLegend } from '../charts/ChartExtras.jsx'
import { useSeriesPatterns } from '../lib/useSeriesPatterns.js'
import { useCubeNames } from '../lib/cubeNames.js'
import { chartData, chartKind, displayKind, fieldName, shortLabel, sideways, wideLabel } from '../lib/chartBuilder.js'

// The chart Build a chart draws for a set of picks, shared by the builder and
// by every chart saved onto a page (SavedChart.jsx), so a saved chart looks
// exactly like the one that was saved.

// Only the panel drawing a chart waits for recharts (see charts/StatusDonut.jsx).
const CategoryBars = lazy(() => import('../charts/CategoryBars.jsx'))
const GradientArea = lazy(() => import('../charts/GradientArea.jsx'))
const StackedDayBars = lazy(() => import('../charts/StackedDayBars.jsx'))
const StatusDonut = lazy(() => import('../charts/StatusDonut.jsx'))



/** The chart for one set of picks. label names it for a screen reader ("<label> chart"). */
export default function ChartView({ label, opts, picks, rows, barHref }) {
  const { COLORS: themeColors } = useChartTheme()
  const COLORS = rotatePalette(themeColors, picks.colour)
  const gradientId = useId()
  const cube = useCubeNames()
  const data = useMemo(() => chartData(opts, picks, rows, cube), [opts, picks, rows, cube])
  const unit = fieldName(opts, opts.counts.find((c) => c.id === picks.count).measure, cube)
  const baseKind = chartKind(picks)
  const kind = displayKind(picks)
  const timeSeries = baseKind === 'stacked' ? [
    { key: 'blocked', name: 'Blocked', color: COLORS.series1 },
    { key: 'allowed', name: 'Allowed', color: COLORS.series2 },
  ] : undefined
  const timeData = baseKind === 'stacked' ? data.map(d => ({ ...d, label: d.day })) : data
  const barData = baseKind === 'line' ? data.map(d => ({ name: d.label, value: d.value })) : data
  const tableData = baseKind === 'stacked'
    ? data.flatMap(d => [{ name: `${d.day} · Blocked`, value: d.blocked }, { name: `${d.day} · Allowed`, value: d.allowed }])
    : barData
  const horizontal = kind === 'sideways' || (kind === 'bars' && sideways(data))
  const series = kind === 'donut' ? chartSeries(data, COLORS) : []
  const patterned = useSeriesPatterns(series.length)
  return (
    <Suspense fallback={<Skeleton h={220} />}>
      {kind === 'table' ? (
        <table aria-label={`${label} chart rows`} className="text-copy w-full">
          <thead>
            <tr>
              <th scope="col" className="text-left font-semibold text-muted py-1 pr-4">Label</th>
              <th scope="col" className="text-right font-semibold text-muted py-1">{unit}</th>
            </tr>
          </thead>
          <tbody>
            {tableData.map((d, i) => (
              <tr key={i} className="border-t border-line">
                <th scope="row" className="text-left font-normal py-1 pr-4 break-words">{d.name}</th>
                <td className="text-right py-1 tabular-nums">{d.value.toLocaleString(undefined, { maximumFractionDigits: 1 })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : kind === 'line' || kind === 'area' ? (
        <GradientArea label={label} data={timeData} color={COLORS.series} gradientId={gradientId} unit={unit} height={220} plainLine={picks.show === 'line'} series={timeSeries} />
      ) : baseKind === 'stacked' ? (
        <StackedDayBars label={label} data={data} blockedColor={COLORS.series} allowedColor={COLORS.series2} height={horizontal ? Math.max(160, data.length * 26 + 8) : 220} horizontal={horizontal} />
      ) : kind === 'donut' ? (
        <div>
          <ChartLegend items={series} patterned={patterned} />
          <div className="h-[160px]">
          <StatusDonut
            label={label}
            unit={unit}
            data={series}
            categorical
          />
          </div>
        </div>
      ) : kind === 'number' ? (
        <BigNumber label={label} name={data[0].name} value={data[0].value} />
      ) : horizontal ? (
        // Names too long to sit under a bar (domains, policies) get a row each.
        <CategoryBars
          label={label}
          data={barData}
          unit={unit}
          fill={COLORS.series}
          height={Math.max(160, data.length * 26 + 8)}
          tickFormat={wideLabel}
          horizontal
          values
          barHref={barHref}
        />
      ) : (
        <CategoryBars label={label} data={barData} unit={unit} fill={COLORS.series} height={220} minTickGap={8} tickFormat={shortLabel} values barHref={barHref} />
      )}
    </Suspense>
  )
}

// One total. An average (queries per second) keeps one decimal; a count has none.
export function BigNumber({ label, name, value }) {
  const text = value.toLocaleString(undefined, { maximumFractionDigits: 1 })
  return (
    <div role="img" aria-label={`${label} chart: ${name}, ${text}`} className="h-[160px] flex flex-col items-center justify-center gap-1 rounded-surface border border-card-border bg-card text-txt">
      <span className="text-figure font-semibold tabular-nums">{text}</span>
      <span className="text-note text-muted">{name}</span>
    </div>
  )
}
