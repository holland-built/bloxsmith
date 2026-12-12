import { useChartWidth } from './useChartWidth.js'
import { NoChartData, ChartLegend } from './ChartExtras.jsx'
import { useThemeColors } from '../lib/theme.jsx'
import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis, Rectangle, ReferenceLine } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import { chartA11y, describePoints } from '../lib/chartSummary.js'
import { BAR_HOVER, tipFit } from './hoverCursor.js'
import { chartType, rowColour, seriesColour } from './chartList.js'
import { barLayout, barLabelPosition, cut, formatNumber, minimumBar, stackBox, stackRows, validRows } from './chartLayout.js'

// The bar chart three tabs draw — Audit's "Activity Summary", Network's subnet
// utilisation buckets, Incidents' IQ action trend — in its own module so
// recharts stays off those tabs' critical path. See charts/HostStatusDonut.jsx
// for the measurement that motivated the split.
//
// EVERY PROP BELOW HAS A REAL CALLER; none is here for a future one. Audit
// varies nothing but the unit, Network needs a visible Y axis and keys its rows
// on `label`, Incidents keys on `date`/`count`, formats its ticks and uses one
// flat colour instead of a colour per bar. That is the whole option surface.
//
// Colours arrive as data or as one fill; Other always uses the neutral mark.
// The theme hook supplies the mark radius; named CSS roles keep the axes and
// grid in sync with a theme switch.
// `minTickGap` is stated by the caller rather than inferred from whether a
// `tickFormat` was passed. The inference was written first and was wrong the
// moment a fourth caller appeared: Security's hourly chart wants a 30px gap
// while formatting nothing, which the rule "formatted axes are the dense ones"
// cannot express. A guess that holds for three call sites and silently
// misrenders the fourth is worse than a prop.
//
// `tickSize` USED to sit beside it, defaulting to 11 with two callers passing
// 10. Under a three-size scale 10px is not a size, and an axis tick is a label,
// so every tick in the app is --text-note and there is nothing left for a
// caller to choose. Density is what those two callers actually wanted, and
// minTickGap already says that without also making the text smaller.
//
// `values` is Build a chart's: it prints each bar's number on the bar and
// keeps a tiny bar a few pixels wide. Without it one big bar hid the rest, so
// a top 10 looked like a single row with three blank names under it.
const MIN_BAR_WIDTH = 56

export default function CategoryBars(props) {
  return props.type ? <ApprovedBars {...props} /> : <LegacyCategoryBars {...props} />
}

