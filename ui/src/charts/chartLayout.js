import { chartSizes } from './chartList.js'
import { describePoints } from '../lib/chartSummary.js'

// One decimal, except below 1, where that would print a real 0.04 as 0.
export const formatNumber = value => value.toLocaleString(undefined, Math.abs(value) > 0 && Math.abs(value) < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 1 })
export const compact = value => Math.abs(value) >= 10000 ? new Intl.NumberFormat(undefined, { notation: 'compact' }).format(value) : formatNumber(value)
// Whether every number fits over its own column in full, with air around it.
export const fullNumbersFit = (values, slot, measure) =>
  values.filter(Number.isFinite).every(value => measure(printed(value)) + 24 <= slot)
// The numbers along one chart share a style: 11.0 beside 10.7, never a bare 11.
// With room for full numbers (roomy), nothing is shortened to 48K.
export const labelFormat = (values, roomy = false) => {
  const decimals = values.some(value => Number.isFinite(value) && !Number.isInteger(value)) && values.every(value => !Number.isFinite(value) || value === 0 || (Math.abs(value) >= 1 && Math.abs(value) < 10000))
  return decimals ? value => value.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : roomy ? printed : compact
}
export const exactNumber = value => value.toLocaleString(undefined, { maximumSignificantDigits: 21 })
// Whole numbers in full, readings at one decimal, on the card, in the tip and
// in the screen-reader summary alike.
export const printed = value => Number.isInteger(value) ? exactNumber(value) : formatNumber(value)
// Six points are read out one by one. A longer run gives its count, span, low
// and high, then says what is missing or still running.
export function describeChartPoints(rows, unit = '') {
  if (!rows.length) return 'No data.'
  if (rows.length <= 6) return `${unit ? `${unit[0].toUpperCase()}${unit.slice(1)}: ` : ''}${rows.map(row => `${row.name} ${Number.isFinite(row.value) ? printed(row.value) : 'No data'}${row.unfinished ? ' so far' : ''}`).join(', ')}.`
  const missing = rows.filter(row => !Number.isFinite(row.value))
  if (missing.length === rows.length) return 'No data.'
  const running = rows.filter(row => row.unfinished)
  return describePoints(rows.map(row => ({ label: row.name, value: row.value })), unit)
    + (missing.length ? ` No data for ${missing.map(row => row.name).join(', ')}.` : '')
    + (running.length ? ` ${running.map(row => row.name).join(', ')} so far.` : '')
}
// "1 host", not "1 hosts"; "1 query per second", not "1 queries per second".
export function unitWord(value, unit = '') {
  if (value !== 1) return unit
  return unit.replace(/^(.*?)(?= per |$)/, (what) => what
    .replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^su])s$/, '$1'))
}
export const cut = (text, max) => text.length <= max ? text : text.slice(0, max - 1 - ((max - 1) >> 1)) + '…' + text.slice(-((max - 1) >> 1))

// Pass a text measurer so the rule works in the browser and in unit tests.
export function barsSideways(rows, width, measure) {
  const slot = width / rows.length
  return rows.some(row => measure(String(row.name)) + 8 > slot || measure(formatNumber(row.value)) + 8 > slot)
}

export function barLayout(rows, width, { type = 'bars', orientation = 'auto', measure } = {}) {
  const sideways = orientation === 'sideways' || (orientation === 'auto' && (type === 'bars' || type === 'stateBars') && barsSideways(rows, width, measure))
  const slot = width / Math.max(1, rows.length)
  return {
    sideways, slot,
    height: sideways ? rows.length * chartSizes.row - 12 : chartSizes.plot,
    barWidth: sideways ? chartSizes.sidewaysBar : Math.min(chartSizes.maxBar, slot * 0.86),
    labelIndices: sideways ? rows.map((_, index) => index) : labelIndices(rows, width, measure, type === 'timeBars'),
    ...axisNames(rows.map(row => row.name), width, measure),
  }
}

// Compare measured label widths and scaled values, so two counts can be printed
// above adjacent columns when their heights leave enough room. Two halves drawn
// on one scale pass its span, because neither half fills the plot alone.
export function labelIndices(rows, width, measure, time = false, alwaysExtremes = false, omitZero = time, span = null) {
  const values = rows.map(row => row.value)
  const print = labelFormat(values)
  const low = Math.min(0, ...values.filter(Number.isFinite))
  const high = Math.max(0, ...values.filter(Number.isFinite))
  const slot = width / Math.max(1, rows.length)
  const boxes = rows.map((row, index) => {
    const w = measure(print(row.value ?? 0))
    return { x: Math.max(w / 2, Math.min(width - w / 2, (index + .5) * slot)), y: (high - row.value) / (span ?? (high - low || 1)) * (chartSizes.plot - 60), w }
  })
  const touch = (a, b) => Math.abs(boxes[a].x - boxes[b].x) < (boxes[a].w + boxes[b].w) / 2 + 6 && Math.abs(boxes[a].y - boxes[b].y) < 17
  const valid = rows.flatMap((row, i) => Number.isFinite(row.value) && (!omitZero || row.value !== 0) ? [i] : [])
  if (!alwaysExtremes && valid.every((index, i) => valid.slice(i + 1).every(other => !touch(index, other)))) return valid
  if (!valid.length) return []
  const highest = valid.reduce((a, b) => values[a] >= values[b] ? a : b)
  const lowest = valid.reduce((a, b) => values[a] <= values[b] ? a : b)
  const chosen = []
  for (const index of [...new Set([highest, ...(time ? [lowest] : []), valid.find(index => rows[index].latest) ?? valid.at(-1)])]) {
    if (chosen.every(other => !touch(index, other))) chosen.push(index)
  }
  return chosen.sort((a, b) => a - b)
}

