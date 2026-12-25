import { Children, useEffect } from 'react'
import PageTabs from './PageTabs.jsx'
import { CardGrid } from './ui.jsx'
import { jumpToPanel } from '../lib/jumpToPanel.js'

export default function PanelTabs({ label, tabs, charts = [], target, request, scroll = true }) {
  const replacements = new Map(charts.filter(c => c.props.chart.replaces).map(c => [c.props.chart.replaces, c.props.panelId]))
  const destination = replacements.get(target) || target
  useEffect(() => {
    if (!destination || !scroll) return
    // An undeployed service puts a Show anyway row in the panel's place.
    const hidden = document.querySelector('[role="tabpanel"]:not([hidden]) [data-testid="hidden-panels"]')
    if (hidden && !document.querySelector(`[data-panel-id="${destination}"]`)) hidden.scrollIntoView({ block: 'nearest' })
    else jumpToPanel(destination)
  }, [destination, request, scroll])

  const groups = tabs.map(({ panels, children, hiddenTarget, ...tab }) => {
    const visible = Children.toArray(panels).filter(p => !replacements.has(p.props.panelId))
    return {
      ...tab,
      asked: destination && (hiddenTarget === destination || visible.some(p => p.props.panelId === destination)) ? request : tab.asked,
      children: <>{children}{visible.length > 0 && <CardGrid className="page-panels">{visible}</CardGrid>}</>,
    }
  })
  // Restoring a chart must never save a partial layout.
  if (charts.length) groups.push({
    id: 'charts', name: 'Charts', asked: replacements.has(target) && request,
    children: <div className="page-panels grid grid-cols-1 gap-[var(--sp-grid-gap)]">{charts}</div>,
  })
  return <PageTabs label={label} tabs={groups} />
}
