import { chartSizes } from './chartList.js'

// One decimal, except below 1, where that would print a real 0.04 as 0.
export const formatNumber = value => value.toLocaleString('en-US', Math.abs(value) > 0 && Math.abs(value) < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 1 })
export const compact = value => Math.abs(value) >= 10000 ? new Intl.NumberFormat('en-US', { notation: 'compact' }).format(value) : formatNumber(value)
export const cut = (text, max) => text.length <= max ? text : text.slice(0, max - 1 - ((max - 1) >> 1)) + '…' + text.slice(-((max - 1) >> 1))

// Pass a text measurer so the rule works in the browser and in unit tests.
export function barsSideways(rows, width, measure) {
  const slot = width / rows.length
  return rows.some(row => measure(String(row.name)) + 8 > slot || measure(formatNumber(row.value)) + 8 > slot)
}

export function barLayout(rows, width, { type = 'bars', orientation = 'auto', measure } = {}) {
  const sideways = orientation === 'sideways' || (orientation === 'auto' && (type === 'bars' || type === 'stateBars') && barsSideways(rows, width, measure))
  const widestValue = Math.max(0, ...rows.map(row => measure(formatNumber(row.value))))
  const labelWidth = sideways ? Math.min(260, width * 0.45, Math.max(0, ...rows.map(row => measure(cut(String(row.name), 40)))) + 22) : 0
  const valuePad = sideways ? widestValue + 8 : 0
  const slot = width / Math.max(1, rows.length)
  const fits = sideways || slot >= widestValue + 6
  const highest = rows.findIndex(row => row.value === Math.max(...rows.map(r => r.value)))
  return {
    sideways, labelWidth, valuePad, slot,
    height: sideways ? rows.length * chartSizes.row + 8 : chartSizes.plot,
    barWidth: sideways ? chartSizes.sidewaysBar : Math.min(chartSizes.maxBar, slot * 0.8),
    labelIndices: rows.flatMap((_, index) => fits || index === highest ? [index] : []),
    nameEvery: Math.max(1, Math.ceil((Math.max(0, ...rows.map(row => measure(String(row.name)))) + 14) / slot)),
  }
}

export const validRows = (rows = []) => rows.filter(row => Number.isFinite(row.value))
export const minimumBar = (value, sideways) => value === 0 ? 0 : sideways ? chartSizes.minSidewaysBar : chartSizes.minBar

function roundStep(range, count) {
  const raw = range / count || 1
  const power = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map(k => k * power).find(step => step >= raw)
}

export function nice(max, count = 4) {
  const step = roundStep(max, count)
  return Array.from({ length: Math.max(1, Math.ceil(max / step)) + 1 }, (_, i) => +(i * step).toPrecision(12))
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

function utcDate(value) {
  if (typeof value !== 'string') return new Date(value)
  const text = value.trim().replace(' ', 'T')
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`)
}

export function unfinishedBucket(start, step, now = Date.now()) {
  const end = utcDate(start)
  if (step === 'month') end.setUTCMonth(end.getUTCMonth() + 1)
  else {
    const hours = { hour: 1, day: 24, week: 168 }[step]
    if (!hours) throw new Error(`Unknown bucket step: ${step}`)
    end.setUTCHours(end.getUTCHours() + hours)
  }
  return end.getTime() > utcDate(now).getTime()
}

export function stackRows(rows, series) {
  if (!series?.length || series.length > 8) throw new Error('Stacked bars need one to eight named parts')
  if (series.some(s => !s.key || !s.name) || new Set(series.map(s => s.key)).size !== series.length) throw new Error('Stacked parts need different keys and a name each')
  return rows.filter(row => series.some(s => Number.isFinite(row[s.key]))).map(row => {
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