// Old-prop compatibility path; remove after the remaining pages move to Chart.
function LegacyCategoryBars({
  label,
  data,
  unit,
  height = 140,
  xKey = 'name',
  yKey = 'value',
  showY = false,
  tickFormat,
  fill,
  minTickGap,
  horizontal = false,
  values = false,
  barHref,
}) {
  // Printed numbers need about 56px a bar. A narrower chart lays its bars
  // sideways so each number has a row to itself.
  const { markRadius } = useThemeColors()
  const [chartWidth, setChartWidth] = useState(0)
  const onResize = values ? (w) => setChartWidth(w) : undefined
  const tooNarrow = values && chartWidth > 0 && chartWidth < (data?.length ?? 0) * MIN_BAR_WIDTH
  const sideways = horizontal || tooNarrow
  // One decimal, except below 1, where that would print a real 0.04 as 0.
  const fmt = (v) =>
    typeof v !== 'number' ? v
      : Math.abs(v) > 0 && Math.abs(v) < 1 ? v.toLocaleString(undefined, { maximumSignificantDigits: 2 })
        : v.toLocaleString(undefined, { maximumFractionDigits: 1 })
  const valueLabel = values ? (
    <LabelList dataKey={yKey} position={sideways ? 'right' : 'top'} formatter={fmt} fill="var(--color-chart-tick)" className="text-note tabular-nums" />
  ) : null
  // Build a chart's asset bars open the Infoblox Portal on those assets. A bar
  // with no link (a blank value, a split the portal has no field for) is not
  // clickable. ChartBuilder lists the same links as real links for keyboards.
  const hrefOf = (entry) => (barHref ? barHref(entry?.payload ?? entry) : null)
  const open = (entry) => {
    const u = hrefOf(entry)
    if (u) window.open(u, '_blank', 'noopener,noreferrer')
  }
  const cellStyle = (d) => (hrefOf(d) ? { cursor: 'pointer' } : undefined)
  if (!data?.some(d => Number.isFinite(d[yKey]))) return <NoChartData height={height} />
  const summary = describePoints(
    (data ?? []).map((d) => ({ label: tickFormat ? tickFormat(d[xKey]) : d[xKey], value: d[yKey] })),
    unit,
  )
  // Build a chart lays bars sideways when their names are too long to sit
  // under them (domains, policies): each name then gets a row to itself.
  if (sideways) {
    // Wide enough for the longest name and no wider (about 7px a character at
    // the note size), so short names leave the bars the rest of a narrow card.
    const longest = Math.max(...data.map((d) => String(tickFormat ? tickFormat(d[xKey]) : d[xKey]).length))
    const labelWidth = Math.min(260, longest * 7 + 12, chartWidth > 0 ? Math.round(chartWidth * 0.45) : 260)
    return (
      <ResponsiveContainer width="100%" height={horizontal ? height : Math.max(height, data.length * 26 + 8)} onResize={onResize}>
        <BarChart layout="vertical" data={data} margin={{ top: 4, right: values ? 56 : 12, left: 0, bottom: 0 }} {...chartA11y(label, summary)}>
          <CartesianGrid stroke="var(--color-chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis type="number" hide />
          <YAxis
            type="category"
            dataKey={xKey}
            width={labelWidth}
            interval={0}
            tickFormatter={tickFormat}
            tick={{ fill: 'var(--color-chart-tick)', className: 'text-note' }}
            axisLine={{ stroke: 'var(--color-chart-axis)' }}
            tickLine={false}
          />
          <Tooltip content={<ChartTip name={unit} />} cursor={BAR_HOVER} />
          <Bar dataKey={yKey} fill={fill} radius={[0, markRadius, markRadius, 0]} isAnimationActive={false} minPointSize={values ? 3 : 0} onClick={barHref ? open : undefined}>
            {data.map((d) => <Cell key={d[xKey]} fill={d[xKey] === 'Other' ? 'var(--color-chart-other)' : fill ?? d.color} style={cellStyle(d)} />)}
            {valueLabel}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    )
  }
  return (
    <ResponsiveContainer width="100%" height={height} onResize={onResize}>
      <BarChart data={data} margin={{ top: values ? 18 : 4, right: 4, left: 0, bottom: 0 }} {...chartA11y(label, summary)}>
        <CartesianGrid stroke="var(--color-chart-grid)" strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey={xKey}
          tickFormatter={tickFormat}
          tick={{ fill: 'var(--color-chart-tick)', className: 'text-note' }}
          axisLine={{ stroke: 'var(--color-chart-axis)' }}
          tickLine={false}
          minTickGap={minTickGap}
        />
        {showY ? (
          <YAxis tick={{ fill: 'var(--color-chart-tick)', className: 'text-note' }} axisLine={{ stroke: 'var(--color-chart-axis)' }} tickLine={false} allowDecimals={false} />
        ) : (
          <YAxis hide />
        )}
        {/* The bar's own category is the hover's first line, so the number
            underneath only needs its unit. */}
        <Tooltip content={<ChartTip name={unit} />} cursor={BAR_HOVER} />
        <Bar dataKey={yKey} fill={fill} radius={[markRadius, markRadius, 0, 0]} isAnimationActive={false} minPointSize={values ? 3 : 0} onClick={barHref ? open : undefined}>
          {data.map((d) => <Cell key={d[xKey]} fill={d[xKey] === 'Other' ? 'var(--color-chart-other)' : fill ?? d.color} style={cellStyle(d)} />)}
          {valueLabel}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}


function NameTick({ x, y, payload, sideways, width, labelWidth, negativePad = 0, tickFormat, measure }) {
  let text = String(tickFormat ? tickFormat(payload.value) : payload.value)
  if (sideways) {
    let length = Math.min(text.length, 40)
    while (measure(cut(text, length)) > labelWidth - 20 && length > 1) length--
    text = cut(text, length)
  }
  const half = measure(text) / 2
  return <text x={sideways ? x - negativePad : Math.max(half + 2, Math.min(width - half - 6, x))} y={y + (sideways ? 4 : 6)} textAnchor={sideways ? 'end' : 'middle'} fill="var(--color-chart-tick)" className="recharts-cartesian-axis-tick-value text-note">{text}</text>
}

function ApprovedBar({ x, y, width, height, payload, fill, part, parts, stacked, sideways, barHref }) {
  const value = payload[part]
  if (!Number.isFinite(value) || value === 0) return null
  if (stacked) ({ x, y, width, height } = stackBox({ x, y, width, height }, payload, parts, part, sideways))
  const sameSide = parts.filter(item => Math.sign(payload[item.key]) === Math.sign(value))
  const end = sameSide.at(-1)?.key === part
  const radius = !end ? 0 : sideways ? value < 0 ? [4, 0, 0, 4] : [0, 4, 4, 0] : value < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0]
  if (sameSide[0]?.key !== part) {
    if (sideways) {
      const gap = Math.min(2, Math.max(0, Math.abs(width) - 1))
      x += Math.sign(width) * gap
      width -= Math.sign(width) * gap
    } else height = Math.sign(height) * Math.max(1, Math.abs(height) - 2)
  }
  const href = barHref?.(payload.source)
  const mark = <Rectangle x={x} y={y} width={width} height={height} radius={radius} fill={payload.unfinished ? 'transparent' : fill} stroke={payload.unfinished ? fill : undefined} strokeDasharray={payload.unfinished ? '3 3' : undefined} />
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-outline-color)]" aria-label={`${payload.name}: ${formatNumber(value)}`} style={{ cursor: 'pointer' }}>{mark}</a> : mark
}

