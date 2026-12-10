// The same eight shapes repeat on the slice and its 10px legend square. Unlike
// outside labels, patterns cannot collide when several slices are very small.
const SHAPES = ['M0 5h10', 'M5 0v10', 'M0 10 10 0', 'M0 0 10 10', 'M0 5h10M5 0v10', 'M0 0 10 10M0 10 10 0', 'M3 3h4v4H3Z', 'M5 1 9 5 5 9 1 5Z']
export function SeriesMark({ color, index }) {
  return <><rect width="10" height="10" fill={color} /><path d={SHAPES[index % SHAPES.length]} fill="none" stroke="var(--color-card)" strokeWidth="1.5" /></>
}

export function ChartLegend({ items, patterned = false }) {
  if (items.length < 2) return null
  return <div className="chart-legend">{items.map((d, i) => <span key={d.name}>
    {patterned ? <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><SeriesMark color={d.color} index={i} /></svg> : <i aria-hidden="true" style={{ background: d.color }} />}{d.name}
  </span>)}</div>
}

export function NoChartData({ height = '100%' }) {
  return <div className="chart-no-data" style={{ height }}><i aria-hidden="true" />No data</div>
}
