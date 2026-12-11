// The plain surface and Astryx placement share the existing panel-top rule:
// first-row help must leave Arrange panels reachable above the panel.
export function tooltipPosition(anchor, tip, width, height, panelTop = 8) {
  const above = anchor.top - tip.height - 8
  const placement = above >= Math.max(8, panelTop) ? 'above' : 'below'
  const top = placement === 'above' ? above : anchor.bottom + 8
  return {
    placement,
    left: Math.max(8, Math.min(anchor.left + (anchor.width - tip.width) / 2, width - tip.width - 8)),
    top: Math.max(8, Math.min(top, height - tip.height - 8)),
  }
}
