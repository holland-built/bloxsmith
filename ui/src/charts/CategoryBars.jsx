import { useEffect, useState } from 'react'
import { useChartWidth } from './useChartWidth.js'
import { NoChartData, ChartLegend } from './ChartExtras.jsx'
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis, Rectangle, ReferenceLine } from 'recharts'
import { ChartTip } from '../components/ui.jsx'
import Tip from '../components/Tip.jsx'
import { chartA11y } from '../lib/chartSummary.js'
import { BAR_HOVER, tipFit } from './hoverCursor.js'
import { chartType, rowColour, seriesColour, timeColour } from './chartList.js'
import { barLayout, barLabelPosition, describeChartPoints, printed, labelFormat, labelIndices, minimumBar, partTotal, fullNumbersFit, sidewaysSegments, stackBox, stackRows, timeRows, upDownBox, upDownRows, validRows } from './chartLayout.js'

// Recharts stays behind Chart's lazy import. Sideways bars use normal text so
// a long name can wrap above its track without losing either end.
function Mark({ x, y, width, height, payload, fill, part, parts, stacked, upDown, time, barHref }) {
  const value = payload[part]
  if (!Number.isFinite(value) || (value === 0 && !time)) return null
  if (stacked) ({ x, y, width, height } = stackBox({ x, y, width, height }, payload, parts, part, false))
  const sameSide = parts.filter(item => Math.sign(payload[item.key]) === Math.sign(value))
  const end = !stacked || sameSide.at(-1)?.key === part
  const radius = value === 0 ? 1.5 : !end ? 0 : value < 0 ? [0, 0, 8, 8] : [8, 8, 0, 0]
  if (upDown) ({ y } = upDownBox({ y }, value))
  const href = barHref?.(payload.source)
  const mark = <Rectangle x={x} y={y} width={width} height={height} radius={radius} fill={payload.unfinished ? 'transparent' : value === 0 ? 'var(--color-chart-grid)' : fill} stroke={payload.unfinished ? fill : undefined} strokeDasharray={payload.unfinished ? '3 3' : undefined} />
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className="chart-mark-link" aria-label={`${payload.name}: ${printed(payload.source[parts.find(p => p.key === part).sourceKey])}`} style={{ cursor: 'pointer' }}>{mark}</a> : mark
}

