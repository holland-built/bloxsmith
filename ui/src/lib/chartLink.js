// The link that opens Build a chart. Every page's panel menu needs it, so it is
// kept apart from chartBuilder.js, which only a page with a built chart loads.

export const SHOW_NAMES = { bar: 'Bar', sideways: 'Sideways bar', line: 'Line', area: 'Area', donut: 'Doughnut', table: 'Table' }

/** Optional appearance fields only; old charts keep their automatic look. */
export function chartAppearance({ show, colour } = {}) {
  const out = {}
  if (typeof show === 'string' && Object.hasOwn(SHOW_NAMES, show)) out.show = show
  if (Number.isInteger(colour) && colour >= 1 && colour <= 8) out.colour = colour
  return out
}

/**
 * A link that opens Build a chart on these picks, with any extra parameters
 * (saved=<id> to edit a saved chart, replace=<panelId> to replace a panel).
 */
export function chartLink(picks, extra = {}) {
  const q = pickParams(picks)
  for (const [k, v] of Object.entries(chartAppearance(picks))) q.set(k, String(v))
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v)
  return `#chart?${q}`
}

// The picks as query parameters. The filter goes along only once it has a value.
export function pickParams(picks) {
  const q = new URLSearchParams({ count: picks.count, split: picks.split, window: picks.window, over: picks.over })
  if (picks.top > 0) q.set('top', String(picks.top))
  if (picks.only && picks.value) {
    q.set('only', picks.only)
    q.set('is', picks.is)
    q.set('value', picks.value)
  }
  return q
}
