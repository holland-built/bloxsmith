// The plain surface and Astryx placement share the existing panel-top rule:
// first-row help must leave Arrange panels reachable above the panel.
// `placement: 'below'` always opens below; `alignment` lines the tip up with
// the trigger's start or end edge instead of its centre.
export function tooltipPosition(anchor, tip, width, height, panelTop = 8, { placement: wanted, alignment = 'center' } = {}) {
  const above = anchor.top - tip.height - 8
  const placement = wanted === 'below' || above < Math.max(8, panelTop) ? 'below' : 'above'
  // A tip never moves back over its trigger to fit the window: below, it runs
  // past the bottom edge and scrolls with the page instead.
  const top = placement === 'above' ? Math.max(8, above) : anchor.bottom + 8
  const start = alignment === 'start' ? anchor.left
    : alignment === 'end' ? anchor.left + anchor.width - tip.width
      : anchor.left + (anchor.width - tip.width) / 2
  return {
    placement,
    left: Math.max(8, Math.min(start, width - tip.width - 8)),
    top,
  }
}

// Pages set where their tips sit with data attributes on the trigger or any
// element around it: data-tip-placement="below", data-tip-align="start" or
// "end", data-tip-narrow for a tip kept 32px clear of each screen edge, and
// data-tip-card for a tip drawn as a card in copy-size text.
export function tipOptions(anchor) {
  const find = name => anchor?.closest(`[data-tip-${name}]`)?.getAttribute(`data-tip-${name}`)
  return {
    placement: find('placement') === 'below' ? 'below' : undefined,
    alignment: find('align') || 'center',
    narrow: find('narrow') != null,
    card: find('card') != null,
  }
}