const MONTH_DAY = /(?:^|\s)(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})$/
export function axisNames(names, width, measure) {
  const slot = width / Math.max(1, names.length)
  const normalized = names.map(name => String(name).replace(/^0?(\d{1,2})(?::00)?\s*([AP]M)$/i, (_, hour, period) => `${Number(hour)} ${period.toUpperCase()}`))
  if (normalized.length > 8 && normalized.every(name => /^\d{1,2} [AP]M$/.test(name))) return { names: normalized, nameEvery: Math.max(...normalized.map(measure)) + 8 <= slot ? 1 : slot > 24 ? 3 : 6 }
  // Crowded dates print the month once, then again where it changes.
  const days = normalized.map(name => name.match(MONTH_DAY))
  if (days.length && days.every(Boolean) && normalized.some(name => slot < 56 || measure(name) + 14 > slot)) {
    for (let every = 1; ; every++) {
      const names = days.map(([, month, day], i) => i < every || month !== days[i - every][1] ? `${month} ${day}` : day)
      const shown = names.filter((_, i) => i % every === 0).map(measure)
      if (every >= names.length || shown.every((w, i) => !i || (w + shown[i - 1]) / 2 + 8 <= slot * every)) return { names, nameEvery: every }
    }
  }
  const shortened = normalized.map(name => {
    if (measure(name) + 14 <= slot) return name
    return name.replace(/^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b/, word => word.slice(0, 3))
  })
  const crowded = shortened.some((name, i) => i > 0 && (measure(name) + measure(shortened[i - 1])) / 2 + 8 > slot)
  const every = crowded ? Math.max(1, Math.ceil((Math.max(0, ...shortened.map(measure)) + 14) / slot)) : 1
  return { names: shortened, nameEvery: every }
}

export function splitWidths(values, width) {
  if (values.some(value => !Number.isFinite(value))) throw new Error('Split bar has missing values')
  if (values.some(value => value < 0)) throw new Error('Split bar has negative values')
  const positive = values.flatMap((value, i) => value > 0 ? [i] : [])
  const sizes = values.map(() => 0)
  let left = Math.max(0, width - Math.max(0, positive.length - 1) * 3)
  let remaining = positive
  while (remaining.length) {
    const total = remaining.reduce((sum, i) => sum + values[i], 0)
    const small = remaining.filter(i => left * values[i] / total < 10)
    if (!small.length) {
      for (const i of remaining) sizes[i] = left * values[i] / total
      break
    }
    for (const i of small) sizes[i] = 10
    left -= small.length * 10
    remaining = remaining.filter(i => !small.includes(i))
  }
  return sizes
}

export function upDownRows(rows, series) {
  if (series?.length !== 2) throw new Error('Up and down bars need exactly two named parts')
  return stackRows(rows.map(row => ({ ...row, source: row.source ?? row,
    [series[1].key]: Number.isFinite(row[series[1].key]) ? -row[series[1].key] : undefined,
  })), series, true)
}

// A missing reading makes the total unknown, never smaller.
export const partTotal = (data, key) => data.every(row => Number.isFinite(row[key])) ? data.reduce((sum, row) => sum + row[key], 0) : null

// A part of 0 has no bar, so it gets no number: the two would print on each
// other. A period where every part is 0 keeps one 0, so it never reads as missing.
export const upDownLabelled = (row, parts, key) => row[key] !== 0 || (parts.every(part => !row[part.key]) && key === parts.find(part => row[part.key] === 0)?.key)

export const upDownBox = (box, value) => ({ ...box, y: box.y + (value < 0 ? 1 : -1) })

// Over time, a period with no reading keeps its place as a gap.
export const timeRows = (rows = []) => validRows(rows).length ? rows.map(row => ({ ...row, value: Number.isFinite(row.value) ? row.value : null })) : []
export const validRows = (rows = []) => rows.filter(row => Number.isFinite(row.value))
export const minimumBar = (value, sideways) => value === 0 ? 0 : sideways ? chartSizes.minSidewaysBar : chartSizes.minBar

