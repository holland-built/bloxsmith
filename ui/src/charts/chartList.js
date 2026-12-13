export const chartSizes = Object.freeze({ plot: 104, ring: 110, number: 64, row: 45, maxBar: 48, sidewaysBar: 8, minBar: 4, minSidewaysBar: 3, addressUse: 120 })
export const stateColours = Object.freeze({
  ok: 'var(--color-status-success-quiet)',
  warn: 'var(--color-status-warning)',
  crit: 'var(--color-status-error)',
  unknown: 'var(--color-chart-other)',
})
export const seriesColours = Object.freeze(Array.from({ length: 8 }, (_, i) => `var(--color-series-${i + 1})`))
export const splitColours = Object.freeze({ ok: 'var(--color-status-success)', warn: 'var(--color-status-warning-fill)', crit: 'var(--color-status-error)', unknown: seriesColours[3], other: 'var(--color-chart-other)' })
export const otherColour = 'var(--color-chart-other)'
export const quietStateColours = Object.freeze({ ...splitColours, ok: otherColour, unknown: otherColour })
/** One square per address only up to this many; a bigger network gets the share bar. */
export const addressSquareLimit = 254
export const addressColours = Object.freeze({ ok: seriesColours[0], warn: 'var(--color-address-used)', crit: 'var(--color-address-used)' })
export const shapeLimits = Object.freeze({ light: 4, dark: 6 })

const rows = 'Rows with a name and a number. Leave missing numbers out.'
const barNumbers = 'Every number when they fit; otherwise the highest and latest, with the lowest too for time. Labels never touch.'
const entry = (name, use, data, size, colours, legend, numbers) => Object.freeze({ name, use, data, size, colours, legend, numbers, empty: 'No data' })
export const chartList = Object.freeze({
  bars: entry('Bars', 'Compare networks, servers, domains or other groups.', rows, chartSizes.plot, seriesColours[0], 'No legend.', barNumbers),
  stateBars: entry('Bars that show a state', 'Compare healthy counts, warnings and problems.', `${rows} Each row says ok, warn, crit or unknown.`, chartSizes.plot, stateColours, 'No legend.', barNumbers),
  timeBars: entry('Bars over time', 'Count events in each hour or day.', `${rows} Mark a period unfinished while it is still running.`, chartSizes.plot, seriesColours[0], 'No legend.', barNumbers),
  area: entry('Filled line over time', 'Show a rate or amount as it rises and falls.', `${rows} Several lines: give each field a key and name, as for stacked bars.`, chartSizes.plot, seriesColours, 'None for one line; names in a row above the plot for several.', 'Round numbers on the left, starting at zero.'),
  line: entry('Line over time', 'Show changes with an unfilled line.', `${rows} Several lines: give each field a key and name, as for stacked bars.`, chartSizes.plot, seriesColours, 'None for one line; names in a row above the plot for several.', 'Round numbers on the left, starting at zero.'),
  stackedBars: entry('Stacked bars over time', 'Split each period into named parts.', 'Rows with a name and up to eight number fields; give each field a key and name.', chartSizes.plot, seriesColours, 'Names in a row above the plot.', `Print the total. ${barNumbers}`),
  upDownBars: entry('Up and down bars over time', 'Compare two parts of each period: the first goes up, the second goes down, on one scale.', 'Rows with a name and exactly two number fields; give each field a key and name.', chartSizes.plot, seriesColours, 'Names in a row above the plot.', 'Every number when they fit; otherwise the highest of each part.'),
  splitBar: entry('One wide bar that shows a state', 'Show how a whole splits into healthy, needs review and problem.', `${rows} Each row says ok, warn, crit, unknown or other.`, chartSizes.plot, splitColours, 'A number, name and percentage under the bar for each part.', 'Every number.'),
  stateRows: entry('A bar for each state', 'Compare states as shares of the whole.', `${rows} Each row says ok, warn, crit, unknown or other.`, chartSizes.plot, quietStateColours, 'A name, number and percentage on each row.', 'Every number; percentages use the total of the rows.'),
  shareBar: entry('A share of the whole', 'Show one count out of a total.', 'One row with a name, value, total and state.', 30, quietStateColours, 'No legend.', 'The count and total are in the tip.'),
  addressUse: entry('Which addresses are used', 'Show how full one network is.', 'One row with a name, value, total and state. Leave the row out when the count is not known.', chartSizes.addressUse, addressColours, 'Used and free counts under the picture.', 'Every number. One square for each address up to 254; above that, the share of the whole.'),
  trendLine: entry('A small trend line', 'Show the shape of recent readings.', 'Rows with a name and value; null leaves a gap.', 30, seriesColours[0], 'No legend.', 'Readings are described for screen readers.'),
  ring: entry('Ring', 'Show how a whole splits into a few kinds.', rows, chartSizes.ring, seriesColours, 'Names and numbers above the ring; top seven plus Other after eight kinds.', 'Total in the center.'),
  stateRing: entry('State bar', 'Show how many are healthy, need review or have a problem.', `${rows} Each row says ok, warn, crit, unknown or other.`, chartSizes.plot, splitColours, 'A number, name and percentage under the bar for each part.', 'Every number; percentages use the rows.'),
  number: entry('One number', 'Show a single total.', 'One row with a name and a number.', chartSizes.number, 'var(--color-txt)', 'No legend.', 'The number and its unit.'),
  table: entry('Table', 'Read the same names and numbers in rows.', rows, chartSizes.plot, 'var(--color-txt)', 'Column headings.', 'Every number.'),
})

export function chartType(type) {
  if (!Object.hasOwn(chartList, type)) throw new Error(`Unknown chart type: ${type}`)
  return chartList[type]
}

/** The colour of part `index`. `first` is the colour a person picked for their own saved chart, 1 to 8. */
export const seriesColour = (index, first = 1) => seriesColours[(first - 1 + index) % seriesColours.length]

export function rowColour(row, type, index = 0, first = 1) {
  if (type === 'addressUse') return addressColours[row.state] ?? addressColours.ok
  if (type === 'stateRows' || type === 'shareBar') return quietStateColours[row.state] ?? otherColour
  if (type === 'splitBar') return splitColours[row.state] ?? splitColours.unknown
  if (type === 'stateBars' || type === 'stateRing') return stateColours[row.state] ?? stateColours.unknown
  return row.name === 'Other' ? otherColour : seriesColour(index, first)
}

export function timeColour(index, count, first = 1) {
  if (index === count - 1) return seriesColour(0, first)
  return first === 1 ? 'var(--color-chart-time-quiet)' : `color-mix(in srgb, ${seriesColour(0, first)} 62%, var(--color-card))`
}
