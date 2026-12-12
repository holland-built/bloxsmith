import { useEffect } from 'react'
import { useChartWidth } from './useChartWidth.js'
import { NoChartData, ChartLegend } from './ChartExtras.jsx'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis, Rectangle, ReferenceLine } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import { chartA11y, describePoints } from '../lib/chartSummary.js'
import { BAR_HOVER, tipFit } from './hoverCursor.js'
import { chartType, rowColour, seriesColour } from './chartList.js'
import { barLayout, barLabelPosition, cut, formatNumber, minimumBar, stackBox, stackRows, validRows } from './chartLayout.js'

// Every bar in the app: bars, state bars, bars over time and stacked bars. Pages
// reach it through components/Chart.jsx, which loads it after the page so
// recharts never holds up the first draw.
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

function Mark({ x, y, width, height, payload, fill, part, parts, stacked, sideways, barHref }) {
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

export default function CategoryBars({ type, label, data = [], unit, tickFormat, orientation = 'auto', barHref, series, firstColour, onSideways }) {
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
  // Build a chart's Show as button marks the direction really drawn.
  useEffect(() => {
    if (width > 0) onSideways?.(sideways)
    return () => onSideways?.(undefined)
  }, [width, sideways, onSideways])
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
        {parts.map((part, i) => <Bar key={part.key} dataKey={part.key} stackId={stacked ? 'parts' : undefined} fill={seriesColour(i, firstColour)} isAnimationActive={false} minPointSize={(_value, index) => stacked ? 0 : minimumBar(rows[index]?.[part.key] ?? 0, sideways)} shape={<Mark part={part.key} parts={parts} stacked={stacked} sideways={sideways} barHref={barHref} />}>
          {rows.map((row, index) => <Cell key={index} fill={colour(row, i)} style={barHref?.(row.source) ? { cursor: 'pointer' } : undefined} />)}
          <LabelList dataKey={part.key} content={numberLabel(part)} />
        </Bar>)}
      </BarChart>
    </ResponsiveContainer>}
  </div>
}