export function ApprovedBars({ type, label, data = [], unit, tickFormat, orientation = 'auto', barHref, series, firstColour }) {
  const { ref, width, measure } = useChartWidth()
  const spec = chartType(type)
  const stacked = type === 'stackedBars'
  const parts = stacked ? series?.map((part, i) => ({ key: `part${i}`, name: part.name, sourceKey: part.key })) : [{ key: 'value', sourceKey: 'value', name: unit }]
  const clean = data.map(row => ({ name: row.name, state: row.state, unfinished: row.unfinished === true, source: row,
    ...Object.fromEntries((parts ?? []).map(part => [part.key, row[part.sourceKey]])),
  }))
  const rows = stacked ? stackRows(clean, parts) : validRows(clean)
  const displayed = rows.map(row => ({ ...row, name: tickFormat ? tickFormat(row.name) : row.name }))
  const layout = barLayout(displayed, width, { type, orientation, measure })
  const { sideways, height, labelWidth, valuePad, barWidth } = layout
  const low = Math.min(0, ...rows.map(row => stacked ? row.negative : row.value))
  const high = Math.max(0, ...rows.map(row => stacked ? row.positive : row.value))
  const domain = [low, high || (low === 0 ? 1 : 0)]
  const summary = stacked ? parts.map(part => describePoints(rows.map(row => ({ label: tickFormat ? tickFormat(row.name) : row.name, value: row[part.key] })), part.name)).join(' ') : describePoints(displayed.map(row => ({ label: row.name, value: row.value })), unit)
  const colour = (row, index) => stacked ? seriesColour(index, firstColour) : rowColour(row, type, 0, firstColour)
  const lastPart = row => {
    const sameSide = parts.filter(part => Number.isFinite(row[part.key]) && (row.value < 0 ? row[part.key] < 0 : row[part.key] > 0))
    return (sameSide.at(-1) ?? parts.find(part => Number.isFinite(row[part.key])))?.key
  }
  const numberLabel = part => props => {
    const row = rows[props.index]
    if (!row || !layout.labelIndices.includes(props.index) || (stacked && lastPart(row) !== part.key)) return null
    const text = formatNumber(row.value)
    const box = stacked ? stackBox(props.viewBox ?? props, row, parts, part.key, sideways) : props.viewBox ?? props
    const position = barLabelPosition(box, row.value, sideways, width, measure(text))
    return <text {...position} fill="var(--color-chart-tick)" className="text-note tabular-nums">{text}</text>
  }
  const nameTick = <NameTick sideways={sideways} width={width} labelWidth={labelWidth} negativePad={low < 0 ? valuePad : 0} tickFormat={tickFormat} measure={measure} />
  return <div ref={ref} style={{ minWidth: 0, minHeight: width ? undefined : spec.size }}>
    {stacked && rows.length > 0 && <div style={{ marginBottom: 8 }}><ChartLegend items={parts.map((part, i) => ({ name: part.name, color: seriesColour(i, firstColour) }))} /></div>}
    {!rows.length ? <NoChartData height={spec.size} label={label} text={spec.empty} /> : width > 0 && <ResponsiveContainer width="100%" height={height}>
      <BarChart layout={sideways ? 'vertical' : 'horizontal'} stackOffset="sign" data={rows} barSize={barWidth} barCategoryGap="10%" margin={{ top: sideways ? 4 : 18, right: sideways ? valuePad : 0, left: 0, bottom: sideways ? 4 : 0 }} {...chartA11y(label, summary)}>
        <CartesianGrid stroke="var(--color-chart-grid)" strokeDasharray="3 3" vertical={false} horizontal={!sideways} />
        {sideways ? <>
          <XAxis type="number" hide domain={domain} />
          <YAxis type="category" dataKey="name" width={labelWidth + (low < 0 ? valuePad : 0)} interval={0} tick={nameTick} axisLine={{ stroke: 'var(--color-chart-axis)' }} tickLine={false} />
          <ReferenceLine x={0} stroke="var(--color-chart-axis)" />
        </> : <>
          <XAxis dataKey="name" height={low < 0 ? 40 : 22} tickMargin={low < 0 ? 20 : 5} interval={layout.nameEvery - 1} tick={nameTick} axisLine={{ stroke: 'var(--color-chart-axis)' }} tickLine={false} />
          <YAxis hide domain={domain} ticks={[low, low + (domain[1] - low) / 3, low + 2 * (domain[1] - low) / 3, domain[1]]} />
          {low < 0 && <ReferenceLine y={0} stroke="var(--color-chart-axis)" />}
        </>}
        <Tooltip wrapperStyle={tipFit(width)} content={<ChartTip name={unit} names={stacked ? Object.fromEntries(parts.map(part => [part.key, part.name])) : undefined} labelFormat={(name, payload) => `${tickFormat ? tickFormat(name) : name}${payload?.[0]?.payload?.unfinished ? ' so far' : ''}`} />} cursor={BAR_HOVER} />
        {parts.map((part, i) => <Bar key={part.key} dataKey={part.key} stackId={stacked ? 'parts' : undefined} fill={seriesColour(i, firstColour)} isAnimationActive={false} minPointSize={(_value, index) => stacked ? 0 : minimumBar(rows[index]?.[part.key] ?? 0, sideways)} shape={<ApprovedBar part={part.key} parts={parts} stacked={stacked} sideways={sideways} barHref={barHref} />}>
          {rows.map((row, index) => <Cell key={index} fill={colour(row, i)} style={barHref?.(row.source) ? { cursor: 'pointer' } : undefined} />)}
          <LabelList dataKey={part.key} content={numberLabel(part)} />
        </Bar>)}
      </BarChart>
    </ResponsiveContainer>}
  </div>
}
