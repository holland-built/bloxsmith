import { chartType, rowColour, shapeLimits } from './chartList.js'
import { formatNumber, ringRows, statePercentages, validRows } from './chartLayout.js'
import { tipFit } from './hoverCursor.js'
import { useTheme } from '../lib/theme.jsx'
import { useId } from 'react'
import { NoChartData, SeriesMark, ChartLegend } from './ChartExtras.jsx'
import { useSeriesPatterns } from '../lib/useSeriesPatterns.js'
import { Cell, PieChart, Pie, Tooltip, ResponsiveContainer } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import { chartA11y, describePoints } from '../lib/chartSummary.js'

// The 130px status donut drawn by Infra ("Host Status") and by Overview (the
// same picture, plus drilldown), in its own module so it can be
// `lazy(() => import(...))`d.
//
// WHY THIS FILE EXISTS AT ALL. `charts` is already its own build chunk (see
// vite.config.js) and chart-free tabs already avoid it — but a tab that imports
// recharts at module top level makes the 383 KB chunk part of that TAB's load,
// so nothing on the page paints until it lands. Measured 2026-08-10 against the
// built app: every one of the seven chart tabs downloaded 711-721 KB before
// first paint, against 332-343 KB for provision and editor, and the entire
// difference is this one chunk. Moving the chart body behind a dynamic import
// lets the tab's tables and numbers render on the smaller payload and the chart
// arrive after. Measured again after the move: 1623 ms and 329 KB to a readable
// heading, against 2108 ms and 712 KB for a tab still importing eagerly.
//
// The markup below is a VERBATIM move out of Infra.jsx — the tooltip position,
// allowEscapeViewBox and isAnimationActive settings are each load-bearing and
// each has a test (tests/chart-tooltips.spec.ts, tests/theme.spec.ts). Colours
// still arrive as data on `data[].color`, resolved by the caller from
// useChartTheme, so this module stays theme-agnostic and does not need the
// theme context to have loaded before it can render.
//
// TWO CALLERS, TWO DIFFERENCES, AND THEY ARE THE ONLY TWO PROPS THAT VARY.
// Overview's copy is clickable — it drills into Infra filtered by the slice —
// and spells its own value ("12 hosts", singular at 1); Infra's is neither and
// names its unit instead. Geometry, the escape behaviour, and reading the label
// off the payload row rather than the axis are identical, which is why this is
// one file and not two.
export default function StatusDonut(props) {
  return props.type ? <ApprovedRing {...props} /> : <LegacyStatusDonut {...props} />
}

// Old-prop compatibility path; remove after the remaining pages move to Chart.
function LegacyStatusDonut({ label, data, unit, valueFormat, onSliceClick, categorical = false }) {
  const id = useId()
  const manySeries = useSeriesPatterns(data.length)
  const patterned = categorical && manySeries
  if (!data.some(d => Number.isFinite(d.value))) return <NoChartData />
  const summary = describePoints(data.map((d) => ({ label: d.name, value: d.value })), unit)
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart {...chartA11y(label, summary)}>
        {patterned && <defs>{data.map((d, i) => <pattern key={d.name} id={`${id}-${i}`} width="10" height="10" patternUnits="userSpaceOnUse"><SeriesMark color={d.color} index={i} /></pattern>)}</defs>}
        <Pie
          data={data}
          dataKey="value"
          innerRadius={44}
          outerRadius={62}
          startAngle={90}
          endAngle={-270}
          stroke="var(--color-card)"
          strokeWidth={2}
          isAnimationActive={false}
          cursor={onSliceClick ? 'pointer' : undefined}
          onClick={onSliceClick}
        >
          {data.map((d, i) => (
            <Cell key={d.name} fill={patterned ? `url(#${id}-${i})` : d.color} />
          ))}
        </Pie>
        {/* A pie has no category axis, so recharts hands the tooltip no
            usable `label` — the slice's name lives on the payload row.
            Reading it there keeps the first line ("Offline") that the
            default renderer used to print, with the count underneath as
            "4 hosts" instead of "Offline : 4".
            position / allowEscapeViewBox are an earlier fix for the
            tooltip being clipped by this 130px donut; carried through. */}
        <Tooltip
          content={
            <ChartTip
              name={unit}
              labelFormat={(_l, p) => p?.[0]?.name ?? ''}
              valueFormat={valueFormat}
            />
          }
          position={{ y: 100 }}
          allowEscapeViewBox={{ x: false, y: true }}
        />
      </PieChart>
    </ResponsiveContainer>
  )
}


function ApprovedRing({ type, label, data, unit, total, totalLabel, firstColour }) {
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
    <PieChart width={spec.size} height={spec.size} {...chartA11y(label, `${summary} Total: ${formatNumber(center)} ${centerLabel ?? ''}.`)}>
      {patterned && <defs>{rows.map((row, i) => <pattern key={i} id={`${id}-${i}`} width="10" height="10" patternUnits="userSpaceOnUse"><SeriesMark color={row.color} index={i} /></pattern>)}</defs>}
      <Pie data={rows} dataKey="value" cx="50%" cy="50%" innerRadius={53} outerRadius={74} startAngle={90} endAngle={-270} stroke="var(--color-card)" strokeWidth={rows.length > 1 ? 2 : 0} isAnimationActive={false}>
        {rows.map((row, i) => <Cell key={i} fill={patterned ? `url(#${id}-${i})` : row.color} />)}
      </Pie>
      <Tooltip wrapperStyle={tipFit(spec.size)} content={<ChartTip name={unit} labelFormat={(_label, payload) => payload?.[0]?.name ?? ''} />} position={{ y: 100 }} allowEscapeViewBox={{ x: false, y: true }} />
    </PieChart>
    <div aria-hidden="true" className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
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
