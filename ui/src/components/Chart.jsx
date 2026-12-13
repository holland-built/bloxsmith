import { lazy, Suspense } from 'react'
import Skeleton from './ax/Skeleton.jsx'
import { chartType } from '../charts/chartList.js'
import '../charts/chartStyles.css'

const Bars = lazy(() => import('../charts/CategoryBars.jsx'))
const Trend = lazy(() => import('../charts/GradientArea.jsx'))
const Ring = lazy(() => import('../charts/StatusDonut.jsx'))
const Split = lazy(() => import('../charts/SplitBar.jsx'))
const StateRows = lazy(() => import('../charts/StateRows.jsx'))
const Share = lazy(() => import('../charts/ShareBar.jsx'))
const Addresses = lazy(() => import('../charts/AddressUse.jsx'))
const MiniTrend = lazy(() => import('../charts/TrendLine.jsx'))
const NumberChart = lazy(() => import('../charts/ChartExtras.jsx').then(m => ({ default: m.ChartNumber })))
const Table = lazy(() => import('../charts/ChartExtras.jsx').then(m => ({ default: m.ChartTable })))
const drawings = { bars: Bars, stateBars: Bars, timeBars: Bars, area: Trend, line: Trend, stackedBars: Bars, upDownBars: Bars, splitBar: Split, stateRows: StateRows, shareBar: Share, addressUse: Addresses, trendLine: MiniTrend, ring: Ring, stateRing: Split, number: NumberChart, table: Table }

// Every chart in the app. Pages say what they are showing; looks live in
// charts/chartList.js, and lib/chartListOnly.test.js fails a page that sets its own.
export function ChartLoading({ type }) {
  return <Skeleton h={chartType(type).size} />
}

export default function Chart({ type, label, data = [], unit, tickFormat, barHref, series, total, totalLabel, orientation = 'auto', firstColour, onSideways }) {
  chartType(type)
  const Drawing = drawings[type]
  return <Suspense fallback={<ChartLoading type={type} />}>
    <Drawing type={type} label={label} data={data} unit={unit} tickFormat={tickFormat} barHref={barHref} series={series} total={total} totalLabel={totalLabel} orientation={orientation} firstColour={firstColour} onSideways={onSideways} />
  </Suspense>
}
