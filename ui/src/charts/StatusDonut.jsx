import { chartType, rowColour, shapeLimits } from './chartList.js'
import { formatNumber, ringRows, statePercentages, validRows } from './chartLayout.js'
import { tipFit } from './hoverCursor.js'
import { useTheme } from '../lib/theme.jsx'
import { useId } from 'react'
import { NoChartData, SeriesMark, ChartLegend } from './ChartExtras.jsx'
import { Cell, PieChart, Pie, Tooltip } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import { chartA11y, describePoints } from '../lib/chartSummary.js'

// Both rings, loaded after the page by components/Chart.jsx. The tip sits under
// the ring and may leave it, because the ring is too small to hold one.
export default function StatusDonut({ type, label, data, unit, total, totalLabel, firstColour }) {
  const id = useId()
  const { effective } = useTheme()
  const spec = chartType(type)
  const state = type === 'stateRing'
  const rows = (state ? validRows(data) : ringRows(data)).map((row, i, all) => ({ name: row.name, value: row.value, color: rowColour(row, type, all.slice(0, i).filter(r => r.name !== 'Other').length, firstColour) }))
  const patterned = !state && rows.length > shapeLimits[effective]
  if (!rows.length) return <NoChartData height={spec.size} label={label} text={spec.empty} />
  const sum = rows.reduce((value, row) => value + row.value, 0)
  const center = state && Number.isFinite(total) ? total : sum
  const centerLabel = state ? totalLabel ?? unit : unit
  const percentages = statePercentages(rows)
  const summary = describePoints(rows.map(row => ({ label: row.name, value: row.value })), unit)
  const ring = <div style={{ width: spec.size, height: spec.size, flex: 'none', position: 'relative' }}>
    <PieChart width={spec.size} height={spec.size} {...chartA11y(label, summary)}>
      {patterned && <defs>{rows.map((row, i) => <pattern key={i} id={`${id}-${i}`} width="10" height="10" patternUnits="userSpaceOnUse"><SeriesMark color={row.color} index={i} /></pattern>)}</defs>}
      <Pie data={rows} dataKey="value" cx="50%" cy="50%" innerRadius={53} outerRadius={74} startAngle={90} endAngle={-270} stroke="var(--color-card)" strokeWidth={rows.length > 1 ? 2 : 0} isAnimationActive={false}>
        {rows.map((row, i) => <Cell key={i} fill={patterned ? `url(#${id}-${i})` : row.color} />)}
      </Pie>
      <Tooltip wrapperStyle={tipFit(spec.size)} content={<ChartTip name={unit} labelFormat={(_label, payload) => payload?.[0]?.name ?? ''} />} position={{ y: 100 }} allowEscapeViewBox={{ x: false, y: true }} />
    </PieChart>
    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
      <strong className="text-copy font-semibold tabular-nums">{formatNumber(center)}</strong>
      <span className="text-note text-muted text-center" style={{ maxWidth: 100, overflowWrap: 'anywhere' }}>{centerLabel}</span>
    </div>
  </div>
  return state ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 20px', alignItems: 'center', justifyContent: 'space-between' }}>
    <div style={{ display: 'grid', gap: 8, flex: '1 1 130px' }}>{rows.map((row, i) => <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
      <i aria-hidden="true" style={{ width: 10, height: 10, flex: 'none', background: row.color }} />
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{row.name} <span className="text-muted tabular-nums">{formatNumber(row.value)} ({percentages[i]}%)</span></span>
    </div>)}</div>{ring}
  </div> : <><div style={{ marginBottom: 8 }}><ChartLegend items={rows} patterned={patterned} numbers /></div>{ring}</>
}