function SidewaysBars({ rows, parts, stacked, label, unit, colour, barHref, tickFormat, summary, width, time }) {
  const [expanded, setExpanded] = useState(false)
  // A ranked list folds after ten. Time never does: its newest rows come last.
  const folds = !time && rows.length > 10
  const shown = expanded || !folds ? rows : rows.slice(0, 10)
  const low = Math.min(0, ...rows.map(row => stacked ? row.negative : row.value))
  const high = Math.max(0, ...rows.map(row => stacked ? row.positive : row.value))
  const range = high - low || 1
  const origin = -low / range * 100
  return <div className="chart-sideways" role="group" aria-label={`${label} chart`} aria-description={summary}>
    <div className="chart-sideways-rows">{shown.map((row, index) => {
      const href = barHref?.(row.source)
      const segments = sidewaysSegments(row, parts, low, high, width)
      const name = tickFormat ? tickFormat(row.name) : row.name
      const tip = `${name}${row.unfinished ? ' so far' : ''}: ${parts.map(part => `${printed(row[part.key] ?? 0)} ${part.name ?? unit ?? ''}`).filter((_, i) => Number.isFinite(row[parts[i].key])).join(', ') || 'No data'}`
      return <Tip key={index} as={href ? 'a' : 'div'} href={href} target={href ? '_blank' : undefined} rel={href ? 'noopener noreferrer' : undefined} className="chart-sideways-row" tip={tip} aria-label={tip}>
        <div className="chart-sideways-heading"><span>{name}</span><strong>{Number.isFinite(row.value) ? printed(row.value) : 'No data'}</strong></div>
        <div className="chart-sideways-track" aria-hidden="true">
          {low < 0 && <i className="chart-sideways-zero" style={{ left: `${origin}%` }} />}
          {parts.map((part, i) => {
            const value = row[part.key]
            if (!Number.isFinite(value) || value === 0) return null
            return <i key={part.key} className="chart-sideways-mark" data-unfinished={row.unfinished || undefined} style={{ ...segments[i], background: row.unfinished ? 'transparent' : colour(row, i, index), borderColor: colour(row, i, index) }} />
          })}
        </div>
      </Tip>
    })}</div>
    {folds && <button type="button" className="chart-show-all" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Show fewer' : `Show all ${rows.length}`}</button>}
  </div>
}

// The key of an up and down chart is its two totals.
function UpDownTotals({ data, parts, firstColour }) {
  return <div className="chart-totals">{parts.map((part, i) => {
    const total = partTotal(data, part.sourceKey)
    return <span key={part.key}><i aria-hidden="true" style={{ background: seriesColour(i, firstColour) }} />{total === null ? `${part.name} total not available` : <><strong>{printed(total)}</strong> {part.name.toLowerCase()}</>}</span>
  })}</div>
}

export default function CategoryBars({ type, label, data = [], unit, tickFormat, orientation = 'auto', barHref, series, firstColour, onSideways }) {
  const { ref, width, measure } = useChartWidth()
  const spec = chartType(type)
  const stacked = type === 'stackedBars'
  const upDown = type === 'upDownBars'
  const multiple = stacked || upDown
  const parts = multiple ? series?.map((part, i) => ({ key: `part${i}`, name: part.name, sourceKey: part.key })) : [{ key: 'value', sourceKey: 'value', name: unit }]
  const clean = data.map(row => ({ name: row.name, state: row.state, unfinished: row.unfinished === true, latest: row.latest === true, source: row,
    ...Object.fromEntries((parts ?? []).map(part => [part.key, row[part.sourceKey]])),
  }))
  const rows = upDown ? upDownRows(clean, parts) : stacked ? stackRows(clean, parts) : type === 'timeBars' ? timeRows(clean) : validRows(clean)
  const displayed = rows.map(row => ({ ...row, name: tickFormat ? tickFormat(row.name) : row.name }))
  const layout = barLayout(displayed, width, { type, orientation: upDown ? 'upright' : orientation, measure })
  const { sideways, height, barWidth } = layout
  useEffect(() => {
    if (width > 0) onSideways?.(sideways)
    return () => onSideways?.(undefined)
  }, [width, sideways, onSideways])
  const values = rows.flatMap(row => [multiple ? row.negative : row.value, multiple ? row.positive : row.value])
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  const domain = [low, high || (low === 0 ? 1 : 0)]
  const summary = multiple ? parts.map(part => describeChartPoints(data.map(row => ({ name: tickFormat ? tickFormat(row.name) : row.name, value: row[part.sourceKey], unfinished: row.unfinished })), part.name)).join(' ') : describeChartPoints(data.map(row => ({ ...row, name: tickFormat ? tickFormat(row.name) : row.name })), unit)
  // The newest period is the bright one, even at zero. A page whose hours run
  // past now (an hour-of-day chart) marks its own newest row.
  const marked = rows.findIndex(row => row.latest)
  const latest = marked >= 0 ? marked : rows.length - 1
  const colour = (row, part, index) => multiple ? seriesColour(part, firstColour) : type === 'timeBars' ? timeColour(index, latest + 1, firstColour) : rowColour(row, type, 0, firstColour)
  const lastPart = row => {
    const sameSide = parts.filter(part => Number.isFinite(row[part.key]) && (row.value < 0 ? row[part.key] < 0 : row[part.key] > 0))
    return (sameSide.at(-1) ?? parts.find(part => Number.isFinite(row[part.key])))?.key
  }
  // Short numbers (48K) only where the full ones (48,211) would crowd.
  const printedValues = part => rows.map(row => upDown ? row.source[part.sourceKey] : row.value)
  const roomy = (parts ?? []).every(part => fullNumbersFit(printedValues(part), layout.slot, measure))
  const prints = Object.fromEntries((parts ?? []).map(part => {
    const values = printedValues(part)
    return [part.key, roomy && values.every(value => !Number.isFinite(value) || Number.isInteger(value)) ? printed : labelFormat(values)]
  }))
  const numberLabel = part => props => {
    const row = rows[props.index]
    const selected = upDown ? labelIndices(rows.map(r => ({ value: r.source[part.sourceKey] })), width, measure, false, false, false, high - low || 1) : layout.labelIndices
    if (!row || !selected.includes(props.index) || (stacked && lastPart(row) !== part.key)) return null
    const value = upDown ? row.source[part.sourceKey] : row.value
    if (!Number.isFinite(value)) return null
    const text = prints[part.key](value)
    const box = stacked ? stackBox(props.viewBox ?? props, row, parts, part.key, false) : upDown ? upDownBox(props.viewBox ?? props, row[part.key]) : props.viewBox ?? props
    const position = barLabelPosition(box, upDown ? row[part.key] || (part === parts[1] ? -1 : 1) : value, false, width, measure(text))
    return <text {...position} className="chart-number-label">{text}</text>
  }
  return <div ref={ref} className="chart-drawing" style={{ minWidth: 0, minHeight: width ? undefined : spec.size }}>
    {multiple && rows.length > 0 && <div style={{ marginBottom: 14 }}>{upDown ? <UpDownTotals data={data} parts={parts} firstColour={firstColour} /> : <ChartLegend items={parts.map((part, i) => ({ name: part.name, color: seriesColour(i, firstColour) }))} />}</div>}
    {!rows.length ? <NoChartData height={spec.size} label={label} text={spec.empty} /> : sideways ? <SidewaysBars time={type === 'timeBars' || stacked} key={`${type}-${rows.length}`} rows={rows} parts={parts} stacked={stacked} label={label} unit={unit} colour={colour} barHref={barHref} tickFormat={tickFormat} summary={summary} width={width} /> : width > 0 && <ResponsiveContainer width="100%" height={height}>
      <BarChart stackOffset="sign" data={rows} barSize={barWidth} barCategoryGap="7%" margin={{ top: 20, right: 0, left: 0, bottom: upDown ? 16 : low < 0 ? 16 : 0 }} {...chartA11y(label, summary)}>
        <XAxis dataKey="name" height={upDown || low < 0 ? 38 : 24} tickMargin={upDown || low < 0 ? 20 : 5} interval={layout.nameEvery - 1} tick={({ x, y, payload }) => {
          const index = rows.findIndex(row => row.name === payload.value)
          const text = layout.names[index] ?? String(payload.value)
          const half = measure(text) / 2
          return <text x={Math.max(half + 1, Math.min(width - half - 1, x))} y={y + 6} textAnchor="middle" fill="var(--color-chart-tick)" className="recharts-cartesian-axis-tick-value chart-axis-label">{text}</text>
        }} axisLine={false} tickLine={false} />
        <YAxis hide domain={domain} />
        {low < 0 && <ReferenceLine y={0} stroke="var(--color-chart-axis)" />}
        {rows.map((row, i) => parts.some(part => Number.isFinite(row[part.key])) ? null : <text key={`gap${i}`} data-no-data="" x={(i + .5) * layout.slot} y={20 + (height - 44 - (low < 0 || upDown ? 30 : 0)) * (high / (high - low || 1)) - 6} textAnchor="middle" fill="var(--color-chart-tick)" className="chart-axis-label">{measure('No data') + 8 <= layout.slot ? 'No data' : '–'}</text>)}
        <Tooltip wrapperStyle={tipFit(width)} content={<ChartTip name={unit} names={multiple ? Object.fromEntries(parts.map(part => [part.key, part.name])) : undefined} valueFormat={(value, point) => printed(upDown ? point.payload.source[parts.find(part => part.key === point.dataKey).sourceKey] : value)} labelFormat={(name, payload) => `${tickFormat ? tickFormat(name) : name}${payload?.[0]?.payload?.unfinished ? ' so far' : ''}`} />} cursor={BAR_HOVER} />
        {parts.map((part, i) => <Bar key={part.key} dataKey={part.key} stackId={multiple ? 'parts' : undefined} fill={seriesColour(i, firstColour)} isAnimationActive={false} minPointSize={(_value, index) => multiple ? 0 : type === 'timeBars' && rows[index]?.value === 0 ? 3 : minimumBar(rows[index]?.[part.key] ?? 0, false)} shape={<Mark part={part.key} parts={parts} stacked={stacked} upDown={upDown} time={type === 'timeBars'} barHref={barHref} />}>
          {rows.map((row, index) => <Cell key={index} fill={colour(row, i, index)} style={barHref?.(row.source) ? { cursor: 'pointer' } : undefined} />)}
          <LabelList dataKey={part.key} content={numberLabel(part)} />
        </Bar>)}
      </BarChart>
    </ResponsiveContainer>}
  </div>
}
