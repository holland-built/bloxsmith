// Categorical colors never borrow status colors. Only an overfull palette is
// ranked: charts with eight or fewer categories keep their existing order.
export function chartSeries(rows, colors) {
  let data = rows
  if (rows.length > 8) {
    const ranked = rows.filter(d => d.name !== 'Other').toSorted((a, b) => b.value - a.value)
    const rest = [...ranked.slice(7), ...rows.filter(d => d.name === 'Other')]
    data = [...ranked.slice(0, 7), { name: 'Other', value: rest.reduce((sum, d) => sum + d.value, 0) }]
  }
  let slot = 0
  return data.map(d => ({ ...d, color: d.name === 'Other' ? colors.other : colors[`series${++slot}`] }))
}

/** Rotate the house palette, keeping neutral Other unchanged. */
export function rotatePalette(colors, colour = 1) {
  const start = Number.isInteger(colour) && colour >= 1 && colour <= 8 ? colour - 1 : 0
  const out = { ...colors }
  for (let i = 0; i < 8; i++) out[`series${i + 1}`] = colors[`series${(start + i) % 8 + 1}`]
  out.series = out.series1
  return out
}