export function sidewaysSegments(row, parts, low, high, width) {
  const range = high - low || 1
  const origin = -low / range * width
  return parts.map((part, i) => {
    const value = row[part.key]
    if (!Number.isFinite(value) || value === 0) return null
    const sameSide = key => Math.sign(row[key]) === Math.sign(value)
    const total = parts.reduce((sum, p) => sum + (sameSide(p.key) ? Math.abs(row[p.key]) : 0), 0)
    const scale = Math.max(chartSizes.minSidewaysBar, total / range * width) / total
    const before = parts.slice(0, i).reduce((sum, p) => sum + (sameSide(p.key) ? row[p.key] : 0), 0)
    return { left: +(origin + (before + Math.min(0, value)) * scale).toPrecision(12), width: +(Math.abs(value) * scale).toPrecision(12) }
  })
}

function roundStep(range, count) {
  const raw = range / count || 1
  const power = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map(k => k * power).find(step => step >= raw)
}

export function numberScale(values) {
  const finite = values.filter(Number.isFinite)
  const min = Math.min(0, ...finite)
  const max = Math.max(0, ...finite)
  const step = roundStep(max - min, 3)
  const low = Math.floor(min / step)
  const high = Math.max(low + 1, Math.ceil(max / step))
  const ticks = Array.from({ length: high - low + 1 }, (_, i) => +((low + i) * step).toPrecision(12))
  return { domain: [ticks[0], ticks.at(-1)], ticks }
}

export function stackRows(rows, series, keepEmpty = false) {
  if (!series?.length || series.length > 8) throw new Error('Stacked bars need one to eight named parts')
  if (series.some(s => !s.key || !s.name) || new Set(series.map(s => s.key)).size !== series.length) throw new Error('Stacked parts need different keys and a name each')
  const measured = rows.filter(row => series.some(s => Number.isFinite(row[s.key])))
  return (keepEmpty && measured.length ? rows : measured).map(row => {
    const parts = series.map(s => Number.isFinite(row[s.key]) ? row[s.key] : undefined)
    return { ...row, ...Object.fromEntries(series.map((s, i) => [s.key, parts[i]])),
      value: parts.reduce((sum, v) => sum + (v ?? 0), 0),
      positive: parts.reduce((sum, v) => sum + Math.max(0, v ?? 0), 0),
      negative: parts.reduce((sum, v) => sum + Math.min(0, v ?? 0), 0),
    }
  })
}

export function ringRows(rows) {
  const data = validRows(rows)
  if (data.length <= 8) return data
  const ranked = data.filter(row => row.name !== 'Other').toSorted((a, b) => b.value - a.value)
  const rest = [...ranked.slice(7), ...data.filter(row => row.name === 'Other')]
  return [...ranked.slice(0, 7), { name: 'Other', value: rest.reduce((sum, row) => sum + row.value, 0) }]
}

export function statePercentages(rows) {
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  return rows.map(row => total ? Math.round(100 * row.value / total) : 0)
}

export function barLabelPosition(box, value, sideways, plotWidth, textWidth) {
  const left = Math.min(box.x, box.x + box.width)
  const right = Math.max(box.x, box.x + box.width)
  const top = Math.min(box.y, box.y + box.height)
  const bottom = Math.max(box.y, box.y + box.height)
  if (sideways) return { x: value < 0 ? Math.max(textWidth, left - 6) : Math.min(plotWidth - textWidth, right + 6), y: (top + bottom) / 2 + 4, textAnchor: value < 0 ? 'end' : 'start' }
  return { x: Math.max(textWidth / 2, Math.min(plotWidth - textWidth / 2, (left + right) / 2)), y: value < 0 ? bottom + 13 : top - 5, textAnchor: 'middle' }
}

export function stackMinimum(row, parts, key, sideways) {
  const value = row[key]
  if (!Number.isFinite(value) || value === 0) return 0
  const sideTotal = parts.reduce((sum, part) => sum + (Math.sign(row[part.key]) === Math.sign(value) ? Math.abs(row[part.key]) : 0), 0)
  return +(minimumBar(value, sideways) * Math.abs(value) / sideTotal).toPrecision(12)
}

// Enlarge a tiny stack as a whole, keeping its parts joined in either direction.
export function stackBox(box, row, parts, key, sideways) {
  const value = row[key]
  if (!Number.isFinite(value) || value === 0) return box
  const size = Math.abs(sideways ? box.width : box.height)
  const extraPerValue = Math.max(0, stackMinimum(row, parts, key, sideways) - size) / Math.abs(value)
  const before = parts.slice(0, parts.findIndex(part => part.key === key)).reduce((sum, part) => sum + (Math.sign(row[part.key]) === Math.sign(value) ? Math.abs(row[part.key]) : 0), 0)
  return sideways
    ? { ...box, x: box.x + Math.sign(value) * before * extraPerValue, width: box.width + value * extraPerValue }
    : { ...box, y: box.y - Math.sign(value) * (before + Math.abs(value)) * extraPerValue, height: box.height + value * extraPerValue }
}
